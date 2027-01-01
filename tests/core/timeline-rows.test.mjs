import test from "node:test";
import assert from "node:assert/strict";
import { timelineRows } from "../../www/src/core/timeline-rows.mjs";
const clip = (id, mediaId, timelineStartFrame) => ({ id, mediaId, timelineStartFrame, durationFrames: 10 });
test("gives each file its own row and keeps split parts together", () => {
  const rows = timelineRows([
    { type: "video", name: "V1", clips: [clip("b", "two", 20), clip("a", "one", 0), clip("c", "one", 10)] },
    { type: "audio", name: "A1", clips: [] },
    { type: "audio", name: "A2", clips: [clip("d", "song", 0), clip("e", "voice", 10)] },
  ]);
  assert.deepEqual(rows.map(row => [row.name, row.clips.map(item => item.id)]),
    [["V1", ["a", "c"]], ["V2", ["b"]], ["A1", []], ["A2", ["d"]], ["A3", ["e"]]]);
});
