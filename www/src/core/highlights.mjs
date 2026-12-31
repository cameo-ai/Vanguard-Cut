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

/** Speech ranges with silences longer than `gap` seconds removed. */
export function removePauses(words, gap = 0.6) {
  const ranges = [];
  for (const word of words) {
    const last = ranges.at(-1);
    if (last && word.start - last.end <= gap) last.end = Math.max(last.end, word.end);
    else ranges.push({ start: Math.max(0, word.start - 0.08), end: word.end });
  }
  return ranges;
}

const fillers = new Set(["eh", "em", "um", "uh", "mm", "mmm", "ah", "este", "tipo", "né", "então"]);
const bare = text => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
/** Speech ranges without hesitation sounds and immediately repeated words. */
export function removeFillers(words) {
  const kept = words.filter((word, i) => !fillers.has(bare(word.text)) && bare(word.text) !== bare(words[i + 1]?.text || ""));
  return removePauses(kept, 0.05);
}
