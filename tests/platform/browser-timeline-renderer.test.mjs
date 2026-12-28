import test from "node:test";
import assert from "node:assert/strict";
import { renderBrowserTimelinePlanToCanvas } from "../../www/src/platform/browser-timeline-renderer.mjs";

function context() {
  const calls = [];
  return {
    calls, filter: "none",
    save() { calls.push("save"); }, restore() { calls.push("restore"); },
    setTransform() {}, clearRect() {}, fillRect() {},
    drawImage(frame) { calls.push(frame.id); },
    fillText() {},
  };
}

test("resolves multiple media frames and composites them in render-plan order", async () => {
  const ctx = context();
  const requests = [];
  const result = await renderBrowserTimelinePlanToCanvas({
    frame: 18,
    videoLayers: [
      { clipId: "upper", mediaId: "m2", sourceTimeSeconds: 2 },
      { clipId: "lower", mediaId: "m1", sourceTimeSeconds: 1 },
    ],
    textLayers: [],
  }, {
    context: ctx, width: 640, height: 360,
    decoder: { async getFrame(layer) {
      requests.push(layer.mediaId);
      return { id: layer.clipId };
    } },
  });
  assert.deepEqual(requests, ["m2", "m1"]);
  assert.deepEqual(ctx.calls.filter(value => typeof value === "string" && value !== "save" && value !== "restore"), ["upper", "lower"]);
  assert.deepEqual(result.renderedVideoClipIds, ["upper", "lower"]);
  assert.deepEqual(result.missingVideoClipIds, []);
});

test("reports missing media without failing the complete composition", async () => {
  const ctx = context();
  const result = await renderBrowserTimelinePlanToCanvas({
    frame: 0,
    videoLayers: [{ clipId: "offline", mediaId: "missing", sourceTimeSeconds: 0 }],
    textLayers: [],
  }, {
    context: ctx, width: 100, height: 100,
    decoder: { async getFrame() { return null; } },
  });
  assert.deepEqual(result.missingVideoClipIds, ["offline"]);
});

test("propagates decode errors and validates decoder and render plan", async () => {
  await assert.rejects(renderBrowserTimelinePlanToCanvas({ videoLayers: [] }, {}), /decoder/);
  await assert.rejects(renderBrowserTimelinePlanToCanvas(null, {
    decoder: { getFrame() {} },
  }), /render plan/);
  await assert.rejects(renderBrowserTimelinePlanToCanvas({
    videoLayers: [{ clipId: "bad" }], textLayers: [],
  }, {
    context: context(), width: 10, height: 10,
    decoder: { async getFrame() { throw new Error("decode failed"); } },
  }), /decode failed/);
});
