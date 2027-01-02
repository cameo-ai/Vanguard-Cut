/**
 * Keeps subtitles that are on screen at the same time from covering each other.
 * Earlier boxes keep their place; a later one moves towards the middle of the picture.
 * Takes {top, height} boxes in pixels and returns the new tops in the same order.
 */
export function stackBoxes(boxes, frameHeight) {
  const placed = [];
  return boxes.map(({ top, height }) => {
    const up = top + height / 2 > frameHeight / 2;
    let hit;
    while ((hit = placed.find(other => top < other.top + other.height - 0.5 && other.top < top + height - 0.5))) {
      top = up ? hit.top - height : hit.top + hit.height;
    }
    placed.push({ top, height });
    return top;
  });
}
