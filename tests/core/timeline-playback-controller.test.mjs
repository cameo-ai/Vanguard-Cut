import test from "node:test";
import assert from "node:assert/strict";
import { createProject } from "../../www/src/core/project-model.mjs";
import { TimelinePlaybackController } from "../../www/src/core/timeline-playback-controller.mjs";

function fixture() {
  const project = createProject({
    id: "clock-project",
    frameRate: { numerator: 30000, denominator: 1001 },
    now: "2026-01-01T00:00:00.000Z",
  });
  const track = project.sequences[0].tracks[0];
  track.clips.push({
    id: "clip", timelineStartFrame: 0, durationFrames: 90,
    sourceInFrame: 10, sourceOutFrame: 100, mediaId: "media",
  });
  return project;
}

function fakeClock() {
  let time = 0;
  let nextId = 1;
  const callbacks = new Map();
  return {
    now: () => time,
    requestFrame(callback) {
      const id = nextId++;
      callbacks.set(id, callback);
      return id;
    },
    cancelFrame(id) { callbacks.delete(id); },
    advance(milliseconds) {
      time += milliseconds;
      const pending = [...callbacks.values()];
      callbacks.clear();
      pending.forEach(callback => callback(time));
    },
    get pending() { return callbacks.size; },
  };
}

test("plays by rational frame clock and emits only when frame changes", () => {
  const project = fixture();
  const clock = fakeClock();
  const frames = [];
  const playback = new TimelinePlaybackController({
    project,
    requestFrame: clock.requestFrame,
    cancelFrame: clock.cancelFrame,
    now: clock.now,
    onFrame: plan => frames.push(plan.frame),
  });
  playback.play();
  clock.advance(500);
  assert.equal(playback.currentFrame, 14);
  clock.advance(500);
  assert.equal(playback.currentFrame, 29);
  assert.ok(frames.includes(14));
  assert.ok(frames.includes(29));
  assert.equal(playback.isPlaying, true);
  playback.dispose();
  assert.equal(clock.pending, 0);
});

test("seeks while playing without losing the frame-clock anchor", () => {
  const clock = fakeClock();
  const playback = new TimelinePlaybackController({
    project: fixture(),
    requestFrame: clock.requestFrame,
    cancelFrame: clock.cancelFrame,
    now: clock.now,
  });
  playback.play();
  playback.seek(40);
  clock.advance(1000);
  assert.equal(playback.currentFrame, 69);
  playback.pause();
  assert.equal(playback.isPlaying, false);
  assert.equal(clock.pending, 0);
});

test("stops at the last frame and restarts from the beginning", () => {
  const clock = fakeClock();
  const playback = new TimelinePlaybackController({
    project: fixture(),
    requestFrame: clock.requestFrame,
    cancelFrame: clock.cancelFrame,
    now: clock.now,
  });
  playback.play();
  clock.advance(4000);
  assert.equal(playback.currentFrame, 89);
  assert.equal(playback.isPlaying, false);
  assert.equal(clock.pending, 0);
  playback.play();
  assert.equal(playback.currentFrame, 0);
  playback.pause();
});

test("rejects out-of-range seeks and requires an injected scheduler", () => {
  const project = fixture();
  assert.throws(() => new TimelinePlaybackController({ project }), /requestFrame and cancelFrame/);
  const clock = fakeClock();
  const playback = new TimelinePlaybackController({
    project,
    requestFrame: clock.requestFrame,
    cancelFrame: clock.cancelFrame,
    now: clock.now,
  });
  assert.throws(() => playback.seek(-1), /outside the sequence bounds/);
  assert.throws(() => playback.seek(91), /outside the sequence bounds/);
});

test("playback continues over layers that outlast the clips", () => {
  const clock = fakeClock();
  let extra = 0;
  const controller = new TimelinePlaybackController({ project: fixture(), ...clock, minimumEndFrame: () => extra });
  assert.equal(controller.endFrame, 90);
  extra = 180;
  assert.equal(controller.endFrame, 180);
  controller.seek(89);
  controller.play();
  clock.advance(2000);
  assert.ok(controller.currentFrame > 89);
  assert.equal(controller.isPlaying, true);
  clock.advance(5000);
  assert.equal(controller.currentFrame, 179);
  assert.equal(controller.isPlaying, false);
});
