import test from "node:test";
import assert from "node:assert/strict";
import { renderTimelinePlanToCanvas } from "../../www/src/platform/canvas-compositor.mjs";

function fakeContext() {
  const calls = [];
  const context = {
    calls,
    filter: "none",
    save() { calls.push(["save"]); },
    restore() { calls.push(["restore"]); },
    setTransform(...args) { calls.push(["setTransform", ...args]); },
    clearRect(...args) { calls.push(["clearRect", ...args]); },
    fillRect(...args) { calls.push(["fillRect", ...args]); },
    drawImage(...args) { calls.push(["drawImage", ...args]); },
    fillText(...args) { calls.push(["fillText", ...args]); },
  };
  return context;
}

function plan() {
  return {
    frame: 24,
    videoLayers: [
      { clipId: "v1", effects: [{ type: "color-adjustment", brightness: 110, contrast: 95, saturation: 120, filter: "warm" }] },
      { clipId: "v2", effects: [] },
      { clipId: "missing", effects: [] },
    ],
    textLayers: [
      { clipId: "t1", content: "Vanguard", style: { fontSize: 42, color: "#fff", position: "center", shadow: true } },
      { clipId: "t2", content: "Second line\nSubtitle", style: { position: "bottom", shadow: false } },
    ],
  };
}

test("composites video layers in order, applies clip effects and draws text overlays", () => {
  const context = fakeContext();
  const drawables = new Map([["v1", { name: "first" }], ["v2", { name: "second" }]]);
  const result = renderTimelinePlanToCanvas(plan(), {
    context, width: 1920, height: 1080,
    resolveVideoFrame: layer => drawables.get(layer.clipId) || null,
    background: "#101010",
  });
  assert.deepEqual(result, {
    frame: 24,
    renderedVideoClipIds: ["v1", "v2"],
    missingVideoClipIds: ["missing"],
    renderedTextClipIds: ["t1", "t2"],
  });
  const draws = context.calls.filter(call => call[0] === "drawImage");
  assert.deepEqual(draws.map(call => call[1].name), ["first", "second"]);
  const texts = context.calls.filter(call => call[0] === "fillText");
  assert.deepEqual(texts.map(call => call[1]), ["Vanguard", "Second line", "Subtitle"]);
  assert.ok(context.calls.some(call => call[0] === "fillRect"));
});

test("renders an empty transparent frame and reports no active layers", () => {
  const context = fakeContext();
  const result = renderTimelinePlanToCanvas({
    frame: 0, videoLayers: [], textLayers: [],
  }, { context, width: 640, height: 360, resolveVideoFrame: () => null });
  assert.deepEqual(result, {
    frame: 0,
    renderedVideoClipIds: [],
    missingVideoClipIds: [],
    renderedTextClipIds: [],
  });
  assert.ok(context.calls.some(call => call[0] === "clearRect"));
});

test("restores canvas state when a media resolver throws", () => {
  const context = fakeContext();
  assert.throws(() => renderTimelinePlanToCanvas(plan(), {
    context, width: 100, height: 100,
    resolveVideoFrame() { throw new Error("decoder unavailable"); },
  }), /decoder unavailable/);
  const saves = context.calls.filter(call => call[0] === "save").length;
  const restores = context.calls.filter(call => call[0] === "restore").length;
  assert.equal(saves, restores);
});

test("validates render plan, canvas dimensions and resolver", () => {
  const context = fakeContext();
  assert.throws(() => renderTimelinePlanToCanvas(null, {}), /render plan/);
  assert.throws(() => renderTimelinePlanToCanvas(plan(), {
    context, width: 0, height: 100, resolveVideoFrame: () => null,
  }), /dimensions/);
  assert.throws(() => renderTimelinePlanToCanvas(plan(), {
    context, width: 100, height: 100,
  }), /resolver/);
});
