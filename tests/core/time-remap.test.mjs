import test from "node:test";
import assert from "node:assert/strict";
import { evaluateClipPlaybackRate, evaluateClipSourceFrame, extendClipTimeRemapEnd, extendClipTimeRemapStart, insertClipTimeRemapPoint, splitClipTimeRemap, validateClipTimeRemap } from "../../www/src/core/time-remap.mjs";

function clip(timeRemap) {
  return {
    durationFrames: 30,
    sourceInFrame: 0,
    sourceOutFrame: 30,
    timeRemap,
  };
}

test("default Bézier tangents preserve linear source mapping", () => {
  const item = clip([
    { timelineFrame: 0, sourceFrame: 0, interpolation: "bezier" },
    { timelineFrame: 30, sourceFrame: 30 },
  ]);
  assert.ok(Math.abs(evaluateClipSourceFrame(item, 15) - 15) < 1e-6);
  assert.deepEqual(validateClipTimeRemap(item), []);
});

test("supports a zero-speed hold segment without advancing source time", () => {
  const item = clip([
    { timelineFrame: 0, sourceFrame: 8, interpolation: "linear" },
    { timelineFrame: 30, sourceFrame: 8 },
  ]);
  assert.deepEqual(validateClipTimeRemap(item), []);
  for (const frame of [0, 1, 10, 15, 29, 30]) {
    assert.equal(evaluateClipSourceFrame(item, frame), 8);
  }
});

test("custom Bézier tangents shape the source-time ramp", () => {
  const item = clip([
    {
      timelineFrame: 0,
      sourceFrame: 0,
      interpolation: "bezier",
      outTangent: { timelineFrame: 10, sourceFrame: 0 },
    },
    {
      timelineFrame: 30,
      sourceFrame: 30,
      inTangent: { timelineFrame: 20, sourceFrame: 0 },
    },
  ]);
  assert.ok(evaluateClipSourceFrame(item, 15) < 10);
  assert.ok(evaluateClipSourceFrame(item, 29) < 30);
  assert.deepEqual(validateClipTimeRemap(item), []);
});

test("rejects crossed or out-of-segment Bézier handles", () => {
  const crossed = clip([
    {
      timelineFrame: 0,
      sourceFrame: 0,
      interpolation: "bezier",
      outTangent: { timelineFrame: 22, sourceFrame: 18 },
    },
    {
      timelineFrame: 30,
      sourceFrame: 30,
      inTangent: { timelineFrame: 12, sourceFrame: 10 },
    },
  ]);
  assert.match(validateClipTimeRemap(crossed).join(" "), /tangents must remain ordered/);
});

test("linear segments ignore Bézier tangents and retain linear mapping", () => {
  const item = clip([
    { timelineFrame: 0, sourceFrame: 0, interpolation: "linear" },
    { timelineFrame: 30, sourceFrame: 24 },
  ]);
  assert.equal(evaluateClipSourceFrame(item, 15), 12);
  assert.deepEqual(validateClipTimeRemap(item), []);
});

test("rejects remap curves that exceed the original source-out boundary", () => {
  const item = clip([
    { timelineFrame: 0, sourceFrame: 0, interpolation: "linear" },
    { timelineFrame: 30, sourceFrame: 31 },
  ]);
  assert.match(validateClipTimeRemap(item).join(" "), /exceeds the clip source-out frame/);
});

test("rejects invalid source bounds before accepting a remap", () => {
  const item = clip([
    { timelineFrame: 0, sourceFrame: 0, interpolation: "linear" },
    { timelineFrame: 30, sourceFrame: 30 },
  ]);
  item.sourceInFrame = 4.5;
  assert.match(validateClipTimeRemap(item).join(" "), /non-negative integer source-in/);
  item.sourceInFrame = 0;
  item.sourceOutFrame = 0;
  assert.match(validateClipTimeRemap(item).join(" "), /source-out frame greater than source-in/);
});


test("splitting a linear retiming curve preserves every sampled source frame", () => {
  const original = clip([
    { timelineFrame: 0, sourceFrame: 0, interpolation: "linear" },
    { timelineFrame: 30, sourceFrame: 24 },
  ]);
  const split = splitClipTimeRemap(original, 13);
  const left = { ...original, durationFrames: 13, sourceOutFrame: split.sourceFrame, timeRemap: split.left };
  const right = { ...original, durationFrames: 17, sourceInFrame: split.sourceFrame, timeRemap: split.right };

  for (let frame = 0; frame <= 30; frame++) {
    const actual = frame <= 13
      ? evaluateClipSourceFrame(left, frame)
      : evaluateClipSourceFrame(right, frame - 13);
    assert.ok(Math.abs(actual - evaluateClipSourceFrame(original, frame)) < 1e-6, `frame ${frame}`);
  }
});

