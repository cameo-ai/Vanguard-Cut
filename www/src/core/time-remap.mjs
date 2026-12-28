/**
 * Deterministic clip time-remapping curves.
 * Timeline coordinates are integer frames; source coordinates may be fractional
 * so fractional playback rates remain smooth until the decoder quantizes time.
 */
export function evaluateClipSourceFrame(clip, timelineOffsetFrame) {
  if (!clip || !Number.isFinite(timelineOffsetFrame) || timelineOffsetFrame < 0 ||
      timelineOffsetFrame > clip.durationFrames) {
    throw new RangeError("Clip time-remap offset is outside its timeline duration.");
  }
  const points = clip.timeRemap;
  if (!Array.isArray(points) || points.length === 0) {
    return (clip.sourceInFrame ?? 0) + timelineOffsetFrame;
  }
  if (timelineOffsetFrame <= points[0].timelineFrame) return points[0].sourceFrame;
  const last = points[points.length - 1];
  if (timelineOffsetFrame >= last.timelineFrame) return last.sourceFrame;
  let low = 0, high = points.length - 1;
  while (low + 1 < high) {
    const middle = (low + high) >> 1;
    if (points[middle].timelineFrame <= timelineOffsetFrame) low = middle;
    else high = middle;
  }
  const left = points[low], right = points[high];
  if (left.interpolation !== "bezier") {
    const amount = (timelineOffsetFrame - left.timelineFrame) / (right.timelineFrame - left.timelineFrame);
    return left.sourceFrame + (right.sourceFrame - left.sourceFrame) * amount;
  }
  const span = right.timelineFrame - left.timelineFrame;
  const out = left.outTangent ?? {
    timelineFrame: left.timelineFrame + span / 3,
    sourceFrame: left.sourceFrame + (right.sourceFrame - left.sourceFrame) / 3,
  };
  const into = right.inTangent ?? {
    timelineFrame: right.timelineFrame - span / 3,
    sourceFrame: right.sourceFrame - (right.sourceFrame - left.sourceFrame) / 3,
  };
  let lo = 0, hi = 1;
  for (let index = 0; index < 32; index++) {
    const t = (lo + hi) / 2;
    if (cubic(left.timelineFrame, out.timelineFrame, into.timelineFrame, right.timelineFrame, t) < timelineOffsetFrame) lo = t;
    else hi = t;
  }
  return cubic(left.sourceFrame, out.sourceFrame, into.sourceFrame, right.sourceFrame, (lo + hi) / 2);
}

export function validateClipTimeRemap(clip) {
  if (clip.timeRemap == null) return [];
  const errors = [];
  const points = clip.timeRemap;
  if (!Array.isArray(points) || points.length < 2) return ["timeRemap must contain at least two points."];
  if (!Number.isSafeInteger(clip.durationFrames) || clip.durationFrames < 1) return ["timeRemap requires a positive clip duration."];
  const sourceInFrame = clip.sourceInFrame ?? 0;
  if (!Number.isSafeInteger(sourceInFrame) || sourceInFrame < 0) {
    return ["timeRemap requires a non-negative integer source-in frame."];
  }
  if (clip.sourceOutFrame != null &&
      (!Number.isSafeInteger(clip.sourceOutFrame) || clip.sourceOutFrame <= sourceInFrame)) {
    return ["timeRemap requires a source-out frame greater than source-in."];
  }
  let previousTimeline = -1, previousSource = -1;
  for (const point of points) {
    if (!point || !Number.isSafeInteger(point.timelineFrame) || point.timelineFrame < 0 ||
        point.timelineFrame > clip.durationFrames || point.timelineFrame <= previousTimeline ||
        !Number.isFinite(point.sourceFrame) || point.sourceFrame < 0 || point.sourceFrame < previousSource) {
      errors.push("timeRemap points must have increasing timeline and source frames within the clip.");
      break;
    }
    if (point.interpolation != null && point.interpolation !== "linear" && point.interpolation !== "bezier") {
      errors.push("timeRemap interpolation must be linear or bezier.");
      break;
    }
    for (const key of ["inTangent", "outTangent"]) {
      const tangent = point[key];
      if (tangent != null && (!tangent || !Number.isFinite(tangent.timelineFrame) ||
          !Number.isFinite(tangent.sourceFrame) || tangent.timelineFrame < 0 ||
          tangent.timelineFrame > clip.durationFrames || tangent.sourceFrame < 0)) {
        errors.push("timeRemap Bézier tangents must contain valid non-negative frame coordinates.");
        break;
      }
    }
    previousTimeline = point.timelineFrame;
    previousSource = point.sourceFrame;
  }
  if (!errors.length && (points[0].timelineFrame !== 0 || points[points.length - 1].timelineFrame !== clip.durationFrames)) {
    errors.push("timeRemap must start at frame 0 and end at the clip duration.");
  }
  for (let index = 0; !errors.length && index < points.length - 1; index++) {
    const left = points[index], right = points[index + 1];
    if (left.interpolation !== "bezier") continue;
    const span = right.timelineFrame - left.timelineFrame;
    const out = left.outTangent ?? { timelineFrame: left.timelineFrame + span / 3, sourceFrame: left.sourceFrame + (right.sourceFrame - left.sourceFrame) / 3 };
    const into = right.inTangent ?? { timelineFrame: right.timelineFrame - span / 3, sourceFrame: right.sourceFrame - (right.sourceFrame - left.sourceFrame) / 3 };
    if (out.timelineFrame < left.timelineFrame || into.timelineFrame > right.timelineFrame ||
        out.timelineFrame > into.timelineFrame || out.sourceFrame < left.sourceFrame ||
        into.sourceFrame > right.sourceFrame || out.sourceFrame > into.sourceFrame) {
      errors.push("timeRemap Bézier tangents must remain ordered within their segment.");
    }
  }
  if (!errors.length && points[0].sourceFrame !== sourceInFrame) {
    errors.push("timeRemap must begin at the clip source-in frame.");
  }
  if (!errors.length && clip.sourceOutFrame != null && points[points.length - 1].sourceFrame > clip.sourceOutFrame) {
    errors.push("timeRemap exceeds the clip source-out frame.");
  }
  return errors;
}

function cubic(a, b, c, d, t) {
  const inverse = 1 - t;
  return inverse ** 3 * a + 3 * inverse ** 2 * t * b + 3 * inverse * t ** 2 * c + t ** 3 * d;
}
