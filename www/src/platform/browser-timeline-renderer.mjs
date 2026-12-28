import { renderTimelinePlanToCanvas } from "./canvas-compositor.mjs";

/**
 * Resolve every active video layer through the browser decoder, then compose the
 * stable frame canvases. Missing/unlinked media remains an explicit compositor
 * result; decoder failures reject the render so the preview can report them.
 */
export async function renderBrowserTimelinePlanToCanvas(plan, {
  context,
  width,
  height,
  decoder,
  background = null,
  signal,
} = {}) {
  if (!decoder || typeof decoder.getFrame !== "function") {
    throw new TypeError("A browser frame decoder is required.");
  }
  if (!plan || !Array.isArray(plan.videoLayers)) {
    throw new TypeError("A timeline render plan is required.");
  }
  const frames = await Promise.all(plan.videoLayers.map(async layer => {
    const frame = await decoder.getFrame(layer, { signal });
    return [layer.clipId, frame];
  }));
  const byClipId = new Map(frames);
  return renderTimelinePlanToCanvas(plan, {
    context, width, height, background,
    resolveVideoFrame: layer => byClipId.get(layer.clipId) || null,
  });
}
