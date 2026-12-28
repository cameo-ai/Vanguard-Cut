import test from "node:test";
import assert from "node:assert/strict";
import { evaluateClipSourceFrame, validateClipTimeRemap } from "../../www/src/core/time-remap.mjs";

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
