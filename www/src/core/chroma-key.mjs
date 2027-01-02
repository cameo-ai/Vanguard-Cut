/** Makes the chosen colour transparent. Works on RGBA bytes, comparing hue/saturation so shadows on the cloth still match. */
const cb = (r, g, b) => -0.168736 * r - 0.331264 * g + 0.5 * b;
const cr = (r, g, b) => 0.5 * r - 0.418688 * g - 0.081312 * b;

/**
 * After a split, the second half has a new id: give it the settings of the piece it continues.
 * A clip that already has its own settings, even switched off, is left alone.
 */
export function inheritFromSplit(clips, settings) {
  const added = {};
  const ordered = [...clips].sort((a, b) => a.sourceInFrame - b.sourceInFrame);
  for (const clip of ordered) {
    if (settings[clip.id]) continue;
    const before = ordered.find(other => other.id !== clip.id && other.mediaId === clip.mediaId &&
      other.sourceInFrame + other.durationFrames === clip.sourceInFrame && (settings[other.id] || added[other.id]));
    if (before) added[clip.id] = { ...(settings[before.id] || added[before.id]) };
  }
  return added;
}

export function parseColor(hex) {
  const value = /^#?([0-9a-f]{6})$/i.exec(String(hex))?.[1];
  if (!value) return [0, 177, 64];
  return [0, 2, 4].map(at => parseInt(value.slice(at, at + 2), 16));
}

export function keyPixels(data, { color, tolerance = 40, softness = 30 } = {}) {
  const key = parseColor(color);
  const keyCb = cb(...key), keyCr = cr(...key);
  const main = key.indexOf(Math.max(...key)), first = (main + 1) % 3, second = (main + 2) % 3;
  const soft = Math.max(1, softness), spill = tolerance + soft + 30;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const distance = Math.hypot(cb(r, g, b) - keyCb, cr(r, g, b) - keyCr);
    if (distance >= spill) continue;
    const alpha = Math.min(1, Math.max(0, (distance - tolerance) / soft));
    data[i + 3] = Math.round(data[i + 3] * alpha);
    // Remove the coloured reflection left on the edges.
    if (alpha > 0) data[i + main] = Math.min(data[i + main], Math.max(data[i + first], data[i + second]));
  }
  return data;
}
