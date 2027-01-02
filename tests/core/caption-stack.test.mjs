import test from "node:test";
import assert from "node:assert/strict";
import { stackBoxes } from "../../www/src/core/caption-stack.mjs";

test("a second subtitle at the bottom goes above the first", () => {
  assert.deepEqual(stackBoxes([{ top: 800, height: 60 }, { top: 800, height: 60 }, { top: 800, height: 60 }], 1000), [800, 740, 680]);
});

test("a second subtitle at the top goes below the first", () => {
  assert.deepEqual(stackBoxes([{ top: 100, height: 60 }, { top: 110, height: 80 }], 1000), [100, 160]);
});

test("boxes that do not touch stay where they are", () => {
  assert.deepEqual(stackBoxes([{ top: 800, height: 60 }, { top: 500, height: 60 }], 1000), [800, 500]);
});
