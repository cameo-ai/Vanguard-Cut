/** Moves captions timed against a source file onto the cut timeline. */
export function mapCaptionsToClips(segments, clips, fps) {
  return clips.flatMap(clip => {
    const from = clip.sourceInFrame / fps, to = from + clip.durationFrames / fps, offset = clip.timelineStartFrame / fps - from;
    return segments.filter(item => item.text && item.end > from && item.start < to)
      .map(item => ({ start: Math.max(item.start, from) + offset, end: Math.min(item.end, to) + offset, text: item.text }))
      .filter(item => item.end - item.start > 0.2);
  }).sort((a, b) => a.start - b.start);
}
