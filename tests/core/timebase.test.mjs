import test from "node:test";
import assert from "node:assert/strict";
import {
  createFrameRate,
  framesToSeconds,
  secondsToFrames,
  rescaleFrames,
} from "../../www/src/core/timebase.mjs";

test("normalizes rational frame rates", () => {
  assert.deepEqual(createFrameRate(60000, 2002), { numerator: 30000, denominator: 1001 });
});

test("converts frames at integer frame rates", () => {
  assert.equal(framesToSeconds(90, createFrameRate(30, 1)), 3);
  assert.equal(secondsToFrames(3, createFrameRate(30, 1)), 90);
});

test("keeps fractional frame rates rational", () => {
  const rate = createFrameRate(30000, 1001);
  assert.equal(framesToSeconds(30000, rate), 1001);
  assert.equal(secondsToFrames(1001, rate), 30000);
});

test("supports explicit rounding when converting seconds", () => {
  const rate = createFrameRate(24, 1);
  assert.equal(secondsToFrames(1.01, rate, "floor"), 24);
  assert.equal(secondsToFrames(1.01, rate, "ceil"), 25);
  assert.equal(secondsToFrames(1.01, rate, "nearest"), 24);
});

test("rescales a frame position between rates", () => {
  assert.equal(rescaleFrames(30, createFrameRate(30, 1), createFrameRate(60, 1)), 60);
});

test("rejects invalid time values and frame rates", () => {
  assert.throws(() => createFrameRate(0, 1), RangeError);
  assert.throws(() => framesToSeconds(-1, createFrameRate(30, 1)), RangeError);
  assert.throws(() => secondsToFrames(-0.5, createFrameRate(30, 1)), RangeError);
  assert.throws(() => secondsToFrames(1, createFrameRate(30, 1), "truncate"), TypeError);
});
