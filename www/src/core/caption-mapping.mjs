/** Moves captions timed against a source file onto the cut timeline. */
export function mapCaptionsToClips(segments, clips, fps) {
  return clips.flatMap(clip => {
    const from = clip.sourceInFrame / fps, to = from + clip.durationFrames / fps, offset = clip.timelineStartFrame / fps - from;
    return segments.filter(item => item.text && item.end > from && item.start < to)
      .map(item => ({ start: Math.max(item.start, from) + offset, end: Math.min(item.end, to) + offset, text: item.text }))
      .filter(item => item.end - item.start > 0.02);
  }).sort((a, b) => a.start - b.start);
}

/** Groups timed words into short subtitle phrases, keeping each word's own timing. */
export function groupWords(words, maxWords = 5, maxSeconds = 2.8) {
  const cues = [];
  for (const word of words) {
    const cue = cues.at(-1);
    if (cue && cue.words.length < maxWords && word.end - cue.start <= maxSeconds &&
        word.start - cue.end < 0.6 && !/[.!?]$/.test(cue.text)) {
      cue.words.push(word); cue.end = word.end; cue.text += " " + word.text;
    } else cues.push({ start: word.start, end: word.end, text: word.text, words: [word] });
  }
  return cues;
}
