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


/**
 * Split a retiming curve at an integer timeline offset without changing its
 * source-time mapping. Bézier segments are subdivided with de Casteljau.
 */
export function splitClipTimeRemap(clip, splitOffsetFrame) {
  if (!Number.isSafeInteger(splitOffsetFrame) || splitOffsetFrame <= 0 ||
      splitOffsetFrame >= clip?.durationFrames) {
    throw new RangeError("Retiming split offset must be inside the clip.");
  }
  if (!Array.isArray(clip.timeRemap) || clip.timeRemap.length < 2) {
    return { left: null, right: null, sourceFrame: (clip.sourceInFrame ?? 0) + splitOffsetFrame };
  }

  const points = clip.timeRemap.map(point => structuredCloneSafe(point));
  let index = points.findIndex(point => point.timelineFrame === splitOffsetFrame);
  if (index < 0) {
    index = points.findIndex((point, i) =>
      i < points.length - 1 && point.timelineFrame < splitOffsetFrame &&
      points[i + 1].timelineFrame > splitOffsetFrame);
    if (index < 0) throw new RangeError("Retiming curve does not cover the split offset.");
    const leftPoint = points[index], rightPoint = points[index + 1];
    const sourceFrame = evaluateClipSourceFrame(clip, splitOffsetFrame);
    let splitPoint = { timelineFrame: splitOffsetFrame, sourceFrame };
    if (leftPoint.interpolation === "bezier") {
      const span = rightPoint.timelineFrame - leftPoint.timelineFrame;
      const out = leftPoint.outTangent ?? {
        timelineFrame: leftPoint.timelineFrame + span / 3,
        sourceFrame: leftPoint.sourceFrame + (rightPoint.sourceFrame - leftPoint.sourceFrame) / 3,
      };
      const into = rightPoint.inTangent ?? {
        timelineFrame: rightPoint.timelineFrame - span / 3,
        sourceFrame: rightPoint.sourceFrame - (rightPoint.sourceFrame - leftPoint.sourceFrame) / 3,
      };
      const p0 = { x: leftPoint.timelineFrame, y: leftPoint.sourceFrame };
      const p1 = { x: out.timelineFrame, y: out.sourceFrame };
      const p2 = { x: into.timelineFrame, y: into.sourceFrame };
      const p3 = { x: rightPoint.timelineFrame, y: rightPoint.sourceFrame };
      let lo = 0, hi = 1;
      for (let n = 0; n < 48; n++) {
        const t = (lo + hi) / 2;
        if (cubic(p0.x, p1.x, p2.x, p3.x, t) < splitOffsetFrame) lo = t;
        else hi = t;
      }
      const t = (lo + hi) / 2;
      const a = lerpPoint(p0, p1, t), b = lerpPoint(p1, p2, t), c = lerpPoint(p2, p3, t);
      const d = lerpPoint(a, b, t), e = lerpPoint(b, c, t);
      const split = lerpPoint(d, e, t);
      leftPoint.outTangent = { timelineFrame: a.x, sourceFrame: a.y };
      rightPoint.inTangent = { timelineFrame: c.x, sourceFrame: c.y };
      splitPoint = {
        timelineFrame: splitOffsetFrame,
        sourceFrame: split.y,
        interpolation: "bezier",
        inTangent: { timelineFrame: d.x, sourceFrame: d.y },
        outTangent: { timelineFrame: e.x, sourceFrame: e.y },
      };
    } else {
      splitPoint.interpolation = "linear";
    }
    points.splice(index + 1, 0, splitPoint);
    index++;
  }

  const left = points.slice(0, index + 1);
  const right = points.slice(index).map(point => ({
    ...point,
    timelineFrame: point.timelineFrame - splitOffsetFrame,
    ...(point.inTangent ? { inTangent: { ...point.inTangent, timelineFrame: point.inTangent.timelineFrame - splitOffsetFrame } } : {}),
    ...(point.outTangent ? { outTangent: { ...point.outTangent, timelineFrame: point.outTangent.timelineFrame - splitOffsetFrame } } : {}),
  }));
  delete left[left.length - 1].outTangent;
  delete right[0].inTangent;
  return { left, right, sourceFrame: points[index].sourceFrame };
}


/**
 * Insert a control point into a clip curve while preserving its exact mapping.
 * Bézier handles are subdivided with de Casteljau and restored to clip coordinates.
 */
export function insertClipTimeRemapPoint(clip, timelineFrame) {
  const split = splitClipTimeRemap(clip, timelineFrame);
  const leftEnd = split.left[split.left.length - 1];
  const rightStart = split.right[0];
  const join = {
    ...leftEnd,
    timelineFrame: leftEnd.timelineFrame,
    sourceFrame: leftEnd.sourceFrame,
    ...(leftEnd.inTangent ? { inTangent: leftEnd.inTangent } : {}),
    ...(rightStart.outTangent ? {
      outTangent: {
        ...rightStart.outTangent,
        timelineFrame: rightStart.outTangent.timelineFrame + timelineFrame,
      },
    } : {}),
  };
  const restoredRight = split.right.slice(1).map(point => ({
    ...point,
    timelineFrame: point.timelineFrame + timelineFrame,
    ...(point.inTangent ? { inTangent: { ...point.inTangent, timelineFrame: point.inTangent.timelineFrame + timelineFrame } } : {}),
    ...(point.outTangent ? { outTangent: { ...point.outTangent, timelineFrame: point.outTangent.timelineFrame + timelineFrame } } : {}),
  }));
  return [...split.left.slice(0, -1), join, ...restoredRight];
}


