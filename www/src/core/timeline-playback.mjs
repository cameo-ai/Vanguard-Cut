import { evaluateClipPlaybackRate, evaluateClipSourceFrame } from "./time-remap.mjs";
import { createFrameRate, framesToSeconds, secondsToFrames } from "./timebase.mjs";

/**
 * Evaluate a sequence at one exact timeline frame.
 *
 * The result is a deterministic render plan, not a renderer: platform adapters
 * consume the ordered video/text/audio layers and resolve media IDs to sources.
 * Track order is preserved (later video tracks are composited above earlier ones).
 */
export function createTimelineRenderPlan(project, frame, sequenceId = project?.sequences?.[0]?.id) {
  assertProject(project);
  assertFrame(frame);
  const sequence = project.sequences.find(item => item.id === sequenceId);
  if (!sequence) throw new RangeError("Sequence does not exist.");

  const rate = createFrameRate(
    project.settings?.frameRate?.numerator,
    project.settings?.frameRate?.denominator,
  );
  const videoLayers = [];
  const textLayers = [];
  const audioLayers = [];
  const audioTracks = sequence.tracks.filter(track => track.type === "audio");
  const hasSoloAudioTrack = audioTracks.some(track => track.solo === true && track.muted !== true && track.enabled !== false);

  sequence.tracks.forEach((track, trackIndex) => {
    if (track.enabled === false) return;
    for (const clip of track.clips) {
      const start = clip.timelineStartFrame;
      const end = start + clip.durationFrames;
      if (frame < start || frame >= end) continue;

      const offsetFrames = frame - start;
      const sourceFrame = evaluateClipSourceFrame(clip, offsetFrames);
      const base = {
        clipId: clip.id,
        trackId: track.id,
        trackIndex,
        timelineFrame: frame,
        offsetFrames,
        sourceFrame,
        playbackRate: evaluateClipPlaybackRate(clip, offsetFrames),
        sourceTimeSeconds: sourceFrame * rate.denominator / rate.numerator,
        mediaId: clip.mediaId ?? null,
      };

      if (track.type === "video") {
        videoLayers.push({ ...base, effects: clone(clip.effects ?? []) });
      } else if (track.type === "text") {
        textLayers.push({
          ...base,
          content: String(clip.content ?? ""),
          style: clone(clip.style ?? {}),
        });
      } else if (track.type === "audio" && track.muted !== true && clip.muted !== true && (!hasSoloAudioTrack || track.solo === true)) {
        audioLayers.push({
          ...base,
          gain: audioEnvelopeGain(clip, offsetFrames, rate) * evaluateAutomation(clip.automationGain, offsetFrames, 1),
          clipPan: evaluateAutomation(clip.automationPan, offsetFrames, Number.isFinite(clip.pan) ? clip.pan : 0),
          trackGain: Number.isFinite(track.gain) ? Math.max(0, Math.min(4, track.gain)) : 1,
          pan: Number.isFinite(track.pan) ? Math.max(-1, Math.min(1, track.pan)) : 0,
          remainingDurationSeconds: framesToSeconds(clip.durationFrames - offsetFrames, rate),
          clipDurationSeconds: framesToSeconds(clip.durationFrames, rate),
          source: clip.source ?? null,
        });
      }
    }
  });

  return {
    sequenceId: sequence.id,
    frame,
    frameRate: rate,
    timeSeconds: framesToSeconds(frame, rate),
    videoLayers,
    textLayers,
    audioLayers,
  };
}

/**
 * Build a deterministic schedule of every audible timeline clip.
 *
 * Unlike createTimelineRenderPlan(), this includes clips that have not started
 * yet or are not active at the current playhead. Platform audio engines can use
 * it to open and schedule source decoders before their timeline start.
 */
export function createTimelineAudioSchedule(project, sequenceId = project?.sequences?.[0]?.id) {
  assertProject(project);
  const sequence = project.sequences.find(item => item.id === sequenceId);
  if (!sequence) throw new RangeError("Sequence does not exist.");

  const rate = createFrameRate(
    project.settings?.frameRate?.numerator,
    project.settings?.frameRate?.denominator,
  );
  const audioTracks = sequence.tracks.filter(track => track.type === "audio");
  const hasSoloAudioTrack = audioTracks.some(track =>
    track.solo === true && track.muted !== true && track.enabled !== false
  );
  const audioLayers = [];

  sequence.tracks.forEach((track, trackIndex) => {
    if (track.type !== "audio" || track.enabled === false || track.muted === true) return;
    if (hasSoloAudioTrack && track.solo !== true) return;
    for (const clip of track.clips) {
      if (clip.muted === true) continue;
      const sourceFrame = evaluateClipSourceFrame(clip, 0);
      audioLayers.push({
        clipId: clip.id,
        trackId: track.id,
        trackIndex,
        mediaId: clip.mediaId ?? null,
        timelineStartFrame: clip.timelineStartFrame,
        timelineEndFrame: clip.timelineStartFrame + clip.durationFrames,
        durationFrames: clip.durationFrames,
        sourceFrame,
        sourceTimeSeconds: sourceFrame * rate.denominator / rate.numerator,
        sourceStartTimeUs: Math.round(sourceFrame * rate.denominator * 1_000_000 / rate.numerator),
        timelineStartTimeUs: Math.round(clip.timelineStartFrame * rate.denominator * 1_000_000 / rate.numerator),
        playbackRate: evaluateClipPlaybackRate(clip, 0),
        gain: audioEnvelopeGain(clip, 0, rate) * evaluateAutomation(clip.automationGain, 0, 1),
        clipPan: evaluateAutomation(clip.automationPan, 0, Number.isFinite(clip.pan) ? clip.pan : 0),
        trackGain: Number.isFinite(track.gain) ? Math.max(0, Math.min(4, track.gain)) : 1,
        trackPan: Number.isFinite(track.pan) ? Math.max(-1, Math.min(1, track.pan)) : 0,
        source: clip.source ?? null,
      });
    }
  });

  return { sequenceId: sequence.id, frameRate: rate, audioLayers };
}

