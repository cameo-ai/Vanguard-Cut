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
