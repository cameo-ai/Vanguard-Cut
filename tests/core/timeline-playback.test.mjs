import test from "node:test";
import assert from "node:assert/strict";
import { createProject } from "../../www/src/core/project-model.mjs";
import {
  createTimelineRenderPlan,
  getSequenceFrameBounds,
  timelineFrameAtTime,
} from "../../www/src/core/timeline-playback.mjs";

function fixture() {
  const project = createProject({
    id: "playback-project",
    frameRate: { numerator: 30000, denominator: 1001 },
    now: "2026-01-01T00:00:00.000Z",
  });
  const [video, audio, text] = project.sequences[0].tracks;
  video.clips.push({
    id: "v1", mediaId: "media-v", timelineStartFrame: 10,
    sourceInFrame: 100, sourceOutFrame: 160, durationFrames: 60,
    effects: [{ type: "color-adjustment", brightness: 110 }],
  });
  audio.clips.push({
    id: "a1", mediaId: "media-a", timelineStartFrame: 10,
    sourceInFrame: 200, sourceOutFrame: 260, durationFrames: 60, gain: 0.5,
  });
  text.clips.push({
    id: "t1", timelineStartFrame: 20, durationFrames: 20,
    content: "Vanguard", style: { position: "center" },
  });
  return project;
}

test("evaluates active layers at an exact frame with source offsets", () => {
  const project = fixture();
  const plan = createTimelineRenderPlan(project, 25);
  assert.equal(plan.frame, 25);
  assert.equal(plan.frameRate.numerator, 30000);
  assert.equal(plan.frameRate.denominator, 1001);
  assert.equal(plan.videoLayers.length, 1);
  assert.equal(plan.videoLayers[0].sourceFrame, 115);
  assert.equal(plan.audioLayers[0].sourceFrame, 215);
  assert.equal(plan.textLayers[0].content, "Vanguard");
  assert.equal(plan.videoLayers[0].effects[0].brightness, 110);
  assert.ok(Math.abs(plan.timeSeconds - (25 * 1001 / 30000)) < 1e-12);
});

test("uses half-open clip ranges and excludes clips at their end frame", () => {
  const project = fixture();
  assert.equal(createTimelineRenderPlan(project, 10).videoLayers.length, 1);
  assert.equal(createTimelineRenderPlan(project, 69).videoLayers.length, 1);
  assert.equal(createTimelineRenderPlan(project, 70).videoLayers.length, 0);
  assert.equal(createTimelineRenderPlan(project, 70).audioLayers.length, 0);
  assert.equal(createTimelineRenderPlan(project, 70).textLayers.length, 0);
});

test("preserves video track order and filters disabled and muted tracks", () => {
  const project = fixture();
  const sequence = project.sequences[0];
  const upper = {
    id: "video-upper", name: "V2", type: "video",
    enabled: true, locked: false, muted: false,
    clips: [{ id: "v2", timelineStartFrame: 10, durationFrames: 60, sourceInFrame: 0, mediaId: "media-v2" }],
  };
  sequence.tracks.splice(1, 0, upper);
  sequence.tracks.find(track => track.type === "audio").muted = true;
  sequence.tracks.find(track => track.type === "text").enabled = false;
  const plan = createTimelineRenderPlan(project, 25);
  assert.deepEqual(plan.videoLayers.map(layer => layer.clipId), ["v1", "v2"]);
  assert.deepEqual(plan.videoLayers.map(layer => layer.trackIndex), [0, 1]);
  assert.equal(plan.audioLayers.length, 0);
  assert.equal(plan.textLayers.length, 0);
});

test("returns sequence bounds and converts seconds using rational frame rate", () => {
  const project = fixture();
  assert.deepEqual(getSequenceFrameBounds(project), { startFrame: 0, endFrame: 80 });
  assert.equal(timelineFrameAtTime(1, project), 30);
  assert.equal(timelineFrameAtTime(1, project, "floor"), 29);
});

test("rejects invalid frames and unknown sequences", () => {
  const project = fixture();
  assert.throws(() => createTimelineRenderPlan(project, -1), /non-negative safe integer/);
  assert.throws(() => createTimelineRenderPlan(project, 1.5), /non-negative safe integer/);
  assert.throws(() => createTimelineRenderPlan(project, 1, "missing"), /Sequence does not exist/);
});