/** Convert a media-clock time to the nearest timeline frame using the project's rational rate. */
export function timelineFrameAtTime(seconds, project, rounding = "nearest") {
  assertProject(project);
  return secondsToFrames(seconds, project.settings.frameRate, rounding);
}

/**
 * Resolve the playhead for editing commands. The timeline engine's integer
 * frame is authoritative; the legacy video element is only a fallback.
 */
export function resolvePlayheadFrame(timelineFrame, fallbackSeconds, project) {
  assertProject(project);
  if (Number.isSafeInteger(timelineFrame) && timelineFrame >= 0) return timelineFrame;
  const seconds = Number.isFinite(fallbackSeconds) ? Math.max(0, fallbackSeconds) : 0;
  return secondsToFrames(seconds, project.settings.frameRate, "nearest");
}

/** Return the half-open timeline bounds [startFrame, endFrame) of a sequence. */
export function getSequenceFrameBounds(project, sequenceId = project?.sequences?.[0]?.id) {
  assertProject(project);
  const sequence = project.sequences.find(item => item.id === sequenceId);
  if (!sequence) throw new RangeError("Sequence does not exist.");
  let endFrame = 0;
  for (const track of sequence.tracks) {
    for (const clip of track.clips) {
      endFrame = Math.max(endFrame, clip.timelineStartFrame + clip.durationFrames);
    }
  }
  return { startFrame: 0, endFrame };
}

export function evaluateAutomation(points, frame, fallback = 1) {
  if (!Array.isArray(points) || points.length === 0) return fallback;
  if (frame < points[0].frame) return fallback;
  if (frame >= points[points.length - 1].frame) return points[points.length - 1].value;
  let low = 0, high = points.length - 1;
  while (low + 1 < high) { const middle = (low + high) >> 1; if (points[middle].frame <= frame) low = middle; else high = middle; }
  const left = points[low], right = points[high];
  if (left.interpolation !== "bezier") {
    const amount = (frame - left.frame) / (right.frame - left.frame);
    return left.value + (right.value - left.value) * amount;
  }
  const span = right.frame - left.frame;
  const out = left.outTangent ?? { frame: left.frame + span / 3, value: left.value + (right.value - left.value) / 3 };
  const into = right.inTangent ?? { frame: right.frame - span / 3, value: right.value - (right.value - left.value) / 3 };
  const x = t => cubic(left.frame, out.frame, into.frame, right.frame, t);
  const y = t => cubic(left.value, out.value, into.value, right.value, t);
  const target = frame;
  let lo = 0, hi = 1;
  for (let i = 0; i < 24; i++) {
    const t = (lo + hi) / 2;
    if (x(t) < target) lo = t; else hi = t;
  }
  return y((lo + hi) / 2);
}
function cubic(a, b, c, d, t) {
  const inverse = 1 - t;
  return inverse * inverse * inverse * a + 3 * inverse * inverse * t * b + 3 * inverse * t * t * c + t * t * t * d;
}
function audioEnvelopeGain(clip, offsetFrames, rate) {
  const base = Number.isFinite(clip.gain) ? Math.max(0, Math.min(4, clip.gain)) : 1;
  const elapsed = framesToSeconds(offsetFrames, rate), duration = framesToSeconds(clip.durationFrames, rate);
  const fadeIn = Math.max(0, Number(clip.fadeInSeconds) || 0), fadeOut = Math.max(0, Number(clip.fadeOutSeconds) || 0);
  const inGain = fadeIn > 0 ? Math.min(1, elapsed / fadeIn) : 1;
  const outGain = fadeOut > 0 ? Math.min(1, Math.max(0, duration - elapsed) / fadeOut) : 1;
  return base * Math.min(inGain, outGain);
}
function assertProject(project) {
  if (!project || !project.settings?.frameRate || !Array.isArray(project.sequences)) {
    throw new TypeError("A project with a frame rate and sequences is required.");
  }
}
function assertFrame(frame) {
  if (!Number.isSafeInteger(frame) || frame < 0) {
    throw new RangeError("Timeline frame must be a non-negative safe integer.");
  }
}
function clone(value) {
  if (typeof structuredClone === "function") return structuredClone(value);
  return JSON.parse(JSON.stringify(value));
}
