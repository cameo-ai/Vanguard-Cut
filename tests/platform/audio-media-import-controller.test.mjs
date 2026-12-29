import test from "node:test";
import assert from "node:assert/strict";
import { createProject } from "../../www/src/core/project-model.mjs";
import { importAudioFiles } from "../../www/src/platform/audio-media-import-controller.mjs";

const digest = "b".repeat(64);

function harness() {
  let project = createProject({ frameRate: { numerator: 30, denominator: 1 } });
  const registered = new Map();
  const removed = [];
  const events = [];
  const autosave = {
    getProjectSnapshot: () => project,
    setProjectSnapshot: next => { project = next; },
    mediaRegistry: {
      register: (id, file, metadata) => {
        registered.set(id, { file, metadata });
        return { mediaId: id, url: "blob:test/" + id };
      },
      resolve: id => registered.has(id) ? { url: "blob:test/" + id } : null,
      remove: (id) => { removed.push(id); registered.delete(id); },
    },
  };
  return { autosave, registered, removed, events, get project() { return project; } };
}

test("imports audio files into sequential audio clips and registers their sources", async () => {
  const h = harness();
  const files = [
    { name: "voice.wav", type: "audio/wav", size: 100, lastModified: 1 },
    { name: "music.mp3", type: "audio/mpeg", size: 200, lastModified: 2 },
  ];
  const result = await importAudioFiles(files, {
    autosave: h.autosave,
    hashFile: async () => digest,
    readDuration: async () => 2,
    notify: () => {},
  });
  const audio = h.project.sequences[0].tracks.find(track => track.type === "audio");
  assert.equal(result.imported.length, 2);
  assert.equal(result.failed.length, 0);
  assert.equal(audio.clips.length, 2);
  assert.equal(audio.clips[0].timelineStartFrame, 0);
  assert.equal(audio.clips[1].timelineStartFrame, 60);
  assert.equal(h.project.media.length, 2);
  assert.equal(h.project.media[0].source.sha256, digest);
  assert.equal(h.registered.size, 2);
  assert.deepEqual(h.removed, []);
});

test("removes a registered source when metadata reading fails and keeps the project unchanged", async () => {
  const h = harness();
  const result = await importAudioFiles([
    { name: "broken.wav", type: "audio/wav", size: 10, lastModified: 1 },
  ], {
    autosave: h.autosave,
    hashFile: async () => digest,
    readDuration: async () => { throw new Error("metadata failed"); },
    notify: () => {},
  });
  assert.equal(result.imported.length, 0);
  assert.equal(result.failed.length, 1);
  assert.equal(h.project.media.length, 0);
  assert.equal(h.project.sequences[0].tracks.find(track => track.type === "audio").clips.length, 0);
  assert.equal(h.registered.size, 0);
  assert.equal(h.removed.length, 1);
});

test("rejects non-audio files without registering them", async () => {
  const h = harness();
  const result = await importAudioFiles([
    { name: "image.png", type: "image/png", size: 10, lastModified: 1 },
  ], { autosave: h.autosave, notify: () => {} });
  assert.equal(result.failed.length, 1);
  assert.equal(h.registered.size, 0);
  assert.equal(h.project.media.length, 0);
});

test("relinks an existing audio source by matching its stored SHA-256 without adding a duplicate clip", async () => {
  const h = harness();
  const { appendAudioMediaToProject } = await import("../../www/src/platform/timeline-media-import.mjs");
  const existing = appendAudioMediaToProject(h.project, {
    id: "existing-audio", name: "saved.wav", mimeType: "audio/wav",
    size: 100, lastModified: 1, sha256: digest,
  }, 3);
  h.autosave.setProjectSnapshot(existing.project);
  const before = h.project.sequences[0].tracks.find(track => track.type === "audio").clips.length;
  const result = await importAudioFiles([
    { name: "saved.wav", type: "audio/wav", size: 100, lastModified: 1 },
  ], {
    autosave: h.autosave,
    hashFile: async () => digest,
    readDuration: async () => { throw new Error("duration should not be read when relinking"); },
    notify: () => {},
  });
  assert.equal(result.imported.length, 1);
  assert.equal(result.imported[0].relinked, true);
  assert.equal(result.imported[0].mediaId, "existing-audio");
  assert.equal(h.project.sequences[0].tracks.find(track => track.type === "audio").clips.length, before);
  assert.ok(h.registered.has("existing-audio"));
});
