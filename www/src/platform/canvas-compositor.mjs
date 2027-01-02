/**
 * Draw a deterministic timeline render plan into a Canvas 2D context.
 *
 * Media decoding is deliberately injected: the caller resolves each video layer
 * to a drawable HTMLVideoElement, ImageBitmap, OffscreenCanvas, or HTMLCanvasElement.
 * This keeps project evaluation independent from browser/native media APIs.
 */
export function renderTimelinePlanToCanvas(plan, {
  context,
  width,
  height,
  resolveVideoFrame,
  background = null,
} = {}) {
  if (!plan || !Array.isArray(plan.videoLayers) || !Array.isArray(plan.textLayers)) {
    throw new TypeError("A timeline render plan is required.");
  }
  if (!context || typeof context.save !== "function" || typeof context.drawImage !== "function") {
    throw new TypeError("A Canvas 2D context is required.");
  }
  if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0) {
    throw new RangeError("Canvas dimensions must be positive finite numbers.");
  }
  if (typeof resolveVideoFrame !== "function") {
    throw new TypeError("A video frame resolver is required.");
  }

  context.save();
  try {
    context.setTransform?.(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, width, height);
    if (background) {
      context.fillStyle = background;
      context.fillRect(0, 0, width, height);
    }

    const renderedVideoClipIds = [];
    const missingVideoClipIds = [];
    for (const layer of plan.videoLayers) {
      const drawable = resolveVideoFrame(layer);
      if (!drawable) {
        missingVideoClipIds.push(layer.clipId);
        continue;
      }
      context.save();
      try {
        context.filter = cssFilterForEffects(layer.effects);
        context.globalAlpha = 1;
        // Keep the source proportions, centred inside the canvas.
        const sourceWidth = drawable.videoWidth || drawable.width || width;
        const sourceHeight = drawable.videoHeight || drawable.height || height;
        const scale = Math.min(width / sourceWidth, height / sourceHeight);
        const box = [(width - sourceWidth * scale) / 2, (height - sourceHeight * scale) / 2, sourceWidth * scale, sourceHeight * scale];
        // A clip with green screen draws itself.
        if (!globalThis.vanguardChroma?.draw(context, drawable, layer.clipId, ...box)) context.drawImage(drawable, ...box);
        renderedVideoClipIds.push(layer.clipId);
      } finally {
        context.restore();
      }
    }

    const renderedTextClipIds = [];
    for (const layer of plan.textLayers) {
      const content = String(layer.content ?? "");
      if (!content) continue;
      drawTextLayer(context, content, layer.style ?? {}, width, height);
      renderedTextClipIds.push(layer.clipId);
    }

    return {
      frame: plan.frame,
      renderedVideoClipIds,
      missingVideoClipIds,
      renderedTextClipIds,
    };
  } finally {
    context.restore();
  }
}

function cssFilterForEffects(effects) {
  const adjustment = Array.isArray(effects)
    ? effects.find(effect => effect?.type === "color-adjustment")
    : null;
  if (!adjustment) return "none";
  const brightness = finitePercent(adjustment.brightness, 100);
  const contrast = finitePercent(adjustment.contrast, 100);
  const saturation = finitePercent(adjustment.saturation, 100);
  const presets = {
    none: "",
    warm: " sepia(0.32) saturate(1.15)",
    mono: " grayscale(1)",
    vivid: " saturate(1.65) contrast(1.08)",
    fade: " saturate(0.72) brightness(1.08)",
    cool: " hue-rotate(12deg) saturate(0.88)",
  };
  return `brightness(${brightness}%) contrast(${contrast}%) saturate(${saturation}%)${presets[adjustment.filter] || ""}`;
}

function finitePercent(value, fallback) {
  return Number.isFinite(value) ? Math.max(0, Math.min(500, value)) : fallback;
}

function drawTextLayer(context, content, style, width, height) {
  const fontSize = Number.isFinite(style.fontSize)
    ? Math.max(1, Math.min(500, style.fontSize))
    : 34;
  const color = typeof style.color === "string" ? style.color : "#ffffff";
  const position = ["top", "center", "bottom"].includes(style.position) ? style.position : "center";
  const lines = content.split(/\r?\n/);
  const lineHeight = fontSize * 1.15;
  const blockHeight = lineHeight * lines.length;
  const margin = Math.max(24, width * 0.08);
  const maxWidth = Math.max(1, width - margin * 2);
  const x = width / 2;
  const y = position === "top"
    ? height * 0.13
    : position === "bottom"
      ? height * 0.87 - blockHeight
      : (height - blockHeight) / 2;

  context.save();
  try {
    context.font = `800 ${fontSize}px Inter, Arial, sans-serif`;
    context.textAlign = "center";
    context.textBaseline = "top";
    context.fillStyle = color;
    context.shadowColor = style.shadow === false ? "transparent" : "rgba(0,0,0,0.85)";
    context.shadowBlur = style.shadow === false ? 0 : Math.max(2, fontSize * 0.2);
    context.shadowOffsetX = 0;
    context.shadowOffsetY = style.shadow === false ? 0 : Math.max(1, fontSize * 0.06);
    lines.forEach((line, index) => {
      context.fillText(line, x, y + index * lineHeight, maxWidth);
    });
  } finally {
    context.restore();
  }
}
