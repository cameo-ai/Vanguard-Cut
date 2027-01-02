import test from "node:test";
import assert from "node:assert/strict";
import { keyPixels, parseColor, inheritFromSplit } from "../../www/src/core/chroma-key.mjs";

const key = (pixel, options) => [...keyPixels(Uint8ClampedArray.from(pixel), { color: "#00b140", ...options })];

test("the chosen green, lit or shaded, becomes transparent", () => {
  assert.equal(key([0, 177, 64, 255])[3], 0);
  assert.equal(key([10, 140, 55, 255])[3], 0);
});

test("skin, white, black and red stay as they were", () => {
  for (const pixel of [[224, 172, 140, 255], [255, 255, 255, 255], [0, 0, 0, 255], [200, 20, 30, 255]]) assert.deepEqual(key(pixel), pixel);
});

test("the colour is read from its hex text, with green by default", () => {
  assert.deepEqual(parseColor("#0000ff"), [0, 0, 255]);
  assert.deepEqual(parseColor("nada"), [0, 177, 64]);
});

test("the second half of a split keeps the green screen", () => {
  const clips = [
    { id: "c", mediaId: "m", sourceInFrame: 60, durationFrames: 30 },
    { id: "a", mediaId: "m", sourceInFrame: 0, durationFrames: 30 },
    { id: "b", mediaId: "m", sourceInFrame: 30, durationFrames: 30 },
    { id: "x", mediaId: "otro", sourceInFrame: 30, durationFrames: 30 },
  ];
  assert.deepEqual(inheritFromSplit(clips, { a: { on: true } }), { b: { on: true }, c: { on: true } });
  assert.deepEqual(inheritFromSplit(clips, { a: { on: true }, b: { on: false }, c: { on: false } }), {});
});
