/**
 * Platform-neutral editing state and reversible timeline commands.
 * All timeline positions and durations are integer frames.
 */

export function createEditorState(project, { activeSequenceId = project?.sequences?.[0]?.id ?? null } = {}) {
  if (!project || typeof project !== "object" || !Array.isArray(project.sequences)) {
    throw new TypeError("A valid project with sequences is required.");
  }
  if (activeSequenceId != null && !project.sequences.some(sequence => sequence.id === activeSequenceId)) {
    throw new RangeError("Active sequence does not exist.");
  }
  return {
    project: clone(project),
    activeSequenceId,
    selection: null,
    revision: 0,
  };
}

/**
 * Apply one command or an atomic batch. Returns a new state and the exact inverse.
 * Commands are plain data and can be logged or persisted independently of the UI.
 */
export function applyEditorCommand(state, command) {
  assertEditorState(state);
  if (!command || typeof command !== "object") throw new TypeError("Command must be an object.");

  if (command.type === "batch") {
    if (!Array.isArray(command.commands) || command.commands.length === 0) {
      throw new TypeError("Batch command must contain at least one command.");
    }
    let next = state;
    const inverses = [];
    for (const child of command.commands) {
      const result = applyEditorCommand(next, child);
      next = result.state;
      inverses.unshift(result.inverse);
    }
    return {
      state: { ...next, revision: state.revision + 1 },
      inverse: { type: "batch", commands: inverses },
    };
  }

  const project = clone(state.project);
  const sequence = findSequence(project, command.sequenceId ?? state.activeSequenceId);
  const track = command.trackId && command.type !== "add-track" && command.type !== "restore-track" ? findTrack(sequence, command.trackId) : null;
  let inverse;

  switch (command.type) {
    case "add-track": {
      const trackType = command.trackType;
      if (!["video", "audio", "text", "graphics"].includes(trackType)) throw new TypeError("Unsupported track type.");
      const trackId = requireId(command.trackId, "trackId");
      if (sequence.tracks.some(item => item.id === trackId)) throw new RangeError("Track id already exists.");
      const track = {
        id: trackId,
        name: String(command.name || trackType.toUpperCase()),
        type: trackType,
        enabled: true,
        locked: false,
        muted: false,
        solo: false,
        gain: 1,
        pan: 0,
        clips: [],
      };
      sequence.tracks.push(track);
      inverse = { type: "delete-track", sequenceId: sequence.id, trackId };
      break;
    }
    case "delete-track": {
      const index = sequence.tracks.findIndex(item => item.id === command.trackId);
      if (index < 0) throw new RangeError("Track does not exist.");
      const removed = sequence.tracks[index];
      if (removed.clips.length) throw new Error("Only empty tracks can be deleted.");
      sequence.tracks.splice(index, 1);
      inverse = { type: "restore-track", sequenceId: sequence.id, index, track: removed };
      break;
    }
    case "restore-track": {
      if (sequence.tracks.some(item => item.id === command.track.id)) throw new RangeError("Track id already exists.");
      if (!Number.isSafeInteger(command.index) || command.index < 0 || command.index > sequence.tracks.length) {
        throw new RangeError("Track restore index is invalid.");
      }
      sequence.tracks.splice(command.index, 0, clone(command.track));
      inverse = { type: "delete-track", sequenceId: sequence.id, trackId: command.track.id };
      break;
    }
    case "move-clip-to-track": {
      const sourceTrack = findTrack(sequence, command.trackId);
      const targetTrack = findTrack(sequence, command.targetTrackId);
      assertEditableTrack(sourceTrack);
      assertEditableTrack(targetTrack);
      if (sourceTrack.id === targetTrack.id) throw new RangeError("Source and destination tracks must differ.");
      const clipIndex = sourceTrack.clips.findIndex(item => item.id === command.clipId);
      if (clipIndex < 0) throw new RangeError("Clip does not exist on the source track.");
      if (sourceTrack.type !== targetTrack.type) throw new TypeError("Clip can only move between tracks of the same type.");
      const [clip] = sourceTrack.clips.splice(clipIndex, 1);
      const targetStart = command.timelineStartFrame == null ? clip.timelineStartFrame : assertFrame(command.timelineStartFrame, "timelineStartFrame");
      const previousStart = clip.timelineStartFrame;
      clip.timelineStartFrame = targetStart;
      targetTrack.clips.push(clip);
      targetTrack.clips.sort(compareClips);
      inverse = {
        type: "move-clip-to-track", sequenceId: sequence.id, trackId: targetTrack.id,
        targetTrackId: sourceTrack.id, clipId: clip.id, timelineStartFrame: previousStart,
      };
      break;
    }
    case "insert-clip": {
      assertEditableTrack(track);
      const clip = clone(command.clip);
      assertClip(clip);
      if (findClip(project, clip.id)) throw new RangeError("Clip id already exists.");
      track.clips.push(clip);
      track.clips.sort(compareClips);
      inverse = { type: "delete-clip", sequenceId: sequence.id, trackId: track.id, clipId: clip.id };
      break;
    }
    case "move-clip": {
      assertEditableTrack(track);
      const clip = findClipInTrack(track, command.clipId);
      const timelineStartFrame = assertFrame(command.timelineStartFrame, "timelineStartFrame");
      const previous = clip.timelineStartFrame;
      clip.timelineStartFrame = timelineStartFrame;
      track.clips.sort(compareClips);
      inverse = { ...command, timelineStartFrame: previous };
      break;
    }
    case "set-audio-track": {
      assertEditableTrack(track);
      if (track.type !== "audio") throw new TypeError("Track settings require an audio track.");
      const previous = { muted: track.muted === true, solo: track.solo === true, gain: Number.isFinite(track.gain) ? track.gain : 1, pan: Number.isFinite(track.pan) ? track.pan : 0 };
      const next = { muted: command.muted == null ? previous.muted : command.muted, solo: command.solo == null ? previous.solo : command.solo, gain: command.gain == null ? previous.gain : command.gain, pan: command.pan == null ? previous.pan : command.pan };
      if (typeof next.muted !== "boolean" || typeof next.solo !== "boolean") throw new TypeError("Track mute and solo must be boolean.");
      if (!Number.isFinite(next.gain) || next.gain < 0 || next.gain > 4) throw new RangeError("Track gain must be between 0 and 4.");
      if (!Number.isFinite(next.pan) || next.pan < -1 || next.pan > 1) throw new RangeError("Track pan must be between -1 and 1.");
      Object.assign(track, next);
      inverse = { type: "set-audio-track", sequenceId: sequence.id, trackId: track.id, ...previous };
      break;
    }
    case "set-audio-automation": {
      assertEditableTrack(track);
      if (track.type !== "audio") throw new TypeError("Audio automation requires an audio track.");
      const clip = findClipInTrack(track, command.clipId);
      const previous = { automationGain: clone(clip.automationGain ?? []), automationPan: clone(clip.automationPan ?? []) };
      const automationGain = command.automationGain == null ? previous.automationGain : validateAutomation(command.automationGain, clip.durationFrames, 0, 4, "gain");
      const automationPan = command.automationPan == null ? previous.automationPan : validateAutomation(command.automationPan, clip.durationFrames, -1, 1, "pan");
      clip.automationGain = clone(automationGain); clip.automationPan = clone(automationPan);
      inverse = { type: "set-audio-automation", sequenceId: sequence.id, trackId: track.id, clipId: clip.id, ...previous };
      break;
    }
    case "set-audio-clip": {
      assertEditableTrack(track);
      if (track.type !== "audio") throw new TypeError("Audio settings require an audio track.");
      const clip = findClipInTrack(track, command.clipId);
      const previous = { gain: clip.gain ?? 1, fadeInSeconds: clip.fadeInSeconds ?? 0, fadeOutSeconds: clip.fadeOutSeconds ?? 0 };
      const gain = command.gain == null ? previous.gain : command.gain;
      const fadeInSeconds = command.fadeInSeconds == null ? previous.fadeInSeconds : command.fadeInSeconds;
      const fadeOutSeconds = command.fadeOutSeconds == null ? previous.fadeOutSeconds : command.fadeOutSeconds;
      if (!Number.isFinite(gain) || gain < 0 || gain > 4) throw new RangeError("Audio gain must be between 0 and 4.");
      if (!Number.isFinite(fadeInSeconds) || fadeInSeconds < 0 || !Number.isFinite(fadeOutSeconds) || fadeOutSeconds < 0) throw new RangeError("Audio fades must be non-negative finite numbers.");
      clip.gain = gain; clip.fadeInSeconds = fadeInSeconds; clip.fadeOutSeconds = fadeOutSeconds;
      inverse = { type: "set-audio-clip", sequenceId: sequence.id, trackId: track.id, clipId: clip.id, ...previous };
      break;
    }
    case "trim-clip": {
      assertEditableTrack(track);
      const clip = findClipInTrack(track, command.clipId);
      const sourceInFrame = command.sourceInFrame == null ? clip.sourceInFrame : assertFrame(command.sourceInFrame, "sourceInFrame");
      const sourceOutFrame = command.sourceOutFrame == null ? clip.sourceOutFrame : assertFrame(command.sourceOutFrame, "sourceOutFrame");
      if (sourceInFrame == null || sourceOutFrame == null || sourceOutFrame <= sourceInFrame) {
        throw new RangeError("Trim must leave a positive source range.");
      }
      const previous = { sourceInFrame: clip.sourceInFrame, sourceOutFrame: clip.sourceOutFrame, durationFrames: clip.durationFrames };
      clip.sourceInFrame = sourceInFrame;
      clip.sourceOutFrame = sourceOutFrame;
      clip.durationFrames = sourceOutFrame - sourceInFrame;
      inverse = { ...command, ...previous };
      break;
    }
    case "split-clip": {
      assertEditableTrack(track);
      const clip = findClipInTrack(track, command.clipId);
      const splitFrame = assertFrame(command.splitFrame, "splitFrame");
      const start = clip.timelineStartFrame;
      const end = start + clip.durationFrames;
      if (splitFrame <= start || splitFrame >= end) throw new RangeError("Split point must be inside the clip.");
      const rightId = requireId(command.newClipId, "newClipId");
      if (findClip(project, rightId)) throw new RangeError("New clip id already exists.");
      const offset = splitFrame - start;
      const oldOut = clip.sourceOutFrame ?? (clip.sourceInFrame + clip.durationFrames);
      const oldIn = clip.sourceInFrame ?? 0;
      const sourceSplit = oldIn + offset;
      const right = {
        ...clone(clip),
        id: rightId,
        timelineStartFrame: splitFrame,
        sourceInFrame: sourceSplit,
        sourceOutFrame: oldOut,
        durationFrames: end - splitFrame,
      };
      clip.sourceOutFrame = sourceSplit;
      clip.durationFrames = offset;
      track.clips.push(right);
      track.clips.sort(compareClips);
      inverse = {
        type: "batch",
        commands: [
          { type: "delete-clip", sequenceId: sequence.id, trackId: track.id, clipId: rightId },
          { type: "trim-clip", sequenceId: sequence.id, trackId: track.id, clipId: clip.id, sourceInFrame: oldIn, sourceOutFrame: oldOut },
        ],
      };
      break;
    }
    case "delete-clip": {
      assertEditableTrack(track);
      const index = track.clips.findIndex(clip => clip.id === command.clipId);
      if (index < 0) throw new RangeError("Clip does not exist on the target track.");
      const [removed] = track.clips.splice(index, 1);
      inverse = { type: "insert-clip", sequenceId: sequence.id, trackId: track.id, clip: removed };
      break;
    }
    default:
      throw new TypeError("Unsupported editor command: " + String(command.type));
  }

  return {
    state: { ...state, project, revision: state.revision + 1 },
    inverse,
  };
}

