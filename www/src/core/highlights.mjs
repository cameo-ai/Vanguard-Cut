/** Chooses the most useful spoken phrases to reach a target length. A simple local heuristic. */
const hints = {
  interview: ["porque", "creo", "pienso", "experiencia", "acho", "porque"],
  demo: ["mira", "producto", "funciona", "precio", "olha", "veja"],
  tutorial: ["primero", "paso", "ahora", "después", "primeiro", "agora"],
  podcast: ["historia", "verdad", "nunca", "increíble", "verdade"],
};
export function pickHighlights(cues, { seconds, type = "any", describe = "", order = "time" } = {}) {
  const total = cues.reduce((sum, cue) => sum + cue.end - cue.start, 0);
  const limit = seconds || Math.min(60, Math.max(10, total * 0.4));
  const keys = [...(hints[type] || []), ...describe.toLowerCase().split(/\s+/).filter(word => word.length > 3)];
  const scored = cues.map(cue => {
    const text = cue.text.toLowerCase();
    const speed = text.split(/\s+/).length / Math.max(0.5, cue.end - cue.start);
    return { ...cue, score: speed + 3 * keys.filter(key => text.includes(key)).length + (/[!?¡¿]/.test(text) ? 2 : 0) };
  }).sort((a, b) => b.score - a.score);
  const chosen = [];
  let length = 0;
  for (const cue of scored) {
    if (length + cue.end - cue.start > limit) continue;
    chosen.push(cue);
    length += cue.end - cue.start;
  }
  return order === "score" ? chosen : chosen.sort((a, b) => a.start - b.start);
}
