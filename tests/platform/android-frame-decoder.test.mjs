import test from "node:test";
import assert from "node:assert/strict";
import { createAndroidFrameDecoder } from "../../www/src/platform/android-frame-decoder.mjs";

function harness({ maxCachedFrames = 2, maxCacheBytes = 100000 } = {}) {
  const calls = [];
  const images = [];
  const engine = {
    async decodeVideoFrame(uri, options) {
      calls.push({ uri, options });
      return { dataUrl: "data:image/jpeg;base64,AA==", width: 10, height: 10 };
    },
  };
  const mediaById = new Map([
    ["android-1", { id: "android-1", source: { kind: "android-content-uri", uri: "content://provider/video/1" } }],
    ["browser-1", { id: "browser-1", source: { kind: "external-file", path: null } }],
  ]);
  const decoder = createAndroidFrameDecoder({
    engine, mediaById, maxCachedFrames, maxCacheBytes,
    imageFactory() {
      const image = {
        complete: false, naturalWidth: 10, naturalHeight: 10,
        listeners: new Map(),
        addEventListener(name, callback) { this.listeners.set(name, callback); },
        removeEventListener(name) { this.listeners.delete(name); },
        async decode() { this.complete = true; },
        set src(value) { this.dataUrl = value; },
      };
      images.push(image);
      return image;
    },
  });
  return { decoder, calls, images };
}

test("resolves Android project media IDs through persistent content URIs", async () => {
  const h = harness();
  const image = await h.decoder.getFrame({ mediaId: "android-1", sourceTimeSeconds: 1.25 });
  assert.equal(image, h.images[0]);
  assert.equal(image.dataUrl, "data:image/jpeg;base64,AA==");
  assert.deepEqual(h.calls, [{
    uri: "content://provider/video/1",
    options: { timeUs: 1250000, maxWidth: 1280, maxHeight: 720 },
  }]);
  assert.equal(h.decoder.stats().cachedFrames, 1);
  h.decoder.dispose();
});

test("caches frames by microsecond presentation time and evicts by LRU bounds", async () => {
  const h = harness({ maxCachedFrames: 1 });
  const first = await h.decoder.getFrame({ mediaId: "android-1", sourceTimeSeconds: 1 });
  assert.equal(await h.decoder.getFrame({ mediaId: "android-1", sourceTimeSeconds: 1 }), first);
  await h.decoder.getFrame({ mediaId: "android-1", sourceTimeSeconds: 2 });
  assert.equal(h.calls.length, 2);
  assert.equal(h.decoder.stats().cachedFrames, 1);
  assert.equal(h.decoder.stats().cacheBytes, 400);
  h.decoder.dispose();
});

test("returns null for non-Android sources and validates timeline frame requests", async () => {
  const h = harness();
  assert.equal(await h.decoder.getFrame({ mediaId: "browser-1", sourceTimeSeconds: 0 }), null);
  assert.equal(await h.decoder.getFrame({ mediaId: "missing", sourceTimeSeconds: 0 }), null);
  await assert.rejects(h.decoder.getFrame({ mediaId: "", sourceTimeSeconds: 0 }), /mediaId/);
  await assert.rejects(h.decoder.getFrame({ mediaId: "android-1", sourceTimeSeconds: -1 }), /sourceTimeSeconds/);
  assert.equal(h.calls.length, 0);
  h.decoder.dispose();
});

test("does not cache a frame after its request is aborted", async () => {
  const h = harness();
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    h.decoder.getFrame({ mediaId: "android-1", sourceTimeSeconds: 0 }, { signal: controller.signal }),
    error => error.name === "AbortError",
  );
  assert.equal(h.decoder.stats().cachedFrames, 0);
  assert.equal(h.calls.length, 0);
  h.decoder.dispose();
});

test("rejects use after disposal and releases cached frame references", async () => {
  const h = harness();
  await h.decoder.getFrame({ mediaId: "android-1", sourceTimeSeconds: 0 });
  h.decoder.dispose();
  assert.deepEqual(h.decoder.stats(), { cachedFrames: 0, cacheBytes: 0, pendingFrames: 0 });
  await assert.rejects(h.decoder.getFrame({ mediaId: "android-1", sourceTimeSeconds: 0 }), /disposed/);
});

test("requires a native engine, media lookup map and bounded options", () => {
  assert.throws(() => createAndroidFrameDecoder({ mediaById: new Map() }), /engine/);
  assert.throws(() => createAndroidFrameDecoder({ engine: { decodeVideoFrame() {} }, mediaById: [] }), /map/);
  assert.throws(() => createAndroidFrameDecoder({
    engine: { decodeVideoFrame() {} }, mediaById: new Map(), maxCachedFrames: -1,
  }), /maxCachedFrames/);
});