/**
 * Extend the end of a retiming curve using the terminal playback slope.
 * Existing samples remain unchanged; the added region continues at constant speed.
 */
export function extendClipTimeRemapEnd(clip, extensionFrames) {
  if (!Number.isSafeInteger(extensionFrames) || extensionFrames < 1) {
    throw new RangeError("Retiming end extension must be a positive integer number of frames.");
  }
  const errors = validateClipTimeRemap(clip);
  if (errors.length) throw new RangeError(errors.join(" "));
  const points = clip.timeRemap.map(point => structuredCloneSafe(point));
  const last = points[points.length - 1];
  const previous = points[points.length - 2];
  const span = last.timelineFrame - previous.timelineFrame;
  let slope = (last.sourceFrame - previous.sourceFrame) / span;
  if (previous.interpolation === "bezier") {
    const handle = last.inTangent ?? {
      timelineFrame: last.timelineFrame - span / 3,
      sourceFrame: last.sourceFrame - (last.sourceFrame - previous.sourceFrame) / 3,
    };
    const dx = last.timelineFrame - handle.timelineFrame;
    if (dx > 0) slope = (last.sourceFrame - handle.sourceFrame) / dx;
  }
  if (!Number.isFinite(slope) || slope < 0) throw new RangeError("Retiming end slope is invalid.");
  const endpoint = {
    timelineFrame: last.timelineFrame + extensionFrames,
    sourceFrame: last.sourceFrame + slope * extensionFrames,
  };
  last.interpolation = "linear";
  points.push(endpoint);
  return points;
}

/**
 * Extend the start of a retiming curve backwards using its initial playback slope.
 * Existing samples are shifted intact and retain their original interpolation.
 */
export function extendClipTimeRemapStart(clip, extensionFrames) {
  if (!Number.isSafeInteger(extensionFrames) || extensionFrames < 1) {
    throw new RangeError("Retiming start extension must be a positive integer number of frames.");
  }
  const errors = validateClipTimeRemap(clip);
  if (errors.length) throw new RangeError(errors.join(" "));
  const points = clip.timeRemap.map(point => structuredCloneSafe(point));
  const first = points[0], next = points[1];
  const span = next.timelineFrame - first.timelineFrame;
  let slope = (next.sourceFrame - first.sourceFrame) / span;
  if (first.interpolation === "bezier") {
    const handle = first.outTangent ?? {
      timelineFrame: first.timelineFrame + span / 3,
      sourceFrame: first.sourceFrame + (next.sourceFrame - first.sourceFrame) / 3,
    };
    const dx = handle.timelineFrame - first.timelineFrame;
    if (dx > 0) slope = (handle.sourceFrame - first.sourceFrame) / dx;
  }
  if (!Number.isFinite(slope) || slope < 0) throw new RangeError("Retiming start slope is invalid.");
  const sourceFrame = first.sourceFrame - slope * extensionFrames;
  if (sourceFrame < 0) throw new RangeError("Roll edit exceeds the available source frames.");
  for (const point of points) {
    point.timelineFrame += extensionFrames;
    for (const key of ["inTangent", "outTangent"]) {
      if (point[key]) point[key].timelineFrame += extensionFrames;
    }
  }
  return [{ timelineFrame: 0, sourceFrame, interpolation: "linear" }, ...points];
}

function lerpPoint(a, b, t) {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}
function structuredCloneSafe(value) {
  return typeof structuredClone === "function" ? structuredClone(value) : JSON.parse(JSON.stringify(value));
}

/**
 * Return the instantaneous source-frames per timeline-frame rate.
 * Bézier segments use a bounded symmetric difference of the exact curve evaluator.
 */
export function evaluateClipPlaybackRate(clip, timelineOffsetFrame) {
  if (!clip || !Number.isFinite(timelineOffsetFrame) || timelineOffsetFrame < 0 ||
      timelineOffsetFrame > clip.durationFrames) {
    throw new RangeError("Clip time-remap offset is outside its timeline duration.");
  }
  const points = clip.timeRemap;
  if (!Array.isArray(points) || points.length < 2) return 1;
  let index = points.findIndex((point, i) =>
    i < points.length - 1 && timelineOffsetFrame <= points[i + 1].timelineFrame);
  if (index < 0) index = points.length - 2;
  const left = points[index], right = points[index + 1];
  if (left.interpolation !== "bezier") {
    return Math.max(0, (right.sourceFrame - left.sourceFrame) /
      (right.timelineFrame - left.timelineFrame));
  }
  const epsilon = 1e-3;
  const low = Math.max(left.timelineFrame, timelineOffsetFrame - epsilon);
  const high = Math.min(right.timelineFrame, timelineOffsetFrame + epsilon);
  if (high <= low) return 0;
  const rate = (evaluateClipSourceFrame(clip, high) - evaluateClipSourceFrame(clip, low)) / (high - low);
  return Number.isFinite(rate) ? Math.max(0, rate) : 0;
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
  if (!errors.length && points[0].sourceFrame < sourceInFrame) {
    errors.push("timeRemap must begin at or after the clip source-in boundary.");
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