test("splitting a Bézier retiming curve preserves its source-time mapping", () => {
  const original = clip([
    {
      timelineFrame: 0,
      sourceFrame: 0,
      interpolation: "bezier",
      outTangent: { timelineFrame: 8, sourceFrame: 1 },
    },
    {
      timelineFrame: 30,
      sourceFrame: 30,
      inTangent: { timelineFrame: 22, sourceFrame: 25 },
    },
  ]);
  const split = splitClipTimeRemap(original, 13);
  const left = { ...original, durationFrames: 13, sourceOutFrame: split.sourceFrame, timeRemap: split.left };
  const right = { ...original, durationFrames: 17, sourceInFrame: split.sourceFrame, timeRemap: split.right };

  for (let frame = 0; frame <= 30; frame++) {
    const actual = frame <= 13
      ? evaluateClipSourceFrame(left, frame)
      : evaluateClipSourceFrame(right, frame - 13);
    assert.ok(Math.abs(actual - evaluateClipSourceFrame(original, frame)) < 1e-5, `frame ${frame}`);
  }
});


test("inserting a control point preserves a Bézier curve and its global coordinates", () => {
  const original = clip([
    {
      timelineFrame: 0,
      sourceFrame: 0,
      interpolation: "bezier",
      outTangent: { timelineFrame: 8, sourceFrame: 1 },
    },
    {
      timelineFrame: 30,
      sourceFrame: 30,
      inTangent: { timelineFrame: 22, sourceFrame: 25 },
    },
  ]);
  const inserted = insertClipTimeRemapPoint(original, 13);
  const updated = { ...original, timeRemap: inserted };

  assert.deepEqual(inserted.map(point => point.timelineFrame), [0, 13, 30]);
  assert.deepEqual(validateClipTimeRemap(updated), []);
  for (let frame = 0; frame <= 30; frame++) {
    assert.ok(
      Math.abs(evaluateClipSourceFrame(updated, frame) - evaluateClipSourceFrame(original, frame)) < 1e-5,
      `frame ${frame}`,
    );
  }
});

test("extending a Bézier curve end preserves its existing mapping and continues terminal speed", () => {
  const original = clip([
    { timelineFrame: 0, sourceFrame: 0, interpolation: "bezier",
      outTangent: { timelineFrame: 10, sourceFrame: 2 } },
    { timelineFrame: 30, sourceFrame: 24,
      inTangent: { timelineFrame: 25, sourceFrame: 20 } },
  ]);
  const extended = { ...original, durationFrames: 40, sourceOutFrame: 32,
    timeRemap: extendClipTimeRemapEnd(original, 10) };
  assert.deepEqual(validateClipTimeRemap(extended), []);
  for (let frame = 0; frame <= 30; frame++) {
    assert.ok(Math.abs(evaluateClipSourceFrame(extended, frame) - evaluateClipSourceFrame(original, frame)) < 1e-6);
  }
  assert.ok(Math.abs(evaluateClipSourceFrame(extended, 40) - 32) < 1e-6);
});

test("extending a Bézier curve start preserves its original mapping at shifted offsets", () => {
  const original = { ...clip([
    { timelineFrame: 0, sourceFrame: 10, interpolation: "bezier",
      outTangent: { timelineFrame: 8, sourceFrame: 12 } },
    { timelineFrame: 30, sourceFrame: 40,
      inTangent: { timelineFrame: 22, sourceFrame: 35 } },
  ]), sourceOutFrame: 40 };
  const extended = { ...original, durationFrames: 40, sourceInFrame: 6, sourceOutFrame: 40,
    timeRemap: extendClipTimeRemapStart(original, 10) };
  assert.deepEqual(validateClipTimeRemap(extended), []);
  for (let frame = 0; frame <= 30; frame++) {
    assert.ok(Math.abs(evaluateClipSourceFrame(extended, frame + 10) - evaluateClipSourceFrame(original, frame)) < 1e-6);
  }
  assert.equal(extended.timeRemap[0].timelineFrame, 0);
  assert.equal(extended.timeRemap[1].timelineFrame, 10);
});

test("evaluates constant, accelerated and frozen playback rates", () => {
  const half = clip([
    { timelineFrame: 0, sourceFrame: 0, interpolation: "linear" },
    { timelineFrame: 30, sourceFrame: 15 },
  ]);
  const double = clip([
    { timelineFrame: 0, sourceFrame: 0, interpolation: "linear" },
    { timelineFrame: 30, sourceFrame: 60 },
  ]);
  const frozen = clip([
    { timelineFrame: 0, sourceFrame: 12, interpolation: "linear" },
    { timelineFrame: 30, sourceFrame: 12 },
  ]);
  assert.equal(evaluateClipPlaybackRate(half, 15), 0.5);
  assert.equal(evaluateClipPlaybackRate(double, 15), 2);
  assert.equal(evaluateClipPlaybackRate(frozen, 15), 0);
});

test("evaluates deterministic instantaneous playback rate on Bézier ramps", () => {
  const ramp = clip([
    { timelineFrame: 0, sourceFrame: 0, interpolation: "bezier",
      outTangent: { timelineFrame: 5, sourceFrame: 0 } },
    { timelineFrame: 30, sourceFrame: 30,
      inTangent: { timelineFrame: 25, sourceFrame: 30 } },
  ]);
  const first = evaluateClipPlaybackRate(ramp, 15);
  const second = evaluateClipPlaybackRate(ramp, 15);
  assert.equal(first, second);
  assert.ok(first > 0 && first < 2);
});