export class EditorHistory {
  #state;
  #undo = [];
  #redo = [];
  #limit;

  constructor(initialState, { limit = 100 } = {}) {
    assertEditorState(initialState);
    if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError("History limit must be a positive integer.");
    this.#state = initialState;
    this.#limit = limit;
  }

  get state() { return this.#state; }
  get canUndo() { return this.#undo.length > 0; }
  get canRedo() { return this.#redo.length > 0; }
  get undoCount() { return this.#undo.length; }
  get redoCount() { return this.#redo.length; }

  execute(command) {
    const result = applyEditorCommand(this.#state, command);
    this.#state = result.state;
    this.#undo.push({ command: clone(command), inverse: result.inverse });
    if (this.#undo.length > this.#limit) this.#undo.shift();
    this.#redo = [];
    return this.#state;
  }

  undo() {
    if (!this.canUndo) return this.#state;
    const entry = this.#undo.pop();
    const result = applyEditorCommand(this.#state, entry.inverse);
    this.#state = result.state;
    this.#redo.push(entry);
    return this.#state;
  }

  redo() {
    if (!this.canRedo) return this.#state;
    const entry = this.#redo.pop();
    const result = applyEditorCommand(this.#state, entry.command);
    this.#state = result.state;
    this.#undo.push(entry);
    if (this.#undo.length > this.#limit) this.#undo.shift();
    return this.#state;
  }

  clear() {
    this.#undo = [];
    this.#redo = [];
  }
}

function assertEditorState(state) {
  if (!state || !state.project || !Array.isArray(state.project.sequences)) {
    throw new TypeError("Editor state is invalid.");
  }
}
function findSequence(project, id) {
  const sequence = project.sequences.find(item => item.id === id);
  if (!sequence) throw new RangeError("Sequence does not exist.");
  return sequence;
}
function findTrack(sequence, id) {
  const track = sequence.tracks.find(item => item.id === id);
  if (!track) throw new RangeError("Track does not exist.");
  return track;
}
function findClip(project, id) {
  for (const sequence of project.sequences) for (const track of sequence.tracks) {
    const clip = track.clips.find(item => item.id === id);
    if (clip) return clip;
  }
  return null;
}
function findClipInTrack(track, id) {
  const clip = track.clips.find(item => item.id === id);
  if (!clip) throw new RangeError("Clip does not exist on the target track.");
  return clip;
}
function assertEditableTrack(track) {
  if (!track) throw new TypeError("A target track is required.");
  if (track.locked) throw new Error("Cannot edit a locked track.");
  if (track.enabled === false) throw new Error("Cannot edit a disabled track.");
}
function validateAutomation(points, durationFrames, min, max, label) {
  if (!Array.isArray(points)) throw new TypeError("Audio " + label + " automation must be an array.");
  let previousFrame = -1;
  const normalizedPoints = points.map(point => {
    if (!point || !Number.isSafeInteger(point.frame) || point.frame < 0 || point.frame > durationFrames || point.frame <= previousFrame) throw new RangeError("Audio " + label + " keyframes must have unique, ascending frame positions inside the clip.");
    if (!Number.isFinite(point.value) || point.value < min || point.value > max) throw new RangeError("Audio " + label + " keyframe values must be between " + min + " and " + max + ".");
    const normalized = { frame: point.frame, value: point.value };
    if (point.interpolation != null) {
      if (point.interpolation !== "linear" && point.interpolation !== "bezier") throw new TypeError("Audio " + label + " interpolation must be linear or bezier.");
      normalized.interpolation = point.interpolation;
    }
    for (const key of ["inTangent", "outTangent"]) {
      if (point[key] == null) continue;
      const tangent = point[key];
      if (!tangent || !Number.isSafeInteger(tangent.frame) || tangent.frame < 0 || tangent.frame > durationFrames || !Number.isFinite(tangent.value) || tangent.value < min || tangent.value > max) {
        throw new RangeError("Audio " + label + " Bézier tangents must stay inside the clip and automation range.");
      }
      normalized[key] = { frame: tangent.frame, value: tangent.value };
    }
    previousFrame = point.frame; return normalized;
  });
  for (let index = 0; index < normalizedPoints.length - 1; index++) {
    const left = normalizedPoints[index], right = normalizedPoints[index + 1];
    if (left.interpolation !== "bezier") continue;
    const span = right.frame - left.frame;
    const out = left.outTangent ?? { frame: left.frame + span / 3, value: left.value + (right.value - left.value) / 3 };
    const into = right.inTangent ?? { frame: right.frame - span / 3, value: right.value - (right.value - left.value) / 3 };
    if (out.frame < left.frame || into.frame > right.frame || out.frame > into.frame) throw new RangeError("Audio " + label + " Bézier tangent frames must be ordered inside their segment.");
  }
  return normalizedPoints;
}
function assertClip(clip) {
  if (!clip || typeof clip !== "object") throw new TypeError("Clip must be an object.");
  requireId(clip.id, "clip.id");
  assertFrame(clip.timelineStartFrame, "timelineStartFrame");
  assertFrame(clip.durationFrames, "durationFrames");
  if (clip.durationFrames < 1) throw new RangeError("Clip duration must be at least one frame.");
  if (clip.sourceInFrame != null) assertFrame(clip.sourceInFrame, "sourceInFrame");
  if (clip.sourceOutFrame != null) {
    assertFrame(clip.sourceOutFrame, "sourceOutFrame");
    if (clip.sourceInFrame != null && clip.sourceOutFrame <= clip.sourceInFrame) {
      throw new RangeError("Clip source range must be positive.");
    }
  }
}
function assertFrame(value, label) {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(label + " must be a non-negative safe integer.");
  return value;
}
function requireId(value, label) {
  if (typeof value !== "string" || !value.trim()) throw new TypeError(label + " is required.");
  return value;
}
function compareClips(a, b) {
  return a.timelineStartFrame - b.timelineStartFrame || a.id.localeCompare(b.id);
}
function clone(value) {
  if (typeof structuredClone === "function") return structuredClone(value);
  return JSON.parse(JSON.stringify(value));
}
