// Making or closing room in the timeline: everything that starts at "from" or later moves by "delta" seconds.
export function rippleItems(items, from, delta, except = null) {
  let moved = 0;
  for (const item of items) {
    if (item === except || item.start < from - 0.02) continue;
    const by = Math.max(-item.start, delta);
    item.start += by;
    item.end += by;
    moved += 1;
  }
  return moved;
}

/** Same for the clips of one audio track, in frames. Returns moves in an order that never overlaps on the way. */
export function rippleClips(clips, from, delta, canMove = () => true) {
  const sorted = [...clips].sort((a, b) => a.timelineStartFrame - b.timelineStartFrame);
  const moves = [];
  let end = 0;
  for (const clip of sorted) {
    let start = clip.timelineStartFrame;
    if (start >= from && canMove(clip)) {
      // Moving back never goes over the clip that stays before.
      start = delta < 0 ? Math.max(end, start + delta) : start + delta;
      if (start !== clip.timelineStartFrame) moves.push({ clipId: clip.id, timelineStartFrame: start });
    }
    end = start + clip.durationFrames;
  }
  return delta > 0 ? moves.reverse() : moves;
}
