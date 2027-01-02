import test from "node:test";
import assert from "node:assert/strict";
import { detectBeats, beatFrames } from "../../www/src/core/beats.mjs";

test("finds one hit every half second", () => {
  const rate = 8000, samples = new Float32Array(rate * 4);
  for (let beat = 0; beat < 8; beat++) {
    const at = Math.round((beat * 0.5 + 0.1) * rate);
    for (let i = 0; i < 400; i++) samples[at + i] = Math.sin(i) * (1 - i / 400);
  }
  const found = detectBeats(samples, rate);
  assert.equal(found.length, 8);
  found.forEach((time, i) => assert.ok(Math.abs(time - (i * 0.5 + 0.1)) < 0.03));
});

test("silence and a steady tone have no rhythm", () => {
  assert.deepEqual(detectBeats(new Float32Array(16000), 8000), []);
  assert.ok(detectBeats(Float32Array.from({ length: 32000 }, (_, i) => 0.5 * Math.sin(i * 0.9)), 8000).length <= 1);
});

test("markers follow the clip that is moved or trimmed", () => {
  const clip = { mediaId: "m", timelineStartFrame: 100, sourceInFrame: 30, durationFrames: 60 };
  assert.deepEqual(beatFrames([clip], { m: [0, 1, 2, 3, 4] }, 30), [100, 130]);
  assert.deepEqual(beatFrames([clip], { m: [1, 1.5, 2, 2.5] }, 30, 2), [100, 130]);
});
