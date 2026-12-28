import test from "node:test";
import assert from "node:assert/strict";
import { createBrowserFrameDecoder } from "../../www/src/platform/browser-frame-decoder.mjs";

function harness({ width = 16, height = 9, duration = 20, withVideoFrameCallback = false } = {}) {
  const videos = [];
  const registry = {
    acquire(mediaId) {
      if (mediaId !== "media-1") return null;
      return { url: "blob:test/video", release() { this.released = true; } };
    },
  };
  const documentRef = {
    createElement(tag) {
      if (tag === "video") {
        const listeners = new Map();
        const video = {
          readyState: 1, duration, videoWidth: width, videoHeight: height,
          currentTime: 0, paused: true,
          addEventListener(name, fn) { listeners.set(name, fn); },
          removeEventListener(name) { listeners.delete(name); },
          emit(name) { if (name === "loadeddata") this.readyState = 2; listeners.get(name)?.(); },
          load() { queueMicrotask(() => { this.emit("loadedmetadata"); this.emit("loadeddata"); }); },
          ...(withVideoFrameCallback ? {
            requestVideoFrameCallback(callback) { queueMicrotask(() => callback(0, { mediaTime: this.currentTime })); return 1; },
            cancelVideoFrameCallback() {},
          } : {}),
          pause() { this.paused = true; },
          removeAttribute() {},
          set currentTime(value) { this._time = value; this.readyState = 2; queueMicrotask(() => { this.emit("seeked"); this.emit("loadeddata"); }); },
          get currentTime() { return this._time || 0; },
        };
        videos.push(video);
        return video;
      }
      return {
        width: 0, height: 0,
        getContext() { return { drawImage(source) { this.source = source; } }; },
      };
    },
  };
  return { videos, registry, documentRef };
}

test("decodes a source frame and caches a stable canvas copy", async () => {
  const h = harness();
  const decoder = createBrowserFrameDecoder({ ...h, maxCachedFrames: 2 });
  const layer = { mediaId: "media-1", sourceTimeSeconds: 3.5 };
  const frame = await decoder.getFrame(layer);
  assert.equal(frame.width, 16);
  assert.equal(frame.height, 9);
  assert.equal(h.videos.length, 1);
  assert.equal(h.videos[0].currentTime, 3.5);
  assert.equal(decoder.stats().cachedFrames, 1);
  assert.equal(await decoder.getFrame(layer), frame);
  decoder.dispose();
  assert.equal(decoder.stats().decoderCount, 0);
});

test("serializes seeks per media and bounds the LRU frame cache", async () => {
  const h = harness();
  const decoder = createBrowserFrameDecoder({ ...h, maxCachedFrames: 1, maxCacheBytes: 10000 });
  await decoder.getFrame({ mediaId: "media-1", sourceTimeSeconds: 1 });
  await decoder.getFrame({ mediaId: "media-1", sourceTimeSeconds: 2 });
  assert.equal(decoder.stats().cachedFrames, 1);
  assert.equal(decoder.stats().cacheBytes, 16 * 9 * 4);
  assert.equal(h.videos.length, 1);
  decoder.dispose();
});

test("returns null for an unlinked media id and validates requests", async () => {
  const h = harness();
  const decoder = createBrowserFrameDecoder(h);
  assert.equal(await decoder.getFrame({ mediaId: "missing", sourceTimeSeconds: 0 }), null);
  await assert.rejects(decoder.getFrame({ mediaId: "media-1", sourceTimeSeconds: -1 }), /sourceTimeSeconds/);
  await assert.rejects(decoder.getFrame({ mediaId: "", sourceTimeSeconds: 0 }), /mediaId/);
  decoder.dispose();
});

test("releases media leases and rejects use after disposal", async () => {
  const h = harness();
  let released = false;
  h.registry.acquire = () => ({ url: "blob:test/video", release() { released = true; } });
  const decoder = createBrowserFrameDecoder(h);
  await decoder.getFrame({ mediaId: "media-1", sourceTimeSeconds: 0 });
  decoder.dispose();
  assert.equal(released, true);
  await assert.rejects(decoder.getFrame({ mediaId: "media-1", sourceTimeSeconds: 0 }), /disposed/);
});

test("waits for a presented frame and keeps sub-microsecond seek targets distinct", async () => {
  const h = harness({ withVideoFrameCallback: true });
  const decoder = createBrowserFrameDecoder(h);
  const first = await decoder.getFrame({ mediaId: "media-1", sourceTimeSeconds: 1.0000001 });
  const second = await decoder.getFrame({ mediaId: "media-1", sourceTimeSeconds: 1.0000004 });
  assert.notEqual(first, second);
  assert.equal(h.videos[0].currentTime, 1.0000004);
  assert.equal(decoder.stats().cachedFrames, 2);
  decoder.dispose();
});
