import test from "node:test";
import assert from "node:assert/strict";
import { rippleItems, rippleClips } from "../../www/src/core/ripple.mjs";

test("makes room only from the insertion point", () => {
  const items = [{ start: 0, end: 10 }, { start: 5, end: 7 }];
  rippleItems(items, 5, 3);
  assert.deepEqual(items, [{ start: 0, end: 10 }, { start: 8, end: 10 }]);
  rippleItems(items, 8, -3);
  assert.deepEqual(items[1], { start: 5, end: 7 });
});

const clip = (id, timelineStartFrame, durationFrames) => ({ id, timelineStartFrame, durationFrames });

test("moves the later clips first so they never overlap on the way", () => {
  assert.deepEqual(rippleClips([clip("a", 0, 100), clip("b", 100, 50)], 0, 90), [
    { clipId: "b", timelineStartFrame: 190 }, { clipId: "a", timelineStartFrame: 90 },
  ]);
});

test("closing room does not go over a clip that stays", () => {
  assert.deepEqual(rippleClips([clip("a", 0, 100), clip("b", 120, 50)], 110, -90), [{ clipId: "b", timelineStartFrame: 100 }]);
});
