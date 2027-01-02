import test from "node:test";
import assert from "node:assert/strict";
import { collectSnapCandidates, findSnapCandidate, snapTimelineFrame } from "../../www/src/core/timeline-snapping.mjs";

test("snaps to the playhead when it is within the pixel threshold", () => {
  const result = snapTimelineFrame({ desiredFrame: 103, pixelsPerFrame: 0.5, thresholdPx: 2, playheadFrame: 100 });
  assert.equal(result.frame, 100);
  assert.equal(result.snapped, true);
  assert.equal(result.target.kind, "playhead");
});

test("uses pixel distance rather than a fixed frame radius at different zoom levels", () => {
  const candidate = [{ frame: 110, kind: "marker", id: "m1" }];
  assert.equal(findSnapCandidate({ desiredFrame: 100, pixelsPerFrame: 0.1, thresholdPx: 8, candidates: candidate }).snapped, true);
  assert.equal(findSnapCandidate({ desiredFrame: 100, pixelsPerFrame: 1, thresholdPx: 8, candidates: candidate }).snapped, false);
});

test("snaps to both clip edges and ignores the clip being moved", () => {
  const clips = [
    { id: "moving", timelineStartFrame: 10, durationFrames: 20 },
    { id: "neighbor", timelineStartFrame: 80, durationFrames: 30 },
  ];
  const candidates = collectSnapCandidates({ clips, excludeClipId: "moving" });
  assert.deepEqual(candidates.map(item => [item.frame, item.kind]), [[80, "clip-start"], [110, "clip-end"]]);
  const result = snapTimelineFrame({ desiredFrame: 108, pixelsPerFrame: 1, thresholdPx: 3, clips, excludeClipId: "moving" });
  assert.equal(result.frame, 110);
  assert.equal(result.target.kind, "clip-end");
});

test("snaps to project markers and preserves marker identity", () => {
  const result = snapTimelineFrame({
    desiredFrame: 51,
    pixelsPerFrame: 1,
    thresholdPx: 2,
    markers: [{ id: "intro", frame: 50, name: "Intro" }],
  });
  assert.equal(result.frame, 50);
  assert.equal(result.target.id, "intro");
  assert.equal(result.target.label, "Intro");
});

test("prefers playhead over marker and clip edges at an equal distance", () => {
  const result = findSnapCandidate({
    desiredFrame: 101,
    pixelsPerFrame: 1,
    thresholdPx: 2,
    candidates: [
      { frame: 100, kind: "clip-start", id: "c" },
      { frame: 100, kind: "marker", id: "m" },
      { frame: 100, kind: "playhead", id: "playhead" },
    ],
  });
  assert.equal(result.target.kind, "playhead");
});

test("returns the original frame outside the threshold and validates input", () => {
  const result = findSnapCandidate({ desiredFrame: 10, pixelsPerFrame: 1, thresholdPx: 2, candidates: [{ frame: 20, kind: "marker" }] });
  assert.deepEqual(result, { frame: 10, snapped: false, target: null });
  assert.throws(() => findSnapCandidate({ desiredFrame: -1, pixelsPerFrame: 1 }), /non-negative integer/);
  assert.throws(() => findSnapCandidate({ desiredFrame: 1, pixelsPerFrame: 0 }), /positive finite/);
});
