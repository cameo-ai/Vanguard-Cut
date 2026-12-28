/**
 * Pixel-aware magnetic snapping for frame-based timeline edits.
 * Candidate positions are always integer timeline frames.
 */

const PRIORITY = Object.freeze({ playhead: 0, marker: 1, "clip-start": 2, "clip-end": 3 });

export function collectSnapCandidates({
  playheadFrame = null,
  clips = [],
  markers = [],
  excludeClipId = null,
} = {}) {
  const candidates = [];
  if (Number.isSafeInteger(playheadFrame) && playheadFrame >= 0) {
    candidates.push({ frame: playheadFrame, kind: "playhead", id: "playhead" });
  }

  for (const marker of markers) {
    const frame = marker?.frame;
    if (Number.isSafeInteger(frame) && frame >= 0) {
      candidates.push({
        frame,
        kind: "marker",
        id: typeof marker.id === "string" ? marker.id : `marker-${frame}`,
        label: typeof marker.name === "string" ? marker.name : "Marcador",
      });
    }
  }

  for (const item of clips) {
    const clip = item?.clip || item;
    if (!clip || clip.id === excludeClipId) continue;
    const start = clip.timelineStartFrame;
    const duration = clip.durationFrames;
    if (!Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(duration) || duration <= 0) continue;
    candidates.push({ frame: start, kind: "clip-start", id: clip.id });
    candidates.push({ frame: start + duration, kind: "clip-end", id: clip.id });
  }

  return candidates;
}

export function findSnapCandidate({
  desiredFrame,
  pixelsPerFrame,
  thresholdPx = 8,
  candidates = [],
} = {}) {
  if (!Number.isSafeInteger(desiredFrame) || desiredFrame < 0) {
    throw new RangeError("Desired timeline frame must be a non-negative integer.");
  }
  if (!Number.isFinite(pixelsPerFrame) || pixelsPerFrame <= 0) {
    throw new RangeError("Pixels per frame must be a positive finite number.");
  }
  if (!Number.isFinite(thresholdPx) || thresholdPx < 0) {
    throw new RangeError("Snap threshold must be a non-negative finite number.");
  }
  if (!Array.isArray(candidates)) throw new TypeError("Snap candidates must be an array.");

  const eligible = candidates
    .filter(candidate => candidate && Number.isSafeInteger(candidate.frame) && candidate.frame >= 0)
    .map(candidate => ({
      ...candidate,
      distancePx: Math.abs(candidate.frame - desiredFrame) * pixelsPerFrame,
      priority: PRIORITY[candidate.kind] ?? 99,
    }))
    .filter(candidate => candidate.distancePx <= thresholdPx)
    .sort((a, b) =>
      a.distancePx - b.distancePx ||
      a.priority - b.priority ||
      a.frame - b.frame ||
      String(a.id ?? "").localeCompare(String(b.id ?? ""))
    );

  if (!eligible.length) return { frame: desiredFrame, snapped: false, target: null };
  const { priority, ...target } = eligible[0];
  return { frame: target.frame, snapped: true, target };
}

export function snapTimelineFrame({
  desiredFrame,
  pixelsPerFrame,
  thresholdPx = 8,
  playheadFrame = null,
  clips = [],
  markers = [],
  excludeClipId = null,
} = {}) {
  const candidates = collectSnapCandidates({ playheadFrame, clips, markers, excludeClipId });
  return findSnapCandidate({ desiredFrame, pixelsPerFrame, thresholdPx, candidates });
}
