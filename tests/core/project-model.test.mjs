import test from "node:test";
import assert from "node:assert/strict";
import {
  createProject,
  createTrack,
  parseProject,
  serializeProject,
  validateProject,
} from "../../www/src/core/project-model.mjs";

test("creates a valid project with a conservative starter sequence", () => {
  const project = createProject({ id: "project-test", now: "2026-01-01T00:00:00.000Z" });
  assert.equal(project.format, "vanguard-cut");
  assert.equal(project.schemaVersion, 1);
  assert.equal(project.id, "project-test");
  assert.deepEqual(project.sequences[0].tracks.map(track => track.type), ["video", "audio", "text"]);
  assert.equal(validateProject(project).valid, true);
});

test("creates tracks with explicit editable state", () => {
  const track = createTrack("audio", "A2", "track-a2");
  assert.deepEqual(
    { type: track.type, name: track.name, enabled: track.enabled, locked: track.locked, muted: track.muted, clips: track.clips },
    { type: "audio", name: "A2", enabled: true, locked: false, muted: false, clips: [] },
  );
});

test("round-trips a project without changing its structure", () => {
  const project = createProject({ id: "round-trip" });
  assert.deepEqual(parseProject(serializeProject(project)), project);
});

test("reports invalid project structures", () => {
  const result = validateProject({ format: "other", schemaVersion: 9, settings: {}, media: [], sequences: [], markers: [] });
  assert.equal(result.valid, false);
  assert.ok(result.errors.length >= 4);
});

test("does not serialize invalid project data", () => {
  assert.throws(() => serializeProject({}), /Cannot serialize invalid project/);
});

test("rejects unknown track types", () => {
  assert.throws(() => createTrack("effect", "FX"), /Unsupported track type/);
});


test("rejects malformed optional media SHA-256 identities", () => {
  const project = createProject({ id: "invalid-media-hash" });
  project.media.push({
    id: "media-1", name: "source.mp4", mimeType: "video/mp4",
    source: { kind: "external-file", sha256: "not-a-sha256" },
  });
  const result = validateProject(project);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some(error => error.includes("invalid SHA-256")));
});


test("round-trips Bézier automation handles and rejects invalid tangent order", () => {
  const project = createProject({ id: "bezier-project" });
  const audio = project.sequences[0].tracks.find(track => track.type === "audio");
  audio.clips.push({
    id: "audio-bezier", timelineStartFrame: 0, durationFrames: 60,
    automationGain: [
      { frame: 0, value: 0, interpolation: "bezier", outTangent: { frame: 10, value: 1 } },
      { frame: 60, value: 2, inTangent: { frame: 50, value: 1.5 } },
    ],
    automationPan: [],
  });
  const parsed = parseProject(serializeProject(project));
  assert.deepEqual(parsed.sequences[0].tracks.find(track => track.type === "audio").clips[0].automationGain, audio.clips[0].automationGain);
  audio.clips[0].automationGain[0].outTangent.frame = 55;
  audio.clips[0].automationGain[1].inTangent.frame = 20;
  assert.equal(validateProject(project).valid, false);
});

test("validates and round-trips clip time-remap curves", () => {
  const project = createProject({ id: "time-remap-project" });
  const video = project.sequences[0].tracks.find(track => track.type === "video");
  video.clips.push({
    id: "retimed", timelineStartFrame: 0, durationFrames: 60,
    sourceInFrame: 0, sourceOutFrame: 30,
    timeRemap: [
      { timelineFrame: 0, sourceFrame: 0, interpolation: "linear" },
      { timelineFrame: 60, sourceFrame: 30 },
    ],
  });
  assert.equal(validateProject(project).valid, true);
  assert.deepEqual(parseProject(serializeProject(project)), project);
  video.clips[0].timeRemap[1].sourceFrame = 31;
  assert.equal(validateProject(project).valid, false);
});

test("rejects time remapping on non-video tracks until audio DSP is available", () => {
  const project = createProject({ id: "audio-remap-not-yet-supported" });
  const audio = project.sequences[0].tracks.find(track => track.type === "audio");
  audio.clips.push({
    id: "audio-retimed", timelineStartFrame: 0, durationFrames: 60,
    sourceInFrame: 0, sourceOutFrame: 30,
    timeRemap: [{ timelineFrame: 0, sourceFrame: 0 }, { timelineFrame: 60, sourceFrame: 30 }],
  });
  const result = validateProject(project);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some(error => error.includes("video tracks only")));
});
