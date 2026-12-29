import test from "node:test";
import assert from "node:assert/strict";
import { createProject } from "../../www/src/core/project-model.mjs";
import {
  createTimelineRenderPlan,
  createTimelineAudioSchedule,
  getSequenceFrameBounds,
  timelineFrameAtTime,
  resolvePlayheadFrame,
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

test("builds a complete audio schedule including clips not yet active", () => {
  const project = fixture();
  const audioTrack = project.sequences[0].tracks.find(track => track.type === "audio");
  audioTrack.gain = 0.8;
  audioTrack.pan = -0.25;
  audioTrack.clips.push({
    id: "a2", mediaId: "media-a2", timelineStartFrame: 120,
    sourceInFrame: 300, sourceOutFrame: 360, durationFrames: 60,
    gain: 0.5, pan: 0.25, source: { kind: "android-content-uri", uri: "content://audio/2" },
  });

  const schedule = createTimelineAudioSchedule(project);
  assert.equal(schedule.audioLayers.length, 2);
  assert.deepEqual(schedule.audioLayers.map(layer => layer.clipId), ["a1", "a2"]);
  assert.equal(schedule.audioLayers[1].timelineStartFrame, 120);
  assert.equal(schedule.audioLayers[1].timelineEndFrame, 180);
  assert.equal(schedule.audioLayers[1].sourceFrame, 300);
  assert.equal(schedule.audioLayers[1].sourceStartTimeUs, 10_010_000);
  assert.equal(schedule.audioLayers[1].timelineStartTimeUs, 4_004_000);
  assert.equal(schedule.audioLayers[1].trackGain, 0.8);
  assert.equal(schedule.audioLayers[1].trackPan, -0.25);
  assert.equal(schedule.audioLayers[1].gain, 0.5);
  assert.equal(schedule.audioLayers[1].clipPan, 0.25);
  assert.equal(schedule.audioLayers[1].source.uri, "content://audio/2");
});

test("audio schedule converts fractional retimed source origins to microseconds", () => {
  const project = fixture();
  const audio = project.sequences[0].tracks.find(track => track.type === "audio");
  audio.clips[0].timelineStartFrame = 15;
  audio.clips[0].timeRemap = [
    { timelineFrame: 0, sourceFrame: 200.5, interpolation: "linear" },
    { timelineFrame: 60, sourceFrame: 230.5 },
  ];

  const layer = createTimelineAudioSchedule(project).audioLayers[0];
  assert.equal(layer.sourceFrame, 200.5);
  assert.equal(layer.sourceStartTimeUs, 6_690_017);
  assert.equal(layer.timelineStartTimeUs, 500_500);
});

test("audio schedule applies solo, mute and disabled-track rules", () => {
  const project = fixture();
  const first = project.sequences[0].tracks.find(track => track.type === "audio");
  first.solo = true;
  const second = {
    id: "audio-secondary", name: "Audio 2", type: "audio",
    enabled: true, muted: false, solo: false, gain: 1, pan: 0,
    clips: [{ id: "a2", mediaId: "media-a2", timelineStartFrame: 120,
      sourceInFrame: 0, sourceOutFrame: 60, durationFrames: 60 }],
  };
  project.sequences[0].tracks.push(second);
  assert.deepEqual(createTimelineAudioSchedule(project).audioLayers.map(layer => layer.clipId), ["a1"]);
  first.muted = true;
  assert.deepEqual(createTimelineAudioSchedule(project).audioLayers.map(layer => layer.clipId), ["a2"]);
  second.enabled = false;
  assert.deepEqual(createTimelineAudioSchedule(project).audioLayers, []);
});

test("returns sequence bounds and converts seconds using rational frame rate", () => {
  const project = fixture();
  assert.deepEqual(getSequenceFrameBounds(project), { startFrame: 0, endFrame: 70 });
  assert.equal(timelineFrameAtTime(1, project), 30);
  assert.equal(timelineFrameAtTime(1, project, "floor"), 29);
});

test("rejects invalid frames and unknown sequences", () => {
  const project = fixture();
  assert.throws(() => createTimelineRenderPlan(project, -1), /non-negative safe integer/);
  assert.throws(() => createTimelineRenderPlan(project, 1.5), /non-negative safe integer/);
  assert.throws(() => createTimelineRenderPlan(project, 1, "missing"), /Sequence does not exist/);
});

test("maps timeline frames through a constant half-speed remap", () => {
  const project = fixture();
  const video = project.sequences[0].tracks.find(track => track.type === "video").clips[0];
  video.timeRemap = [
    { timelineFrame: 0, sourceFrame: 100, interpolation: "linear" },
    { timelineFrame: 60, sourceFrame: 130 },
  ];
  const plan = createTimelineRenderPlan(project, 40);
  assert.equal(plan.videoLayers[0].sourceFrame, 115);
  assert.equal(plan.videoLayers[0].offsetFrames, 30);
});

test("includes instantaneous playback rate for retimed audio layers", () => {
  const project = fixture();
  const audio = project.sequences[0].tracks.find(track => track.type === "audio").clips[0];
  audio.timeRemap = [
    { timelineFrame: 0, sourceFrame: 200, interpolation: "linear" },
    { timelineFrame: 60, sourceFrame: 230 },
  ];
  const layer = createTimelineRenderPlan(project, 25).audioLayers[0];
  assert.equal(layer.playbackRate, 0.5);
  assert.equal(layer.sourceFrame, 207.5);
});

test("maps a Bézier time-remap curve deterministically", () => {
  const project = fixture();
  const video = project.sequences[0].tracks.find(track => track.type === "video").clips[0];
  video.timeRemap = [
    { timelineFrame: 0, sourceFrame: 100, interpolation: "bezier", outTangent: { timelineFrame: 20, sourceFrame: 100 } },
    { timelineFrame: 60, sourceFrame: 160, inTangent: { timelineFrame: 40, sourceFrame: 160 } },
  ];
  const first = createTimelineRenderPlan(project, 30).videoLayers[0].sourceFrame;
  const second = createTimelineRenderPlan(project, 30).videoLayers[0].sourceFrame;
  assert.equal(first, second);
  assert.ok(first > 100 && first < 160);
});

test("prefers the authoritative timeline frame over a stale legacy video clock", () => {
  const project = fixture();
  assert.equal(resolvePlayheadFrame(47, 0.2, project), 47);
  assert.equal(resolvePlayheadFrame(null, 1, project), 30);
  assert.equal(resolvePlayheadFrame(undefined, 0.5, project), 15);
  assert.equal(resolvePlayheadFrame(-1, 1, project), 30);
});

test("resolves fallback playhead seconds with the rational sequence frame rate", () => {
  const project = fixture();
  assert.equal(resolvePlayheadFrame(null, 1001 / 30000, project), 1);
  assert.equal(resolvePlayheadFrame(null, -2, project), 0);
  assert.throws(() => resolvePlayheadFrame(null, 0, null), /project with a frame rate/);
});


test("applies audio solo, mute and enabled-track filtering without affecting video", () => {
  const project = fixture();
  const sequence = project.sequences[0];
  const firstAudio = sequence.tracks.find(track => track.type === "audio");
  firstAudio.solo = true;
  const secondAudio = {
    id: "audio-secondary", name: "Audio 2", type: "audio",
    enabled: true, muted: false, solo: false, gain: 1, pan: 0,
    clips: [{ id: "a2", mediaId: "media-a2", timelineStartFrame: 10,
      sourceInFrame: 0, sourceOutFrame: 60, durationFrames: 60 }],
  };
  sequence.tracks.push(secondAudio);
  let plan = createTimelineRenderPlan(project, 25);
  assert.deepEqual(plan.audioLayers.map(layer => layer.clipId), ["a1"]);
  assert.equal(plan.videoLayers.length, 1);

  firstAudio.muted = true;
  plan = createTimelineRenderPlan(project, 25);
  assert.deepEqual(plan.audioLayers.map(layer => layer.clipId), ["a2"]);

  firstAudio.muted = false;
  firstAudio.solo = false;
  secondAudio.enabled = false;
  plan = createTimelineRenderPlan(project, 25);
  assert.deepEqual(plan.audioLayers.map(layer => layer.clipId), ["a1"]);
});

test("combines clip fades and frame-based gain and pan automation in audio layers", () => {
  const project = fixture();
  const audio = project.sequences[0].tracks.find(track => track.type === "audio");
  const clip = audio.clips[0];
  clip.fadeInSeconds = 1;
  clip.fadeOutSeconds = 1;
  clip.automationGain = [
    { frame: 0, value: 0.5, interpolation: "linear" },
    { frame: 60, value: 1 },
  ];
  clip.automationPan = [
    { frame: 0, value: -1, interpolation: "linear" },
    { frame: 60, value: 1 },
  ];

  const plan = createTimelineRenderPlan(project, 25);
  const layer = plan.audioLayers[0];
  const elapsed = 15 * 1001 / 30000;
  const duration = 60 * 1001 / 30000;
  const fade = Math.min(1, elapsed, duration - elapsed);
  const automatedGain = 0.5 + (1 - 0.5) * (15 / 60);
  assert.ok(Math.abs(layer.gain - 0.5 * fade * automatedGain) < 1e-12);
  assert.ok(Math.abs(layer.clipPan - (-1 + 2 * 15 / 60)) < 1e-12);
});
