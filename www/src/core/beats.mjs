/**
 * Finds the rhythm hits of a piece of music: moments where the loudness jumps above what came just before.
 * Takes mono samples and returns times in seconds.
 */
export function detectBeats(samples, sampleRate, { minGap = 0.28 } = {}) {
  const hop = Math.max(1, Math.round(sampleRate * 0.01));
  const energy = [];
  for (let at = 0; at + hop <= samples.length; at += hop) {
    let sum = 0;
    for (let i = at; i < at + hop; i++) sum += samples[i] * samples[i];
    energy.push(Math.sqrt(sum / hop));
  }
  const rise = energy.map((value, i) => Math.max(0, value - (i ? energy[i - 1] : 0)));
  const strongest = rise.reduce((max, value) => Math.max(max, value), 0);
  if (strongest < 0.005) return [];
  const around = 100; // one second on each side
  const beats = [];
  for (let i = 0; i < rise.length; i++) {
    if (rise[i] < strongest * 0.12) continue;
    const from = Math.max(0, i - around), to = Math.min(rise.length, i + around + 1);
    let sum = 0;
    for (let n = from; n < to; n++) sum += rise[n];
    if (rise[i] < (sum / (to - from)) * 2.5) continue;
    const time = i * hop / sampleRate;
    const last = beats.at(-1);
    if (!last || time - last.time >= minGap) beats.push({ time, strength: rise[i] });
    else if (rise[i] > last.strength) beats[beats.length - 1] = { time, strength: rise[i] };
  }
  return beats.map(beat => beat.time);
}

/** Places each file's beats on the timeline frames of the audio clips that use it. */
export function beatFrames(clips, beats, fps, every = 1) {
  const frames = clips.flatMap(clip => (beats[clip.mediaId] || []).filter((_, i) => i % every === 0)
    .map(time => Math.round(time * fps) - clip.sourceInFrame)
    .filter(offset => offset >= 0 && offset < clip.durationFrames)
    .map(offset => clip.timelineStartFrame + offset));
  return [...new Set(frames)].sort((a, b) => a - b);
}
