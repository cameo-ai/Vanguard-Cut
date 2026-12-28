import test from "node:test";
import assert from "node:assert/strict";
import { createProject } from "../../www/src/core/project-model.mjs";
import { appendVideoMediaToProject, appendAndroidVideoMediaToProject, appendAndroidAudioMediaToProject } from "../../www/src/platform/timeline-media-import.mjs";

const digest = "a".repeat(64);
const ids = (() => { let value = 0; return prefix => prefix + "-" + (++value); })();

test("appends multiple imported videos as sequential clips without replacing earlier media", () => {
  const project = createProject({ frameRate: { numerator: 30000, denominator: 1001 } });
  const first = appendVideoMediaToProject(project, {
    id: "media-a", name: "first.mp4", mimeType: "video/mp4", size: 100, lastModified: 1, sha256: digest,
  }, 2, { idFactory: ids });
  const second = appendVideoMediaToProject(first.project, {
    id: "media-b", name: "second.mp4", mimeType: "video/mp4", size: 200, lastModified: 2, sha256: digest,
  }, 3, { idFactory: ids });
  const track = second.project.sequences[0].tracks.find(item => item.type === "video");
  assert.equal(second.project.media.length, 2);
  assert.equal(track.clips.length, 2);
  assert.equal(track.clips[0].timelineStartFrame, 0);
  assert.equal(track.clips[1].timelineStartFrame, first.durationFrames);
  assert.equal(track.clips[1].mediaId, "media-b");
  assert.equal(project.media.length, 0, "the source project remains unchanged");
});

test("rejects duplicate ids, invalid digests and unusable durations", () => {
  const project = createProject();
  const media = { id: "media-a", name: "a.mp4", sha256: digest };
  const first = appendVideoMediaToProject(project, media, 1, { idFactory: ids });
  assert.throws(() => appendVideoMediaToProject(first.project, media, 1), /already exists/);
  assert.throws(() => appendVideoMediaToProject(project, { ...media, sha256: "bad" }, 1), /SHA-256/);
  assert.throws(() => appendVideoMediaToProject(project, media, 0), /duration/);
});

test("persists Android video content URIs and SHA-256 in project media records", () => {
  const project = createProject();
  const result = appendAndroidVideoMediaToProject(project, {
    id: "android-video", name: "camera.mp4", mimeType: "video/mp4",
    size: 4096, sha256: digest, uri: "content://com.android.providers.media.documents/document/video%3A42",
  }, 4.5, { idFactory: ids });
  const media = result.project.media[0];
  assert.equal(media.source.kind, "android-content-uri");
  assert.equal(media.source.uri, "content://com.android.providers.media.documents/document/video%3A42");
  assert.equal(media.source.sha256, digest);
  assert.equal(result.project.sequences[0].tracks.find(track => track.type === "video").clips[0].mediaId, "android-video");
  assert.equal(project.media.length, 0);
});

test("persists Android audio content URIs and rejects unpersistable paths", () => {
  const project = createProject();
  const result = appendAndroidAudioMediaToProject(project, {
    id: "android-audio", name: "voice.m4a", mimeType: "audio/mp4",
    size: 2048, sha256: digest, uri: "content://com.android.providers.media.documents/document/audio%3A12",
  }, 2, { idFactory: ids });
  assert.equal(result.project.media[0].source.kind, "android-content-uri");
  assert.equal(result.project.sequences[0].tracks.find(track => track.type === "audio").clips[0].mediaId, "android-audio");
  assert.throws(() => appendAndroidVideoMediaToProject(project, {
    id: "bad-uri", sha256: digest, uri: "file:///sdcard/video.mp4",
  }, 1), /content:\/\//);
});
