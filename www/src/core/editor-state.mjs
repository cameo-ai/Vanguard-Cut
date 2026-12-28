import { evaluateClipSourceFrame, extendClipTimeRemapEnd, extendClipTimeRemapStart, splitClipTimeRemap, validateClipTimeRemap } from "./time-remap.mjs";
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
    case "reorder-track": {
      const fromIndex = sequence.tracks.findIndex(item => item.id === command.trackId);
      if (fromIndex < 0) throw new RangeError("Track does not exist.");
      if (!Number.isSafeInteger(command.toIndex) || command.toIndex < 0 || command.toIndex >= sequence.tracks.length) {
        throw new RangeError("Track destination index is invalid.");
      }
      const [moved] = sequence.tracks.splice(fromIndex, 1);
      sequence.tracks.splice(command.toIndex, 0, moved);
      inverse = { type: "reorder-track", sequenceId: sequence.id, trackId: moved.id, toIndex: fromIndex };
      break;
    }
    case "link-clips": {
      const refs = normalizeClipRefs(command.clips);
      if (refs.length < 2) throw new RangeError("At least two clips are required to create a linked group.");
      const groupId = requireId(command.linkedGroupId, "linkedGroupId");
      if (findLinkedClips(sequence, groupId).length) throw new RangeError("Linked group id already exists.");
      const resolved = refs.map(ref => {
        const owner = findTrack(sequence, ref.trackId);
        assertEditableTrack(owner);
        const clip = findClipInTrack(owner, ref.clipId);
        if (clip.linkedGroupId) throw new Error("A clip already belongs to a linked group. Unlink it first.");
        return { track: owner, clip };
      });
      const first = resolved[0].clip;
      if (resolved.some(({ clip }) => clip.timelineStartFrame !== first.timelineStartFrame || clip.durationFrames !== first.durationFrames)) {
        throw new Error("Linked clips must occupy the same timeline range.");
      }
      for (const { clip } of resolved) clip.linkedGroupId = groupId;
      inverse = { type: "restore-link-state", sequenceId: sequence.id, clips: resolved.map(({ track, clip }) => ({ trackId: track.id, clipId: clip.id, linkedGroupId: null })) };
      break;
    }
    case "unlink-clips": {
      const groupId = requireId(command.linkedGroupId, "linkedGroupId");
      const resolved = sequence.tracks.flatMap(owner => owner.clips.filter(clip => clip.linkedGroupId === groupId).map(clip => ({ track: owner, clip })));
      if (resolved.length < 2) throw new RangeError("Linked group does not exist or has fewer than two clips.");
      for (const { track: owner } of resolved) assertEditableTrack(owner);
      for (const { clip } of resolved) delete clip.linkedGroupId;
      inverse = { type: "restore-link-state", sequenceId: sequence.id, clips: resolved.map(({ track, clip }) => ({ trackId: track.id, clipId: clip.id, linkedGroupId: groupId })) };
      break;
    }
    case "restore-link-state": {
      if (!Array.isArray(command.clips) || command.clips.length < 1) throw new TypeError("Link state requires clip references.");
      const previous = [];
      for (const ref of command.clips) {
        const owner = findTrack(sequence, ref.trackId);
        assertEditableTrack(owner);
        const clip = findClipInTrack(owner, ref.clipId);
        previous.push({ trackId: owner.id, clipId: clip.id, linkedGroupId: clip.linkedGroupId ?? null });
        if (ref.linkedGroupId == null) delete clip.linkedGroupId;
        else clip.linkedGroupId = requireId(ref.linkedGroupId, "linkedGroupId");
      }
      inverse = { type: "restore-link-state", sequenceId: sequence.id, clips: previous };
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
      const clip = sourceTrack.clips[clipIndex];
      const targetStart = command.timelineStartFrame == null ? clip.timelineStartFrame : assertFrame(command.timelineStartFrame, "timelineStartFrame");
      const delta = targetStart - clip.timelineStartFrame;
      const group = clip.linkedGroupId ? findLinkedClips(sequence, clip.linkedGroupId) : [{ track: sourceTrack, clip }];
      for (const item of group) {
        assertEditableTrack(item.track);
        if (item.clip.timelineStartFrame !== clip.timelineStartFrame || item.clip.durationFrames !== clip.durationFrames) {
          throw new Error("Linked clips must share the same timeline range before moving.");
        }
      }
      const previous = group.map(item => ({ trackId: item.track.id, clipId: item.clip.id, timelineStartFrame: item.clip.timelineStartFrame }));
      sourceTrack.clips.splice(clipIndex, 1);
      clip.timelineStartFrame = targetStart;
      targetTrack.clips.push(clip);
      for (const item of group) if (item.clip.id !== clip.id) item.clip.timelineStartFrame += delta;
      for (const owner of sequence.tracks) owner.clips.sort(compareClips);
      inverse = {
        type: "restore-move-clip-to-track", sequenceId: sequence.id,
        clipId: clip.id, sourceTrackId: sourceTrack.id, targetTrackId: targetTrack.id, positions: previous,
      };
      break;
    }
    case "restore-move-clip-to-track": {
      const sourceTrack = findTrack(sequence, command.sourceTrackId);
      const targetTrack = findTrack(sequence, command.targetTrackId);
      assertEditableTrack(sourceTrack);
      assertEditableTrack(targetTrack);
      const clipIndex = targetTrack.clips.findIndex(item => item.id === command.clipId);
      if (clipIndex < 0) throw new RangeError("Moved clip does not exist on its current track.");
      const currentPositions = [];
      for (const position of command.positions) {
        const owner = position.clipId === command.clipId ? targetTrack : findTrack(sequence, position.trackId);
        const item = findClipInTrack(owner, position.clipId);
        currentPositions.push({ trackId: owner.id, clipId: item.id, timelineStartFrame: item.timelineStartFrame });
      }
      const [moved] = targetTrack.clips.splice(clipIndex, 1);
      sourceTrack.clips.push(moved);
      for (const position of command.positions) {
        const owner = position.clipId === command.clipId ? sourceTrack : findTrack(sequence, position.trackId);
        const item = findClipInTrack(owner, position.clipId);
        item.timelineStartFrame = assertFrame(position.timelineStartFrame, "timelineStartFrame");
      }
      for (const owner of sequence.tracks) owner.clips.sort(compareClips);
      inverse = {
        type: "restore-move-clip-to-track", sequenceId: sequence.id,
        clipId: moved.id, sourceTrackId: targetTrack.id, targetTrackId: sourceTrack.id, positions: currentPositions,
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
    case "move-clips": {
      if (!Number.isSafeInteger(command.deltaFrames) || command.deltaFrames === 0) {
        throw new RangeError("Multi-clip move requires a non-zero integer frame delta.");
      }
      const refs = normalizeClipRefs(command.clips);
      if (!refs.length) throw new RangeError("At least one clip is required for a multi-clip move.");
      const groups = [];
      const seenGroups = new Set();
      const seenClips = new Set();
      for (const ref of refs) {
        const owner = findTrack(sequence, ref.trackId);
        assertEditableTrack(owner);
        const clip = findClipInTrack(owner, ref.clipId);
        const groupId = typeof clip.linkedGroupId === "string" ? clip.linkedGroupId : null;
        const key = groupId ? "group:" + groupId : "clip:" + owner.id + ":" + clip.id;
        if (seenGroups.has(key)) continue;
        seenGroups.add(key);
        const members = groupId ? findLinkedClips(sequence, groupId) : [{ track: owner, clip }];
        for (const member of members) {
          assertEditableTrack(member.track);
          if (member.clip.timelineStartFrame !== clip.timelineStartFrame || member.clip.durationFrames !== clip.durationFrames) {
            throw new Error("Linked clips must share the same timeline range before moving.");
          }
          const memberKey = member.track.id + "\\0" + member.clip.id;
          if (seenClips.has(memberKey)) throw new RangeError("A clip cannot be moved more than once in a batch.");
          seenClips.add(memberKey);
        }
        groups.push(...members);
      }
      const positions = groups.map(item => ({
        trackId: item.track.id, clipId: item.clip.id, timelineStartFrame: item.clip.timelineStartFrame,
      }));
      for (const item of groups) {
        item.clip.timelineStartFrame = assertFrame(item.clip.timelineStartFrame + command.deltaFrames, "timelineStartFrame");
        item.track.clips.sort(compareClips);
      }
      inverse = { type: "restore-clip-positions", sequenceId: sequence.id, positions };
      break;
    }
    case "move-clip": {
      assertEditableTrack(track);
      const clip = findClipInTrack(track, command.clipId);
      const timelineStartFrame = assertFrame(command.timelineStartFrame, "timelineStartFrame");
      const group = clip.linkedGroupId ? findLinkedClips(sequence, clip.linkedGroupId) : [{ track, clip }];
      for (const item of group) {
        assertEditableTrack(item.track);
        if (item.clip.timelineStartFrame !== clip.timelineStartFrame || item.clip.durationFrames !== clip.durationFrames) {
          throw new Error("Linked clips must share the same timeline range before moving.");
        }
      }
      const positions = group.map(item => ({ trackId: item.track.id, clipId: item.clip.id, timelineStartFrame: item.clip.timelineStartFrame }));
      const delta = timelineStartFrame - clip.timelineStartFrame;
      for (const item of group) {
        item.clip.timelineStartFrame += delta;
        item.track.clips.sort(compareClips);
      }
      inverse = { type: "restore-clip-positions", sequenceId: sequence.id, positions };
      break;
    }
    case "restore-clip-positions": {
      if (!Array.isArray(command.positions) || command.positions.length < 1) throw new TypeError("Clip positions are required.");
      const current = [];
      for (const position of command.positions) {
        const owner = findTrack(sequence, position.trackId);
        assertEditableTrack(owner);
        const clip = findClipInTrack(owner, position.clipId);
        current.push({ trackId: owner.id, clipId: clip.id, timelineStartFrame: clip.timelineStartFrame });
        clip.timelineStartFrame = assertFrame(position.timelineStartFrame, "timelineStartFrame");
      }
      for (const owner of sequence.tracks) owner.clips.sort(compareClips);
      inverse = { type: "restore-clip-positions", sequenceId: sequence.id, positions: current };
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
    case "slip-clip": {
      assertEditableTrack(track);
      const clip = findClipInTrack(track, command.clipId);
      if (!Number.isSafeInteger(command.deltaFrames) || command.deltaFrames === 0) {
        throw new RangeError("Slip Edit requires a non-zero integer source-frame delta.");
      }
      const group = clip.linkedGroupId
        ? findLinkedClips(sequence, clip.linkedGroupId)
        : [{ track, clip }];
      const edits = [];
      for (const item of group) {
        assertEditableTrack(item.track);
        const previous = captureTrimClipState(item.clip);
        const next = shiftClipSourceState(item.clip, command.deltaFrames);
        const candidate = { ...item.clip, ...next };
        if (candidate.sourceInFrame < 0 || candidate.sourceOutFrame <= candidate.sourceInFrame) {
          throw new RangeError("Slip Edit exceeds the available source range.");
        }
        const errors = validateClipTimeRemap(candidate);
        if (errors.length) throw new RangeError(errors.join(" "));
        edits.push({ trackId: item.track.id, clipId: item.clip.id, previous, next });
      }
      for (const edit of edits) {
        const owner = findTrack(sequence, edit.trackId);
        restoreTrimClipState(findClipInTrack(owner, edit.clipId), edit.next);
      }
      inverse = {
        type: "restore-clip-slip", sequenceId: sequence.id,
        edits: edits.map(({ trackId, clipId, previous }) => ({ trackId, clipId, previous })),
      };
      break;
    }
    case "restore-clip-slip": {
      if (!Array.isArray(command.edits) || command.edits.length < 1) {
        throw new TypeError("Slip Edit restoration requires at least one clip.");
      }
      const current = [];
      for (const edit of command.edits) {
        const owner = findTrack(sequence, edit.trackId);
        assertEditableTrack(owner);
        const clip = findClipInTrack(owner, edit.clipId);
        current.push({ trackId: owner.id, clipId: clip.id, previous: captureTrimClipState(clip) });
      }
      for (const edit of command.edits) {
        const owner = findTrack(sequence, edit.trackId);
        restoreTrimClipState(findClipInTrack(owner, edit.clipId), edit.previous);
      }
      inverse = { type: "restore-clip-slip", sequenceId: sequence.id, edits: current };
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
      const previous = captureTrimClipState(clip);
      if (clip.timeRemap != null) {
        const startOffset = findRetimingOffsetForSourceFrame(clip, sourceInFrame);
        const endOffset = findRetimingOffsetForSourceFrame(clip, sourceOutFrame);
        if (endOffset <= startOffset) throw new RangeError("Trim range does not contain any timeline frames at the current retiming speed.");
        let points = clone(clip.timeRemap);
        const working = { ...clip, timeRemap: points };
        if (startOffset > 0) points = splitClipTimeRemap(working, startOffset).right;
        const remainingDuration = clip.durationFrames - startOffset;
        if (endOffset - startOffset < remainingDuration) {
          points = splitClipTimeRemap({ ...clip, durationFrames: remainingDuration, timeRemap: points }, endOffset - startOffset).left;
        }
        // Evaluate against the original curve before changing its duration.
        const retainedSourceOut = evaluateClipSourceFrame(clip, endOffset);
        clip.timelineStartFrame += startOffset;
        clip.durationFrames = endOffset - startOffset;
        clip.sourceInFrame = sourceInFrame;
        // Timeline trims are frame-quantized; keep the source bound inclusive of
        // the retained endpoint when a variable-speed curve crosses between frames.
        clip.sourceOutFrame = Math.max(sourceOutFrame, Math.ceil(retainedSourceOut));
        clip.timeRemap = points;
        const errors = validateClipTimeRemap(clip);
        if (errors.length) throw new RangeError(errors.join(" "));
      } else {
        clip.sourceInFrame = sourceInFrame;
        clip.sourceOutFrame = sourceOutFrame;
        clip.durationFrames = sourceOutFrame - sourceInFrame;
      }
      inverse = {
        type: "restore-clip-trim", sequenceId: sequence.id, trackId: track.id,
        clipId: clip.id, previous,
      };
      break;
    }
    case "restore-clip-trim": {
      assertEditableTrack(track);
      const clip = findClipInTrack(track, command.clipId);
      const current = captureTrimClipState(clip);
      restoreTrimClipState(clip, command.previous);
      inverse = {
        type: "restore-clip-trim", sequenceId: sequence.id, trackId: track.id,
        clipId: clip.id, previous: current,
      };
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
      const originalClip = clone(clip);
      const offset = splitFrame - start;
      const oldOut = clip.sourceOutFrame ?? ((clip.sourceInFrame ?? 0) + clip.durationFrames);
      const oldIn = clip.sourceInFrame ?? 0;
      const remapSplit = splitClipTimeRemap(clip, offset);
      const sourceSplit = remapSplit.sourceFrame;
      const sourceBoundary = Math.min(oldOut, Math.max(oldIn + 1, Math.ceil(sourceSplit)));
      const rightSourceIn = Math.min(oldOut - 1, Math.max(oldIn, Math.floor(sourceSplit)));
      const right = {
        ...clone(clip),
        id: rightId,
        timelineStartFrame: splitFrame,
        sourceInFrame: rightSourceIn,
        sourceOutFrame: oldOut,
        durationFrames: end - splitFrame,
        ...(remapSplit.right ? { timeRemap: remapSplit.right } : {}),
      };
      clip.sourceOutFrame = sourceBoundary;
      clip.durationFrames = offset;
      if (remapSplit.left) clip.timeRemap = remapSplit.left;
      track.clips.push(right);
      track.clips.sort(compareClips);
      inverse = {
        type: "restore-clip-split", sequenceId: sequence.id, trackId: track.id,
        clipId: clip.id, rightClipId: rightId, leftClip: originalClip, rightClip: null,
      };
      break;
    }
    case "restore-clip-split": {
      assertEditableTrack(track);
      const left = findClipInTrack(track, command.clipId);
      const rightIndex = track.clips.findIndex(item => item.id === command.rightClipId);
      const previousLeft = clone(left);
      const previousRight = rightIndex >= 0 ? clone(track.clips[rightIndex]) : null;
      const restoredLeft = clone(command.leftClip);
      if (restoredLeft.id !== left.id) throw new RangeError("Restored split clip identity does not match.");
      const restoredRight = command.rightClip == null ? null : clone(command.rightClip);
      if (restoredRight && restoredRight.id !== command.rightClipId) throw new RangeError("Restored right clip identity does not match.");
      const leftIndex = track.clips.findIndex(item => item.id === left.id);
      track.clips[leftIndex] = restoredLeft;
      const currentRightIndex = track.clips.findIndex(item => item.id === command.rightClipId);
      if (restoredRight) {
        if (currentRightIndex >= 0) track.clips[currentRightIndex] = restoredRight;
        else track.clips.push(restoredRight);
      } else if (currentRightIndex >= 0) {
        track.clips.splice(currentRightIndex, 1);
      }
      track.clips.sort(compareClips);
      inverse = {
        type: "restore-clip-split", sequenceId: sequence.id, trackId: track.id,
        clipId: left.id, rightClipId: command.rightClipId,
        leftClip: previousLeft, rightClip: previousRight,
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
    case "ripple-delete": {
      const target = findClipInTrack(track, command.clipId);
      assertEditableTrack(track);
      const linkedGroupId = typeof target.linkedGroupId === "string" ? target.linkedGroupId : null;
      const linked = linkedGroupId
        ? findLinkedClips(sequence, linkedGroupId)
        : [{ track, clip: target }];
      if (!linked.some(item => item.clip.id === target.id)) throw new RangeError("Ripple target is not part of its linked group.");
      for (const item of linked) {
        assertEditableTrack(item.track);
        if (item.clip.timelineStartFrame !== target.timelineStartFrame || item.clip.durationFrames !== target.durationFrames) {
          throw new Error("Linked clips must share the same timeline range before ripple deletion.");
        }
      }
      const removedByTrack = new Map();
      const removedIds = new Set();
      for (const item of linked) {
        const list = removedByTrack.get(item.track.id) || [];
        list.push(item.clip);
        removedByTrack.set(item.track.id, list);
        removedIds.add(item.clip.id);
      }
      const duration = target.durationFrames;
      const end = target.timelineStartFrame + duration;
      const queue = [];
      for (const [trackId] of removedByTrack) {
        const affectedTrack = findTrack(sequence, trackId);
        for (const clip of affectedTrack.clips) {
          if (!removedIds.has(clip.id) && clip.timelineStartFrame >= end) queue.push({ track: affectedTrack, clip });
        }
      }
      const shiftedIds = new Set();
      const shiftedGroups = new Set();
      const shiftedTracks = new Set();
      const inverseCommands = [];
      while (queue.length) {
        const item = queue.shift();
        const clip = item.clip;
        if (removedIds.has(clip.id) || shiftedIds.has(clip.id)) continue;
        assertEditableTrack(item.track);
        const groupId = typeof clip.linkedGroupId === "string" ? clip.linkedGroupId : null;
        if (groupId && !shiftedGroups.has(groupId)) {
          shiftedGroups.add(groupId);
          const companions = findLinkedClips(sequence, groupId);
          for (const companion of companions) {
            assertEditableTrack(companion.track);
            if (companion.clip.timelineStartFrame !== clip.timelineStartFrame ||
                companion.clip.durationFrames !== clip.durationFrames) {
              throw new Error("Linked clips must share the same timeline range before ripple propagation.");
            }
            if (!removedIds.has(companion.clip.id) && !shiftedIds.has(companion.clip.id)) {
              queue.push(companion);
            }
          }
          const representative = companions.find(companion => !removedIds.has(companion.clip.id));
          if (representative) inverseCommands.unshift({
            type: "move-clip", sequenceId: sequence.id, trackId: representative.track.id,
            clipId: representative.clip.id, timelineStartFrame: representative.clip.timelineStartFrame,
          });
        } else if (!groupId) {
          inverseCommands.unshift({
            type: "move-clip", sequenceId: sequence.id, trackId: item.track.id,
            clipId: clip.id, timelineStartFrame: clip.timelineStartFrame,
          });
        }
        clip.timelineStartFrame -= duration;
        shiftedIds.add(clip.id);
        shiftedTracks.add(item.track.id);
      }
      for (const [trackId, removedClips] of removedByTrack) {
        const affectedTrack = findTrack(sequence, trackId);
        for (const clip of removedClips) {
          affectedTrack.clips.splice(affectedTrack.clips.findIndex(item => item.id === clip.id), 1);
          inverseCommands.push({ type: "insert-clip", sequenceId: sequence.id, trackId, clip });
        }
        affectedTrack.clips.sort(compareClips);
      }
      for (const trackId of shiftedTracks) findTrack(sequence, trackId).clips.sort(compareClips);
      inverse = { type: "batch", commands: inverseCommands };
      break;
    }
    case "set-clip-retiming": {
      assertEditableTrack(track);
      if (track.type !== "video") throw new TypeError("This retiming phase supports video clips only.");
      const clip = findClipInTrack(track, command.clipId);
      const previous = clone(clip.timeRemap ?? null);
      if (command.timeRemap == null) delete clip.timeRemap;
      else {
        const candidate = { ...clip, timeRemap: clone(command.timeRemap) };
        const errors = validateClipTimeRemap(candidate);
        if (errors.length) throw new RangeError(errors.join(" "));
        clip.timeRemap = candidate.timeRemap;
      }
      inverse = { type: "set-clip-retiming", sequenceId: sequence.id, trackId: track.id,
        clipId: clip.id, timeRemap: previous };
      break;
    }
    case "roll-edit": {
      assertEditableTrack(track);
      const left = findClipInTrack(track, command.leftClipId);
      const right = findClipInTrack(track, command.rightClipId);
      if (left.id === right.id) throw new RangeError("Roll edit requires two different clips.");
      if (!Number.isSafeInteger(command.deltaFrames) || command.deltaFrames === 0) {
        throw new RangeError("Roll delta must be a non-zero integer number of frames.");
      }
      const delta = command.deltaFrames;
      const leftGroupId = typeof left.linkedGroupId === "string" ? left.linkedGroupId : null;
      const rightGroupId = typeof right.linkedGroupId === "string" ? right.linkedGroupId : null;
      if (Boolean(leftGroupId) !== Boolean(rightGroupId)) {
        throw new Error("Both sides of a linked Roll Edit must have matching linked companions.");
      }
      const leftMembers = leftGroupId ? findLinkedClips(sequence, leftGroupId) : [{ track, clip: left }];
      const rightMembers = rightGroupId ? findLinkedClips(sequence, rightGroupId) : [{ track, clip: right }];
      if (leftMembers.length !== rightMembers.length) throw new Error("Linked Roll Edit groups must contain matching track pairs.");
      const rightByTrack = new Map(rightMembers.map(item => [item.track.id, item]));
      const pairs = leftMembers.map(leftItem => {
        const rightItem = rightByTrack.get(leftItem.track.id);
        if (!rightItem) throw new Error("Linked Roll Edit clips must have companions on the same tracks.");
        assertEditableTrack(leftItem.track);
        assertEditableTrack(rightItem.track);
        if (leftItem.clip.timelineStartFrame + leftItem.clip.durationFrames !== rightItem.clip.timelineStartFrame) {
          throw new Error("Every linked Roll Edit pair must be directly adjacent.");
        }
        return { track: leftItem.track, left: leftItem.clip, right: rightItem.clip };
      });
      const edits = [];
      for (const pair of pairs) {
        const l = pair.left, r = pair.right;
        const nextLeftDuration = l.durationFrames + delta;
        const nextRightDuration = r.durationFrames - delta;
        if (nextLeftDuration < 1 || nextRightDuration < 1) {
          throw new RangeError("Roll edit must leave at least one frame in both clips.");
        }
        const nextRightStart = assertFrame(r.timelineStartFrame + delta, "timelineStartFrame");
        const leftState = captureRollClipState(l);
        const rightState = captureRollClipState(r);
        leftState.durationFrames = nextLeftDuration;
        rightState.timelineStartFrame = nextRightStart;
        rightState.durationFrames = nextRightDuration;

        if (delta > 0) {
          if (l.timeRemap != null) {
            leftState.timeRemap = extendClipTimeRemapEnd(l, delta);
            leftState.sourceOutFrame = Math.max(l.sourceOutFrame, Math.ceil(leftState.timeRemap.at(-1).sourceFrame));
          } else {
            leftState.sourceOutFrame = l.sourceOutFrame + delta;
          }
          if (r.timeRemap != null) {
            const split = splitClipTimeRemap(r, delta);
            rightState.timeRemap = split.right;
            rightState.sourceInFrame = Math.min(r.sourceOutFrame - 1, Math.max(r.sourceInFrame, Math.floor(split.sourceFrame)));
          } else {
            rightState.sourceInFrame = r.sourceInFrame + delta;
          }
        } else {
          const trimFrames = -delta;
          if (l.timeRemap != null) {
            const split = splitClipTimeRemap(l, nextLeftDuration);
            leftState.timeRemap = split.left;
            leftState.sourceOutFrame = Math.min(l.sourceOutFrame, Math.max(l.sourceInFrame + 1, Math.ceil(split.sourceFrame)));
          } else {
            leftState.sourceOutFrame = l.sourceOutFrame + delta;
          }
          if (r.timeRemap != null) {
            rightState.timeRemap = extendClipTimeRemapStart(r, trimFrames);
            rightState.sourceInFrame = Math.min(r.sourceOutFrame - 1, Math.max(0, Math.floor(rightState.timeRemap[0].sourceFrame)));
          } else {
            rightState.sourceInFrame = r.sourceInFrame + delta;
          }
        }

        if (![leftState.sourceInFrame, leftState.sourceOutFrame, rightState.sourceInFrame, rightState.sourceOutFrame].every(Number.isSafeInteger) ||
            leftState.sourceInFrame < 0 || leftState.sourceOutFrame <= leftState.sourceInFrame ||
            rightState.sourceInFrame < 0 || rightState.sourceOutFrame <= rightState.sourceInFrame) {
          throw new RangeError("Roll edit exceeds the available source frames.");
        }
        for (const candidate of [
          { ...l, ...leftState },
          { ...r, ...rightState },
        ]) {
          const errors = validateClipTimeRemap(candidate);
          if (errors.length) throw new RangeError(errors.join(" "));
        }
        for (const key of ["automationGain", "automationPan"]) {
          rightState[key] = Array.isArray(r[key])
            ? shiftAutomationForRoll(r[key], delta, nextRightDuration)
            : null;
        }
        edits.push({
          trackId: pair.track.id, leftClipId: l.id, rightClipId: r.id,
          previous: { left: captureRollClipState(l), right: captureRollClipState(r) },
          next: { left: leftState, right: rightState },
        });
      }
      for (const edit of edits) {
        const owner = findTrack(sequence, edit.trackId);
        restoreRollClipState(findClipInTrack(owner, edit.leftClipId), edit.next.left);
        restoreRollClipState(findClipInTrack(owner, edit.rightClipId), edit.next.right);
        owner.clips.sort(compareClips);
      }
      inverse = edits.length === 1
        ? { type: "restore-roll-edit", sequenceId: sequence.id, trackId: edits[0].trackId,
            leftClipId: edits[0].leftClipId, rightClipId: edits[0].rightClipId, previous: edits[0].previous }
        : { type: "restore-roll-edit-group", sequenceId: sequence.id,
            edits: edits.map(({ trackId, leftClipId, rightClipId, previous }) => ({ trackId, leftClipId, rightClipId, previous })) };
      break;
    }
    case "restore-roll-edit-group": {
      if (!Array.isArray(command.edits) || command.edits.length < 2) throw new TypeError("Linked Roll Edit restoration requires multiple clip pairs.");
      const currentEdits = [];
      for (const edit of command.edits) {
        const owner = findTrack(sequence, edit.trackId);
        assertEditableTrack(owner);
        const left = findClipInTrack(owner, edit.leftClipId);
        const right = findClipInTrack(owner, edit.rightClipId);
        currentEdits.push({
          trackId: owner.id, leftClipId: left.id, rightClipId: right.id,
          previous: { left: captureRollClipState(left), right: captureRollClipState(right) },
        });
      }
      for (const edit of command.edits) {
        const owner = findTrack(sequence, edit.trackId);
        restoreRollClipState(findClipInTrack(owner, edit.leftClipId), edit.previous.left);
        restoreRollClipState(findClipInTrack(owner, edit.rightClipId), edit.previous.right);
        owner.clips.sort(compareClips);
      }
      inverse = { type: "restore-roll-edit-group", sequenceId: sequence.id, edits: currentEdits };
      break;
    }
    case "restore-roll-edit": {
      assertEditableTrack(track);
      const left = findClipInTrack(track, command.leftClipId);
      const right = findClipInTrack(track, command.rightClipId);
      const current = { left: captureRollClipState(left), right: captureRollClipState(right) };
      restoreRollClipState(left, command.previous.left);
      restoreRollClipState(right, command.previous.right);
      track.clips.sort(compareClips);
      inverse = {
        type: "restore-roll-edit", sequenceId: sequence.id, trackId: track.id,
        leftClipId: left.id, rightClipId: right.id, previous: current,
      };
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
    // Apply before removing the entry: a failed inverse must remain retryable.
    const entry = this.#undo[this.#undo.length - 1];
    const result = applyEditorCommand(this.#state, entry.inverse);
    this.#undo.pop();
    this.#state = result.state;
    this.#redo.push(entry);
    return this.#state;
  }

  redo() {
    if (!this.canRedo) return this.#state;
    // Keep the redo entry until the original command has been applied successfully.
    const entry = this.#redo[this.#redo.length - 1];
    const result = applyEditorCommand(this.#state, entry.command);
    this.#redo.pop();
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
function normalizeClipRefs(refs) {
  if (!Array.isArray(refs)) throw new TypeError("Clip references must be an array.");
  const seen = new Set();
  return refs.map(ref => {
    const trackId = requireId(ref?.trackId, "trackId");
    const clipId = requireId(ref?.clipId, "clipId");
    const key = trackId + "\\0" + clipId;
    if (seen.has(key)) throw new RangeError("Clip references must be unique.");
    seen.add(key);
    return { trackId, clipId };
  });
}
function findLinkedClips(sequence, linkedGroupId) {
  return sequence.tracks.flatMap(owner => owner.clips
    .filter(clip => clip.linkedGroupId === linkedGroupId)
    .map(clip => ({ track: owner, clip })));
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
function findRetimingOffsetForSourceFrame(clip, sourceFrame) {
  const first = evaluateClipSourceFrame(clip, 0);
  const last = evaluateClipSourceFrame(clip, clip.durationFrames);
  if (sourceFrame <= first) return 0;
  if (sourceFrame > last) return clip.durationFrames;
  let low = 0, high = clip.durationFrames;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (evaluateClipSourceFrame(clip, middle) < sourceFrame) low = middle + 1;
    else high = middle;
  }
  return low;
}
function shiftClipSourceState(clip, deltaFrames) {
  const next = captureTrimClipState(clip);
  next.sourceInFrame = (clip.sourceInFrame ?? 0) + deltaFrames;
  next.sourceOutFrame = (clip.sourceOutFrame ?? ((clip.sourceInFrame ?? 0) + clip.durationFrames)) + deltaFrames;
  if (Array.isArray(next.timeRemap)) {
    next.timeRemap = next.timeRemap.map(point => ({
      ...point,
      sourceFrame: point.sourceFrame + deltaFrames,
      ...(point.inTangent ? { inTangent: { ...point.inTangent, sourceFrame: point.inTangent.sourceFrame + deltaFrames } } : {}),
      ...(point.outTangent ? { outTangent: { ...point.outTangent, sourceFrame: point.outTangent.sourceFrame + deltaFrames } } : {}),
    }));
  }
  return next;
}

function captureTrimClipState(clip) {
  return {
    timelineStartFrame: clip.timelineStartFrame,
    durationFrames: clip.durationFrames,
    sourceInFrame: clip.sourceInFrame,
    sourceOutFrame: clip.sourceOutFrame,
    timeRemap: clone(clip.timeRemap ?? null),
  };
}
function restoreTrimClipState(clip, snapshot) {
  for (const key of ["timelineStartFrame", "durationFrames", "sourceInFrame", "sourceOutFrame", "timeRemap"]) {
    if (snapshot[key] == null) delete clip[key];
    else clip[key] = clone(snapshot[key]);
  }
}

function captureRollClipState(clip) {
  return {
    timelineStartFrame: clip.timelineStartFrame,
    durationFrames: clip.durationFrames,
    sourceInFrame: clip.sourceInFrame,
    sourceOutFrame: clip.sourceOutFrame,
    timeRemap: clone(clip.timeRemap ?? null),
    automationGain: clone(clip.automationGain ?? null),
    automationPan: clone(clip.automationPan ?? null),
  };
}
function restoreRollClipState(clip, snapshot) {
  for (const key of ["timelineStartFrame", "durationFrames", "sourceInFrame", "sourceOutFrame"]) {
    if (snapshot[key] == null) delete clip[key];
    else clip[key] = snapshot[key];
  }
  for (const key of ["timeRemap", "automationGain", "automationPan"]) {
    if (snapshot[key] == null) delete clip[key];
    else clip[key] = clone(snapshot[key]);
  }
}

function shiftAutomationForRoll(points, delta, durationFrames) {
  return points
    .filter(point => point.frame >= delta)
    .map(point => {
      const shifted = { ...clone(point), frame: point.frame - delta };
      for (const key of ["inTangent", "outTangent"]) {
        if (shifted[key]) shifted[key] = {
          ...shifted[key],
          frame: Math.max(0, Math.min(durationFrames, shifted[key].frame - delta)),
        };
      }
      return shifted;
    });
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

  return {
    timelineStartFrame: clip.timelineStartFrame,
    durationFrames: clip.durationFrames,
    sourceInFrame: clip.sourceInFrame,
    sourceOutFrame: clip.sourceOutFrame,
    timeRemap: clone(clip.timeRemap ?? null),
  };
}
function restoreTrimClipState(clip, snapshot) {
  for (const key of ["timelineStartFrame", "durationFrames", "sourceInFrame", "sourceOutFrame", "timeRemap"]) {
    if (snapshot[key] == null) delete clip[key];
    else clip[key] = clone(snapshot[key]);
  }
}

function captureRollClipState(clip) {
  return {
    timelineStartFrame: clip.timelineStartFrame,
    durationFrames: clip.durationFrames,
    sourceInFrame: clip.sourceInFrame,
    sourceOutFrame: clip.sourceOutFrame,
    timeRemap: clone(clip.timeRemap ?? null),
    automationGain: clone(clip.automationGain ?? null),
    automationPan: clone(clip.automationPan ?? null),
  };
}
function restoreRollClipState(clip, snapshot) {
  for (const key of ["timelineStartFrame", "durationFrames", "sourceInFrame", "sourceOutFrame"]) {
    if (snapshot[key] == null) delete clip[key];
    else clip[key] = snapshot[key];
  }
  for (const key of ["timeRemap", "automationGain", "automationPan"]) {
    if (snapshot[key] == null) delete clip[key];
    else clip[key] = clone(snapshot[key]);
  }
}

function shiftAutomationForRoll(points, delta, durationFrames) {
  return points
    .filter(point => point.frame >= delta)
    .map(point => {
      const shifted = { ...clone(point), frame: point.frame - delta };
      for (const key of ["inTangent", "outTangent"]) {
        if (shifted[key]) shifted[key] = {
          ...shifted[key],
          frame: Math.max(0, Math.min(durationFrames, shifted[key].frame - delta)),
        };
      }
      return shifted;
    });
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
