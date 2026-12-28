/**
 * Paint clip automation over its waveform canvas.
 * Gain uses the upper half; stereo pan uses the lower half.
 */
export function drawAudioAutomationOverlay(canvas, clip) {
  const ctx = canvas?.getContext?.("2d");
  if (!ctx || !clip) return false;
  const width = canvas.width, height = canvas.height;
  if (!(width > 0 && height > 0)) return false;
  const gain = Array.isArray(clip.automationGain) ? clip.automationGain : [];
  const pan = Array.isArray(clip.automationPan) ? clip.automationPan : [];
  const draw = (points, min, max, top, bottom, color) => {
    if (!points.length) return;
    const x = frame => Math.max(0, Math.min(width, frame / Math.max(1, clip.durationFrames) * width));
    const y = value => bottom - (Math.max(min, Math.min(max, value)) - min) / (max - min) * (bottom - top);
    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    points.forEach((point, index) => {
      const px = x(point.frame), py = y(point.value);
      if (index === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    });
    ctx.stroke();
    for (const point of points) {
      ctx.beginPath();
      ctx.arc(x(point.frame), y(point.value), 2.4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  };
  draw(gain, 0, 4, 1, height * 0.47, "#ffe08a");
  draw(pan, -1, 1, height * 0.56, height - 1, "#8ed8ff");
  return gain.length > 0 || pan.length > 0;
}
