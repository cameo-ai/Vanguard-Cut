import test from "node:test";
import assert from "node:assert/strict";
import { canReuseTimelinePreviewEngine } from "../../www/src/core/timeline-preview-policy.mjs";

test("reuses a healthy engine for the same project", () => {
  assert.equal(canReuseTimelinePreviewEngine({
    currentProjectId: "project-1", nextProjectId: "project-1", hasController: true, failed: false,
  }), true);
});

test("recreates a failed engine even when the project ID is unchanged", () => {
  assert.equal(canReuseTimelinePreviewEngine({
    currentProjectId: "project-1", nextProjectId: "project-1", hasController: true, failed: true,
  }), false);
});

test("does not reuse an engine for a different project or missing controller", () => {
  assert.equal(canReuseTimelinePreviewEngine({
    currentProjectId: "project-1", nextProjectId: "project-2", hasController: true, failed: false,
  }), false);
  assert.equal(canReuseTimelinePreviewEngine({
    currentProjectId: "project-1", nextProjectId: "project-1", hasController: false, failed: false,
  }), false);
});

test("blocks continuous playback while Android uses still-frame extraction", async () => {
  const { canStartContinuousPreview } = await import("../../www/src/core/timeline-preview-policy.mjs");
  assert.equal(canStartContinuousPreview({ hasAndroidFrameOnlyVideo: true }), false);
});

test("allows continuous playback for browser-backed projects", async () => {
  const { canStartContinuousPreview } = await import("../../www/src/core/timeline-preview-policy.mjs");
  assert.equal(canStartContinuousPreview({ hasAndroidFrameOnlyVideo: false }), true);
  assert.equal(canStartContinuousPreview({}), true);
});

test("recreates the preview adapter when imported media or project sources change", async () => {
  const { canReuseTimelinePreviewEngine } = await import("../../www/src/core/timeline-preview-policy.mjs");
  assert.equal(canReuseTimelinePreviewEngine({
    currentProjectId: "project-1", nextProjectId: "project-1",
    hasController: true, failed: false, forceRecreate: true,
  }), false);
});

test("allows audio-only timelines to initialize the preview transport", async () => {
  const { hasTimelinePreviewContent } = await import("../../www/src/core/timeline-preview-policy.mjs");
  assert.equal(hasTimelinePreviewContent({ videoClips: [], audioClips: [{ id: "audio-1" }] }), true);
  assert.equal(hasTimelinePreviewContent({ videoClips: [{ id: "video-1" }], audioClips: [] }), true);
  assert.equal(hasTimelinePreviewContent({ videoClips: [], audioClips: [] }), false);
});
