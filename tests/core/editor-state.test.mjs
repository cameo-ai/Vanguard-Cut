import test from "node:test";
import assert from "node:assert/strict";
import { createProject, parseProject, serializeProject } from "../../www/src/core/project-model.mjs";
import { evaluateClipSourceFrame, validateClipTimeRemap } from "../../www/src/core/time-remap.mjs";
import { createEditorState, applyEditorCommand, EditorHistory } from "../../www/src/core/editor-state.mjs";

function fixture() {
  const project = createProject({ id: "history-project", now: "2026-01-01T00:00:00.000Z" });
  const track = project.sequences[0].tracks.find(item => item.type === "video");
  track.id = "video-track";
  return { state: createEditorState(project), track };
}
const clip = (id = "clip-1", start = 0, duration = 100) => ({
  id, timelineStartFrame: start, durationFrames: duration,
  sourceInFrame: 0, sourceOutFrame: duration,
});

test("creates isolated editor state without mutating source project", () => {
  const { state, track } = fixture();
  state.project.sequences[0].tracks.find(item => item.id === track.id).name = "Changed";
  assert.equal(track.name, "V1");
  assert.equal(state.revision, 0);
});

test("inserts, moves, trims and deletes clips with reversible commands", () => {
  const { state } = fixture();
  const history = new EditorHistory(state);
  history.execute({ type: "insert-clip", trackId: "video-track", clip: clip() });
  history.execute({ type: "move-clip", trackId: "video-track", clipId: "clip-1", timelineStartFrame: 25 });
  history.execute({ type: "trim-clip", trackId: "video-track", clipId: "clip-1", sourceInFrame: 10, sourceOutFrame: 80 });
  assert.deepEqual(
    history.state.project.sequences[0].tracks[0].clips[0],
    { ...clip("clip-1", 25, 70), sourceInFrame: 10, sourceOutFrame: 80 },
  );
  history.execute({ type: "delete-clip", trackId: "video-track", clipId: "clip-1" });
  assert.equal(history.state.project.sequences[0].tracks[0].clips.length, 0);
  history.undo();
  assert.equal(history.state.project.sequences[0].tracks[0].clips[0].timelineStartFrame, 25);
  history.undo();
  assert.equal(history.state.project.sequences[0].tracks[0].clips[0].durationFrames, 100);
  history.undo();
  assert.equal(history.state.project.sequences[0].tracks[0].clips[0].timelineStartFrame, 0);
  history.undo();
  assert.equal(history.state.project.sequences[0].tracks[0].clips.length, 0);
  assert.equal(history.canUndo, false);
});

test("split preserves source continuity and undo restores original clip", () => {
  const { state } = fixture();
  const history = new EditorHistory(state);
  history.execute({ type: "insert-clip", trackId: "video-track", clip: clip("source", 10, 100) });
  history.execute({ type: "split-clip", trackId: "video-track", clipId: "source", splitFrame: 60, newClipId: "right" });
  const clips = history.state.project.sequences[0].tracks[0].clips;
  assert.equal(clips.length, 2);
  assert.deepEqual(clips.map(item => [item.id, item.timelineStartFrame, item.sourceInFrame, item.sourceOutFrame, item.durationFrames]), [
    ["source", 10, 0, 50, 50],
    ["right", 60, 50, 100, 50],
  ]);
  history.undo();
  assert.equal(history.state.project.sequences[0].tracks[0].clips.length, 1);
  assert.equal(history.state.project.sequences[0].tracks[0].clips[0].durationFrames, 100);
  history.redo();
  assert.equal(history.state.project.sequences[0].tracks[0].clips.length, 2);
});

test("batch commands are atomic and undo as one history entry", () => {
  const { state } = fixture();
  const history = new EditorHistory(state);
  assert.throws(() => history.execute({ type: "batch", commands: [
    { type: "insert-clip", trackId: "video-track", clip: clip("valid") },
    { type: "move-clip", trackId: "video-track", clipId: "missing", timelineStartFrame: 4 },
  ] }), /does not exist/);
  assert.equal(history.state.project.sequences[0].tracks[0].clips.length, 0);
  history.execute({ type: "batch", commands: [
    { type: "insert-clip", trackId: "video-track", clip: clip("one") },
    { type: "insert-clip", trackId: "video-track", clip: clip("two", 100, 50) },
  ] });
  assert.equal(history.undoCount, 1);
  history.undo();
  assert.equal(history.state.project.sequences[0].tracks[0].clips.length, 0);
});

test("new edits invalidate redo and history is bounded", () => {
  const { state } = fixture();
  const history = new EditorHistory(state, { limit: 2 });
  history.execute({ type: "insert-clip", trackId: "video-track", clip: clip("a") });
  history.execute({ type: "insert-clip", trackId: "video-track", clip: clip("b", 100) });
  history.undo();
  assert.equal(history.canRedo, true);
  history.execute({ type: "insert-clip", trackId: "video-track", clip: clip("c", 200) });
  assert.equal(history.canRedo, false);
  history.undo();
  history.undo();
  assert.equal(history.canUndo, false);
});

test("rejects invalid edits and respects track locks", () => {
  const { state } = fixture();
  const history = new EditorHistory(state);
  assert.throws(() => history.execute({ type: "insert-clip", trackId: "video-track", clip: clip("bad", -1) }), /non-negative/);
  history.state.project.sequences[0].tracks[0].locked = true;
  assert.throws(() => history.execute({ type: "insert-clip", trackId: "video-track", clip: clip() }), /locked/);
});

test("failed commands leave the original state and history untouched", () => {
  const { state } = fixture();
  const history = new EditorHistory(state);
  assert.throws(() => history.execute({ type: "move-clip", trackId: "video-track", clipId: "missing", timelineStartFrame: 5 }));
  assert.equal(history.state.revision, 0);
  assert.equal(history.undoCount, 0);
});


test("adds and deletes empty tracks with undo and redo", () => {
  const { state } = fixture();
  const history = new EditorHistory(state);
  history.execute({ type: "add-track", trackType: "video", trackId: "video-2", name: "V2" });
  assert.equal(history.state.project.sequences[0].tracks.length, 4);
  history.undo();
  assert.equal(history.state.project.sequences[0].tracks.length, 3);
  history.redo();
  assert.equal(history.state.project.sequences[0].tracks[3].id, "video-2");
  history.execute({ type: "delete-track", trackId: "video-2" });
  assert.equal(history.state.project.sequences[0].tracks.length, 3);
  history.undo();
  assert.equal(history.state.project.sequences[0].tracks[3].name, "V2");
});

test("moves clips between compatible tracks and reverses the move", () => {
  const { state } = fixture();
  const history = new EditorHistory(state);
  history.execute({ type: "insert-clip", trackId: "video-track", clip: clip("cross-track") });
  history.execute({ type: "add-track", trackType: "video", trackId: "video-2", name: "V2" });
  history.execute({
    type: "move-clip-to-track", trackId: "video-track", targetTrackId: "video-2",
    clipId: "cross-track", timelineStartFrame: 40,
  });
  const tracks = history.state.project.sequences[0].tracks;
  assert.equal(tracks.find(item => item.id === "video-track").clips.length, 0);
  assert.equal(tracks.find(item => item.id === "video-2").clips[0].timelineStartFrame, 40);
  history.undo();
  assert.equal(tracks === history.state.project.sequences[0].tracks, false);
  assert.equal(history.state.project.sequences[0].tracks.find(item => item.id === "video-track").clips[0].timelineStartFrame, 0);
});

test("rejects deleting non-empty tracks and moving clips across track types", () => {
  const { state } = fixture();
  const history = new EditorHistory(state);
  history.execute({ type: "insert-clip", trackId: "video-track", clip: clip() });
  history.execute({ type: "add-track", trackType: "audio", trackId: "audio-2", name: "A2" });
  assert.throws(() => history.execute({ type: "delete-track", trackId: "video-track" }), /Only empty tracks/);
  assert.throws(() => history.execute({
    type: "move-clip-to-track", trackId: "video-track", targetTrackId: "audio-2", clipId: "clip-1",
  }), /same type/);
});


test("moves a multi-selection by one frame delta and preserves linked companions with undo/redo", () => {
  const { state } = fixture();
  const audio = state.project.sequences[0].tracks.find(item => item.type === "audio");
  audio.id = "audio-track";
  const history = new EditorHistory(state);
  history.execute({ type: "insert-clip", trackId: "video-track", clip: { ...clip("video-linked", 10, 30), linkedGroupId: "move-pair" } });
  history.execute({ type: "insert-clip", trackId: "audio-track", clip: { ...clip("audio-linked", 10, 30), linkedGroupId: "move-pair" } });
  history.execute({ type: "insert-clip", trackId: "video-track", clip: clip("video-second", 80, 20) });
  history.execute({ type: "move-clips", deltaFrames: 15, clips: [
    { trackId: "video-track", clipId: "video-linked" },
    { trackId: "video-track", clipId: "video-second" },
  ] });
  let tracks = history.state.project.sequences[0].tracks;
  assert.equal(tracks.find(item => item.id === "video-track").clips.find(item => item.id === "video-linked").timelineStartFrame, 25);
  assert.equal(tracks.find(item => item.id === "audio-track").clips.find(item => item.id === "audio-linked").timelineStartFrame, 25);
  assert.equal(tracks.find(item => item.id === "video-track").clips.find(item => item.id === "video-second").timelineStartFrame, 95);
  history.undo();
  tracks = history.state.project.sequences[0].tracks;
  assert.equal(tracks.find(item => item.id === "video-track").clips.find(item => item.id === "video-linked").timelineStartFrame, 10);
  assert.equal(tracks.find(item => item.id === "audio-track").clips.find(item => item.id === "audio-linked").timelineStartFrame, 10);
  history.redo();
  assert.equal(history.state.project.sequences[0].tracks.find(item => item.id === "audio-track").clips[0].timelineStartFrame, 25);
});

test("multi-clip move aborts atomically when a linked companion track is locked", () => {
  const { state } = fixture();
  const audio = state.project.sequences[0].tracks.find(item => item.type === "audio");
  audio.id = "audio-track";
  const history = new EditorHistory(state);
  history.execute({ type: "insert-clip", trackId: "video-track", clip: { ...clip("video-linked", 10, 30), linkedGroupId: "move-pair" } });
  history.execute({ type: "insert-clip", trackId: "audio-track", clip: { ...clip("audio-linked", 10, 30), linkedGroupId: "move-pair" } });
  history.state.project.sequences[0].tracks.find(item => item.id === "audio-track").locked = true;
  assert.throws(() => history.execute({ type: "move-clips", deltaFrames: 15, clips: [
    { trackId: "video-track", clipId: "video-linked" },
  ] }), /locked/);
  assert.equal(history.state.project.sequences[0].tracks.find(item => item.id === "video-track").clips[0].timelineStartFrame, 10);
});

test("ripple delete closes the gap on the target track and undo restores exact positions", () => {
  const { state } = fixture();
  const history = new EditorHistory(state);
  history.execute({ type: "insert-clip", trackId: "video-track", clip: clip("before", 0, 20) });
  history.execute({ type: "insert-clip", trackId: "video-track", clip: clip("remove", 20, 30) });
  history.execute({ type: "insert-clip", trackId: "video-track", clip: clip("after", 50, 40) });
  history.execute({ type: "ripple-delete", trackId: "video-track", clipId: "remove" });
  assert.deepEqual(history.state.project.sequences[0].tracks[0].clips.map(item => [item.id, item.timelineStartFrame]), [["before",0],["after",20]]);
  history.undo();
  assert.deepEqual(history.state.project.sequences[0].tracks[0].clips.map(item => [item.id, item.timelineStartFrame]), [["before",0],["remove",20],["after",50]]);
  history.redo();
  assert.deepEqual(history.state.project.sequences[0].tracks[0].clips.map(item => [item.id, item.timelineStartFrame]), [["before",0],["after",20]]);
});

test("ripple delete removes linked A/V companions and ripples both tracks atomically", () => {
  const { state } = fixture();
  const sequence = state.project.sequences[0];
  const audio = sequence.tracks.find(item => item.type === "audio");
  audio.id = "audio-track";
  const history = new EditorHistory(state);
  history.execute({ type: "insert-clip", trackId: "video-track", clip: { ...clip("video-linked",10,20), linkedGroupId:"pair-1" } });
  history.execute({ type: "insert-clip", trackId: "audio-track", clip: { ...clip("audio-linked",10,20), linkedGroupId:"pair-1" } });
  history.execute({ type: "insert-clip", trackId: "video-track", clip: clip("video-next",30,10) });
  history.execute({ type: "insert-clip", trackId: "audio-track", clip: clip("audio-next",30,10) });
  history.execute({ type: "ripple-delete", trackId: "video-track", clipId: "video-linked" });
  let tracks = history.state.project.sequences[0].tracks;
  assert.equal(tracks.find(item => item.id === "video-track").clips[0].timelineStartFrame,10);
  assert.equal(tracks.find(item => item.id === "audio-track").clips[0].timelineStartFrame,10);
  assert.equal(tracks.find(item => item.id === "video-track").clips.some(item=>item.id==="video-linked"),false);
  assert.equal(tracks.find(item => item.id === "audio-track").clips.some(item=>item.id==="audio-linked"),false);
  history.undo();
  tracks = history.state.project.sequences[0].tracks;
  assert.equal(tracks.find(item => item.id === "audio-track").clips.some(item=>item.id==="audio-linked"),true);
});

test("ripple propagation keeps downstream linked groups synchronized across untouched tracks", () => {
  const { state } = fixture();
  const sequence = state.project.sequences[0];
  const audio = sequence.tracks.find(item => item.type === "audio");
  audio.id = "audio-track";
  const history = new EditorHistory(state);
  history.execute({ type: "insert-clip", trackId: "video-track", clip: clip("remove", 10, 10) });
  history.execute({ type: "insert-clip", trackId: "video-track", clip: { ...clip("video-downstream", 40, 20), linkedGroupId: "downstream-pair" } });
  history.execute({ type: "insert-clip", trackId: "audio-track", clip: { ...clip("audio-downstream", 40, 20), linkedGroupId: "downstream-pair" } });
  history.execute({ type: "ripple-delete", trackId: "video-track", clipId: "remove" });
  let tracks = history.state.project.sequences[0].tracks;
  assert.equal(tracks.find(item => item.id === "video-track").clips[0].timelineStartFrame, 30);
  assert.equal(tracks.find(item => item.id === "audio-track").clips[0].timelineStartFrame, 30);
  history.undo();
  tracks = history.state.project.sequences[0].tracks;
  assert.equal(tracks.find(item => item.id === "video-track").clips.find(item => item.id === "video-downstream").timelineStartFrame, 40);
  assert.equal(tracks.find(item => item.id === "audio-track").clips.find(item => item.id === "audio-downstream").timelineStartFrame, 40);
  history.redo();
  assert.equal(history.state.project.sequences[0].tracks.find(item => item.id === "audio-track").clips[0].timelineStartFrame, 30);
});

test("ripple propagation refuses a locked downstream linked companion atomically", () => {
  const { state } = fixture();
  const sequence = state.project.sequences[0];
  const audio = sequence.tracks.find(item => item.type === "audio");
  audio.id = "audio-track";
  const history = new EditorHistory(state);
  history.execute({ type: "insert-clip", trackId: "video-track", clip: clip("remove", 10, 10) });
  history.execute({ type: "insert-clip", trackId: "video-track", clip: { ...clip("video-downstream", 40, 20), linkedGroupId: "downstream-pair" } });
  history.execute({ type: "insert-clip", trackId: "audio-track", clip: { ...clip("audio-downstream", 40, 20), linkedGroupId: "downstream-pair" } });
  history.state.project.sequences[0].tracks.find(item => item.id === "audio-track").locked = true;
  assert.throws(() => history.execute({ type: "ripple-delete", trackId: "video-track", clipId: "remove" }), /locked/);
  const tracks = history.state.project.sequences[0].tracks;
  assert.equal(tracks.find(item => item.id === "video-track").clips.find(item => item.id === "video-downstream").timelineStartFrame, 40);
  assert.equal(tracks.find(item => item.id === "video-track").clips.some(item => item.id === "remove"), true);
});

test("ripple delete refuses to modify linked locked or disabled tracks", () => {
  const { state } = fixture();
  const audio = state.project.sequences[0].tracks.find(item => item.type === "audio");
  audio.id = "audio-track";
  const history = new EditorHistory(state);
  history.execute({ type: "insert-clip", trackId: "video-track", clip: { ...clip("video-linked",0,20), linkedGroupId:"pair" } });
  history.execute({ type: "insert-clip", trackId: "audio-track", clip: { ...clip("audio-linked",0,20), linkedGroupId:"pair" } });
  history.state.project.sequences[0].tracks.find(item => item.id === "audio-track").locked = true;
  assert.throws(() => history.execute({ type: "ripple-delete", trackId: "video-track", clipId: "video-linked" }), /locked/);
  assert.equal(history.state.project.sequences[0].tracks.find(item=>item.id==="video-track").clips.length,1);
});

test("roll edit moves the cut while preserving the total occupied duration", () => {
  const { state } = fixture();
  const history = new EditorHistory(state);
  history.execute({ type: "insert-clip", trackId: "video-track", clip: clip("left",0,50) });
  history.execute({ type: "insert-clip", trackId: "video-track", clip: clip("right",50,50) });
  history.execute({ type: "roll-edit", trackId: "video-track", leftClipId:"left", rightClipId:"right", deltaFrames:10 });
  const clips=history.state.project.sequences[0].tracks[0].clips;
  assert.deepEqual(clips.map(item=>[item.id,item.timelineStartFrame,item.durationFrames,item.sourceOutFrame,item.sourceInFrame]),[
    ["left",0,60,60,0],["right",60,40,50,10]
  ]);
  history.undo();
  assert.deepEqual(history.state.project.sequences[0].tracks[0].clips.map(item=>[item.id,item.timelineStartFrame,item.durationFrames]),[["left",0,50],["right",50,50]]);
  history.redo();
  assert.equal(history.state.project.sequences[0].tracks[0].clips[1].timelineStartFrame,60);
});

test("Slip Edit shifts retimed source curves and linked audio without moving timeline clips", () => {
  const { state } = fixture();
  const sequence = state.project.sequences[0];
  const audio = sequence.tracks.find(item => item.type === "audio");
  audio.id = "audio-track";
  const history = new EditorHistory(state);
  history.execute({ type: "insert-clip", trackId: "video-track", clip: {
    ...clip("slip-video", 20, 40), sourceInFrame: 10, sourceOutFrame: 50, linkedGroupId: "slip-av",
    timeRemap: [
      { timelineFrame: 0, sourceFrame: 10, interpolation: "bezier",
        outTangent: { timelineFrame: 12, sourceFrame: 18 } },
      { timelineFrame: 40, sourceFrame: 50,
        inTangent: { timelineFrame: 28, sourceFrame: 42 } },
    ],
  } });
  history.execute({ type: "insert-clip", trackId: "audio-track", clip: {
    ...clip("slip-audio", 20, 40), sourceInFrame: 100, sourceOutFrame: 140, linkedGroupId: "slip-av",
  } });
  const before = structuredClone(history.state.project.sequences[0].tracks);
  history.execute({ type: "slip-clip", trackId: "video-track", clipId: "slip-video", deltaFrames: 7 });
  const tracks = history.state.project.sequences[0].tracks;
  const video = tracks.find(item => item.id === "video-track").clips[0];
  const audioClip = tracks.find(item => item.id === "audio-track").clips[0];
  assert.equal(video.timelineStartFrame, 20);
  assert.equal(video.durationFrames, 40);
  assert.equal(video.sourceInFrame, 17);
  assert.equal(video.sourceOutFrame, 57);
  assert.equal(video.timeRemap[0].outTangent.sourceFrame, 25);
  assert.equal(video.timeRemap[1].inTangent.sourceFrame, 49);
  assert.ok(Math.abs(evaluateClipSourceFrame(video, 20) - 37) < 1e-6);
  assert.equal(audioClip.timelineStartFrame, 20);
  assert.equal(audioClip.durationFrames, 40);
  assert.equal(audioClip.sourceInFrame, 107);
  assert.equal(audioClip.sourceOutFrame, 147);
  history.undo();
  assert.deepEqual(history.state.project.sequences[0].tracks, before);
  history.redo();
  assert.equal(history.state.project.sequences[0].tracks.find(item => item.id === "audio-track").clips[0].sourceInFrame, 107);
});

test("Slip Edit rejects negative source bounds atomically", () => {
  const { state } = fixture();
  const history = new EditorHistory(state);
  history.execute({ type: "insert-clip", trackId: "video-track", clip: clip("slip-boundary", 0, 20) });
  const before = structuredClone(history.state.project.sequences[0].tracks[0].clips[0]);
  assert.throws(() => history.execute({
    type: "slip-clip", trackId: "video-track", clipId: "slip-boundary", deltaFrames: -1,
  }), /available source range/);
  assert.deepEqual(history.state.project.sequences[0].tracks[0].clips[0], before);
});

test("Trim Edit crops linear retiming and restores full state through undo/redo", () => {
  const { state } = fixture();
  const history = new EditorHistory(state);
  history.execute({ type: "insert-clip", trackId: "video-track", clip: {
    ...clip("trim-retimed", 20, 50), sourceOutFrame: 40,
    timeRemap: [
      { timelineFrame: 0, sourceFrame: 0, interpolation: "linear" },
      { timelineFrame: 50, sourceFrame: 40 },
    ],
  } });
  const before = structuredClone(history.state.project.sequences[0].tracks[0].clips[0]);
  history.execute({ type: "trim-clip", trackId: "video-track", clipId: "trim-retimed", sourceInFrame: 8, sourceOutFrame: 32 });
  let trimmed = history.state.project.sequences[0].tracks[0].clips[0];
  assert.equal(trimmed.timelineStartFrame, 30);
  assert.equal(trimmed.durationFrames, 30);
  assert.deepEqual(trimmed.timeRemap, [
    { timelineFrame: 0, sourceFrame: 8, interpolation: "linear" },
    { timelineFrame: 30, sourceFrame: 32, interpolation: "linear" },
  ]);
  history.undo();
  assert.deepEqual(history.state.project.sequences[0].tracks[0].clips[0], before);
  history.redo();
  trimmed = history.state.project.sequences[0].tracks[0].clips[0];
  assert.equal(trimmed.timelineStartFrame, 30);
  assert.equal(trimmed.durationFrames, 30);
});

test("Trim Edit preserves Bézier mapping in the retained section", () => {
  const { state } = fixture();
  const history = new EditorHistory(state);
  history.execute({ type: "insert-clip", trackId: "video-track", clip: {
    ...clip("trim-bezier", 0, 60), sourceOutFrame: 48,
    timeRemap: [
      { timelineFrame: 0, sourceFrame: 0, interpolation: "bezier",
        outTangent: { timelineFrame: 12, sourceFrame: 4 } },
      { timelineFrame: 60, sourceFrame: 48,
        inTangent: { timelineFrame: 48, sourceFrame: 40 } },
    ],
  } });
  const before = history.state.project.sequences[0].tracks[0].clips[0];
  const startSource = Math.ceil(evaluateClipSourceFrame(before, 10));
  const endSource = Math.ceil(evaluateClipSourceFrame(before, 40));
  let startOffset = 0, endOffset = 0;
  while (startOffset < before.durationFrames && evaluateClipSourceFrame(before, startOffset) < startSource) startOffset++;
  while (endOffset < before.durationFrames && evaluateClipSourceFrame(before, endOffset) < endSource) endOffset++;
  const retained = Array.from({ length: endOffset - startOffset + 1 }, (_, i) =>
    evaluateClipSourceFrame(before, i + startOffset));
  history.execute({ type: "trim-clip", trackId: "video-track", clipId: "trim-bezier",
    sourceInFrame: startSource, sourceOutFrame: endSource });
  const trimmed = history.state.project.sequences[0].tracks[0].clips[0];
  assert.equal(trimmed.timelineStartFrame, startOffset);
  assert.equal(trimmed.durationFrames, endOffset - startOffset);
  for (let frame = 0; frame <= trimmed.durationFrames; frame++) {
    assert.ok(Math.abs(evaluateClipSourceFrame(trimmed, frame) - retained[frame]) < 1e-6);
  }
  assert.deepEqual(validateClipTimeRemap(trimmed), []);
});

test("Roll Edit keeps source ranges valid at frozen retiming boundaries", () => {
  const first = fixture();
  const rightHistory = new EditorHistory(first.state);
  rightHistory.execute({ type: "insert-clip", trackId: "video-track", clip: clip("left", 0, 50) });
  rightHistory.execute({ type: "insert-clip", trackId: "video-track", clip: {
    ...clip("right", 50, 50), sourceInFrame: 0, sourceOutFrame: 50,
    timeRemap: [
      { timelineFrame: 0, sourceFrame: 50, interpolation: "linear" },
      { timelineFrame: 50, sourceFrame: 50 },
    ],
  } });
  rightHistory.execute({ type: "roll-edit", trackId: "video-track", leftClipId: "left", rightClipId: "right", deltaFrames: 10 });
  const right = rightHistory.state.project.sequences[0].tracks[0].clips.find(item => item.id === "right");
  assert.equal(right.sourceInFrame, 49);
  assert.equal(right.sourceOutFrame, 50);
  assert.equal(right.timeRemap[0].sourceFrame, 50);

  const second = fixture();
  const leftHistory = new EditorHistory(second.state);
  leftHistory.execute({ type: "insert-clip", trackId: "video-track", clip: {
    ...clip("left", 0, 50), sourceInFrame: 0, sourceOutFrame: 50,
    timeRemap: [
      { timelineFrame: 0, sourceFrame: 0, interpolation: "linear" },
      { timelineFrame: 50, sourceFrame: 0 },
    ],
  } });
  leftHistory.execute({ type: "insert-clip", trackId: "video-track", clip: {
    ...clip("right", 50, 50), sourceInFrame: 10, sourceOutFrame: 60,
  } });
  leftHistory.execute({ type: "roll-edit", trackId: "video-track", leftClipId: "left", rightClipId: "right", deltaFrames: -10 });
  const left = leftHistory.state.project.sequences[0].tracks[0].clips.find(item => item.id === "left");
  assert.equal(left.sourceOutFrame, 1);
  assert.equal(left.timeRemap.at(-1).sourceFrame, 0);
});

test("Roll Edit synchronizes retimed video and normal audio linked companions", () => {
  const { state } = fixture();
  const sequence = state.project.sequences[0];
  const audio = sequence.tracks.find(item => item.type === "audio");
  audio.id = "audio-track";
  const history = new EditorHistory(state);
  history.execute({ type: "insert-clip", trackId: "video-track", clip: {
    ...clip("left-video", 0, 50), sourceOutFrame: 40, linkedGroupId: "left-av",
    timeRemap: [
      { timelineFrame: 0, sourceFrame: 0, interpolation: "linear" },
      { timelineFrame: 50, sourceFrame: 40 },
    ],
  } });
  history.execute({ type: "insert-clip", trackId: "video-track", clip: {
    ...clip("right-video", 50, 50), sourceInFrame: 100, sourceOutFrame: 150, linkedGroupId: "right-av",
    timeRemap: [
      { timelineFrame: 0, sourceFrame: 100, interpolation: "linear" },
      { timelineFrame: 50, sourceFrame: 150 },
    ],
  } });
  history.execute({ type: "insert-clip", trackId: "audio-track", clip: {
    ...clip("left-audio", 0, 50), linkedGroupId: "left-av",
  } });
  history.execute({ type: "insert-clip", trackId: "audio-track", clip: {
    ...clip("right-audio", 50, 50), linkedGroupId: "right-av",
  } });
  const before = structuredClone(history.state.project.sequences[0].tracks);
  history.execute({ type: "roll-edit", trackId: "video-track", leftClipId: "left-video", rightClipId: "right-video", deltaFrames: 10 });
  const tracks = history.state.project.sequences[0].tracks;
  const video = tracks.find(item => item.id === "video-track").clips;
  const audioClips = tracks.find(item => item.id === "audio-track").clips;
  assert.equal(video.find(item => item.id === "left-video").timeRemap.at(-1).sourceFrame, 48);
  assert.equal(audioClips.find(item => item.id === "left-audio").durationFrames, 60);
  assert.equal(audioClips.find(item => item.id === "right-audio").sourceInFrame, 10);
  history.undo();
  assert.deepEqual(history.state.project.sequences[0].tracks, before);
  history.redo();
  assert.equal(history.state.project.sequences[0].tracks.find(item => item.id === "video-track").clips[1].sourceInFrame, 110);
});

test("Roll Edit preserves retiming curves when moving the cut later", () => {
  const { state } = fixture();
  const history = new EditorHistory(state);
  history.execute({ type: "insert-clip", trackId: "video-track", clip: {
    ...clip("left", 0, 50),
    sourceOutFrame: 40,
    timeRemap: [
      { timelineFrame: 0, sourceFrame: 0, interpolation: "linear" },
      { timelineFrame: 50, sourceFrame: 40 },
    ],
  } });
  history.execute({ type: "insert-clip", trackId: "video-track", clip: {
    ...clip("right", 50, 50),
    sourceInFrame: 100, sourceOutFrame: 150,
    timeRemap: [
      { timelineFrame: 0, sourceFrame: 100, interpolation: "linear" },
      { timelineFrame: 50, sourceFrame: 150 },
    ],
  } });
  const before = structuredClone(history.state.project.sequences[0].tracks[0].clips);
  history.execute({ type: "roll-edit", trackId: "video-track", leftClipId: "left", rightClipId: "right", deltaFrames: 10 });
  let [left, right] = history.state.project.sequences[0].tracks[0].clips;
  assert.equal(left.durationFrames, 60);
  assert.equal(left.timeRemap.at(-1).sourceFrame, 48);
  assert.equal(right.timelineStartFrame, 60);
  assert.equal(right.durationFrames, 40);
  assert.equal(right.sourceInFrame, 110);
  assert.equal(evaluateClipSourceFrame(right, 0), 110);
  assert.equal(evaluateClipSourceFrame(right, 40), 150);
  for (let frame = 0; frame <= 50; frame++) {
    assert.ok(Math.abs(evaluateClipSourceFrame(left, frame) - frame * 0.8) < 1e-6);
  }
  history.undo();
  assert.deepEqual(history.state.project.sequences[0].tracks[0].clips, before);
  history.redo();
  [left, right] = history.state.project.sequences[0].tracks[0].clips;
  assert.equal(left.timeRemap.at(-1).sourceFrame, 48);
  assert.equal(right.timeRemap[0].sourceFrame, 110);
});

test("Roll Edit preserves retiming curves when moving the cut earlier", () => {
  const { state } = fixture();
  const history = new EditorHistory(state);
  history.execute({ type: "insert-clip", trackId: "video-track", clip: {
    ...clip("left", 0, 50), sourceOutFrame: 40,
    timeRemap: [
      { timelineFrame: 0, sourceFrame: 0, interpolation: "linear" },
      { timelineFrame: 50, sourceFrame: 40 },
    ],
  } });
  history.execute({ type: "insert-clip", trackId: "video-track", clip: {
    ...clip("right", 50, 50), sourceInFrame: 100, sourceOutFrame: 140,
    timeRemap: [
      { timelineFrame: 0, sourceFrame: 100, interpolation: "linear" },
      { timelineFrame: 50, sourceFrame: 140 },
    ],
  } });
  const before = structuredClone(history.state.project.sequences[0].tracks[0].clips);
  history.execute({ type: "roll-edit", trackId: "video-track", leftClipId: "left", rightClipId: "right", deltaFrames: -10 });
  const [left, right] = history.state.project.sequences[0].tracks[0].clips;
  assert.equal(left.durationFrames, 40);
  assert.equal(left.timeRemap.at(-1).sourceFrame, 32);
  assert.equal(right.timelineStartFrame, 40);
  assert.equal(right.durationFrames, 60);
  assert.equal(right.sourceInFrame, 92);
  assert.equal(evaluateClipSourceFrame(right, 0), 92);
  assert.equal(evaluateClipSourceFrame(right, 10), 100);
  history.undo();
  assert.deepEqual(history.state.project.sequences[0].tracks[0].clips, before);
  history.redo();
  assert.equal(history.state.project.sequences[0].tracks[1]?.clips?.[0]?.sourceInFrame ?? history.state.project.sequences[0].tracks[0].clips[1].sourceInFrame, 92);
});

test("roll edit shifts right-clip automation frames with the source trim", () => {
  const { state } = fixture();
  const history = new EditorHistory(state);
  history.execute({ type: "insert-clip", trackId: "video-track", clip: clip("left",0,50) });
  history.execute({ type: "insert-clip", trackId: "video-track", clip: { ...clip("right",50,50), automationGain:[{frame:0,value:1},{frame:20,value:2},{frame:40,value:1}] } });
  history.execute({ type: "roll-edit", trackId:"video-track", leftClipId:"left", rightClipId:"right", deltaFrames:10 });
  assert.deepEqual(history.state.project.sequences[0].tracks[0].clips[1].automationGain,[{frame:10,value:2},{frame:30,value:1}]);
  history.undo();
  assert.deepEqual(history.state.project.sequences[0].tracks[0].clips[1].automationGain,[{frame:0,value:1},{frame:20,value:2},{frame:40,value:1}]);
});

test("Roll Edit synchronizes linked adjacent pairs across video and audio tracks", () => {
  const { state } = fixture();
  const audio = state.project.sequences[0].tracks.find(item => item.type === "audio");
  audio.id = "audio-track";
  const history = new EditorHistory(state);
  for (const trackId of ["video-track", "audio-track"]) {
    const suffix = trackId === "video-track" ? "v" : "a";
    history.execute({ type: "insert-clip", trackId, clip: { ...clip("left-" + suffix, 0, 50), linkedGroupId: "left-pair" } });
    history.execute({ type: "insert-clip", trackId, clip: { ...clip("right-" + suffix, 50, 50), linkedGroupId: "right-pair" } });
  }
  history.execute({ type: "roll-edit", trackId: "video-track", leftClipId: "left-v", rightClipId: "right-v", deltaFrames: 10 });
  let tracks = history.state.project.sequences[0].tracks;
  for (const trackId of ["video-track", "audio-track"]) {
    const clips = tracks.find(item => item.id === trackId).clips;
    const left = clips.find(item => item.id.startsWith("left-"));
    const right = clips.find(item => item.id.startsWith("right-"));
    assert.deepEqual([left.durationFrames, left.sourceOutFrame, right.timelineStartFrame, right.durationFrames, right.sourceInFrame], [60, 60, 60, 40, 10]);
  }
  history.undo();
  tracks = history.state.project.sequences[0].tracks;
  assert.deepEqual(tracks.find(item => item.id === "audio-track").clips.map(item => [item.timelineStartFrame, item.durationFrames, item.sourceInFrame, item.sourceOutFrame]), [[0,50,0,50],[50,50,0,50]]);
  history.redo();
  assert.equal(history.state.project.sequences[0].tracks.find(item => item.id === "audio-track").clips[1].sourceInFrame, 10);
});

test("linked Roll Edit aborts atomically when a companion track is locked", () => {
  const { state } = fixture();
  const audio = state.project.sequences[0].tracks.find(item => item.type === "audio");
  audio.id = "audio-track";
  const history = new EditorHistory(state);
  for (const trackId of ["video-track", "audio-track"]) {
    const suffix = trackId === "video-track" ? "v" : "a";
    history.execute({ type: "insert-clip", trackId, clip: { ...clip("left-" + suffix, 0, 50), linkedGroupId: "left-pair" } });
    history.execute({ type: "insert-clip", trackId, clip: { ...clip("right-" + suffix, 50, 50), linkedGroupId: "right-pair" } });
  }
  history.state.project.sequences[0].tracks.find(item => item.id === "audio-track").locked = true;
  assert.throws(() => history.execute({ type: "roll-edit", trackId: "video-track", leftClipId: "left-v", rightClipId: "right-v", deltaFrames: 10 }), /locked/);
  assert.equal(history.state.project.sequences[0].tracks.find(item => item.id === "video-track").clips[0].durationFrames, 50);
});

test("roll edit rejects non-adjacent clips, exhausted durations and locked tracks", () => {
  const { state } = fixture();
  const history = new EditorHistory(state);
  history.execute({ type: "insert-clip", trackId: "video-track", clip: clip("left",0,50) });
  history.execute({ type: "insert-clip", trackId: "video-track", clip: clip("right",50,50) });
  assert.throws(()=>history.execute({type:"roll-edit",trackId:"video-track",leftClipId:"left",rightClipId:"right",deltaFrames:50}),/at least one frame/);
  assert.throws(()=>history.execute({type:"roll-edit",trackId:"video-track",leftClipId:"right",rightClipId:"left",deltaFrames:1}),/adjacent/);
  history.state.project.sequences[0].tracks[0].locked=true;
  assert.throws(()=>history.execute({type:"roll-edit",trackId:"video-track",leftClipId:"left",rightClipId:"right",deltaFrames:1}),/locked/);
});


test("reorders tracks and restores the exact order through undo and redo", () => {
  const { state } = fixture();
  const history = new EditorHistory(state);
  const sequence = history.state.project.sequences[0];
  const before = sequence.tracks.map(track => track.id);
  history.execute({ type: "reorder-track", trackId: before[0], toIndex: 2 });
  assert.deepEqual(history.state.project.sequences[0].tracks.map(track => track.id), [before[1], before[2], before[0]]);
  history.undo();
  assert.deepEqual(history.state.project.sequences[0].tracks.map(track => track.id), before);
  history.redo();
  assert.deepEqual(history.state.project.sequences[0].tracks.map(track => track.id), [before[1], before[2], before[0]]);
});

test("links and unlinks aligned audio/video clips with reversible group metadata", () => {
  const { state } = fixture();
  const sequence = state.project.sequences[0];
  const audio = sequence.tracks.find(track => track.type === "audio");
  audio.id = "audio-track";
  const history = new EditorHistory(state);
  history.execute({ type: "insert-clip", trackId: "video-track", clip: clip("video", 20, 40) });
  history.execute({ type: "insert-clip", trackId: "audio-track", clip: clip("audio", 20, 40) });
  history.execute({ type: "link-clips", linkedGroupId: "av-pair", clips: [
    { trackId: "video-track", clipId: "video" }, { trackId: "audio-track", clipId: "audio" },
  ] });
  assert.equal(history.state.project.sequences[0].tracks[0].clips[0].linkedGroupId, "av-pair");
  history.undo();
  assert.equal(history.state.project.sequences[0].tracks[0].clips[0].linkedGroupId, undefined);
  history.redo();
  history.execute({ type: "unlink-clips", linkedGroupId: "av-pair" });
  assert.equal(history.state.project.sequences[0].tracks[1].clips[0].linkedGroupId, undefined);
  history.undo();
  assert.equal(history.state.project.sequences[0].tracks[1].clips[0].linkedGroupId, "av-pair");
});

test("moving a linked clip synchronizes every companion and undo restores all positions", () => {
  const { state } = fixture();
  const sequence = state.project.sequences[0];
  const audio = sequence.tracks.find(track => track.type === "audio");
  audio.id = "audio-track";
  const history = new EditorHistory(state);
  history.execute({ type: "insert-clip", trackId: "video-track", clip: { ...clip("video", 10, 30), linkedGroupId: "sync" } });
  history.execute({ type: "insert-clip", trackId: "audio-track", clip: { ...clip("audio", 10, 30), linkedGroupId: "sync" } });
  history.execute({ type: "move-clip", trackId: "video-track", clipId: "video", timelineStartFrame: 75 });
  assert.equal(history.state.project.sequences[0].tracks[0].clips[0].timelineStartFrame, 75);
  assert.equal(history.state.project.sequences[0].tracks[1].clips[0].timelineStartFrame, 75);
  history.undo();
  assert.equal(history.state.project.sequences[0].tracks[0].clips[0].timelineStartFrame, 10);
  assert.equal(history.state.project.sequences[0].tracks[1].clips[0].timelineStartFrame, 10);
});

test("linked moves fail atomically when any companion track is locked", () => {
  const { state } = fixture();
  const sequence = state.project.sequences[0];
  const audio = sequence.tracks.find(track => track.type === "audio");
  audio.id = "audio-track";
  const history = new EditorHistory(state);
  history.execute({ type: "insert-clip", trackId: "video-track", clip: { ...clip("video", 10, 30), linkedGroupId: "sync" } });
  history.execute({ type: "insert-clip", trackId: "audio-track", clip: { ...clip("audio", 10, 30), linkedGroupId: "sync" } });
  history.state.project.sequences[0].tracks.find(track => track.id === "audio-track").locked = true;
  assert.throws(() => history.execute({ type: "move-clip", trackId: "video-track", clipId: "video", timelineStartFrame: 80 }), /locked/);
  assert.equal(history.state.project.sequences[0].tracks.find(track => track.id === "video-track").clips[0].timelineStartFrame, 10);
});


test("moving one linked clip to a compatible track preserves group sync and reversible membership", () => {
  const { state } = fixture();
  const sequence = state.project.sequences[0];
  const audio = sequence.tracks.find(track => track.type === "audio");
  audio.id = "audio-track";
  const extraVideo = { ...sequence.tracks.find(track => track.type === "video"), id: "video-track-2", name: "V2", clips: [] };
  sequence.tracks.push(extraVideo);
  const history = new EditorHistory(state);
  history.execute({ type: "insert-clip", trackId: "video-track", clip: { ...clip("video", 10, 30), linkedGroupId: "sync" } });
  history.execute({ type: "insert-clip", trackId: "audio-track", clip: { ...clip("audio", 10, 30), linkedGroupId: "sync" } });
  history.execute({ type: "move-clip-to-track", trackId: "video-track", targetTrackId: "video-track-2", clipId: "video", timelineStartFrame: 60 });
  let tracks = history.state.project.sequences[0].tracks;
  assert.equal(tracks.find(track => track.id === "video-track").clips.length, 0);
  assert.equal(tracks.find(track => track.id === "video-track-2").clips[0].timelineStartFrame, 60);
  assert.equal(tracks.find(track => track.id === "audio-track").clips[0].timelineStartFrame, 60);
  history.undo();
  tracks = history.state.project.sequences[0].tracks;
  assert.equal(tracks.find(track => track.id === "video-track").clips[0].timelineStartFrame, 10);
  assert.equal(tracks.find(track => track.id === "video-track-2").clips.length, 0);
  assert.equal(tracks.find(track => track.id === "audio-track").clips[0].timelineStartFrame, 10);
  history.redo();
  tracks = history.state.project.sequences[0].tracks;
  assert.equal(tracks.find(track => track.id === "video-track-2").clips[0].timelineStartFrame, 60);
});

test("linking refuses an existing group id and clips with mismatched ranges", () => {
  const { state } = fixture();
  const audio = state.project.sequences[0].tracks.find(track => track.type === "audio");
  audio.id = "audio-track";
  const history = new EditorHistory(state);
  history.execute({ type: "insert-clip", trackId: "video-track", clip: { ...clip("v1", 0, 20), linkedGroupId: "existing" } });
  history.execute({ type: "insert-clip", trackId: "audio-track", clip: clip("a1", 0, 20) });
  assert.throws(() => history.execute({ type: "link-clips", linkedGroupId: "existing", clips: [
    { trackId: "video-track", clipId: "v1" }, { trackId: "audio-track", clipId: "a1" },
  ] }), /already exists/);
  assert.throws(() => history.execute({ type: "link-clips", linkedGroupId: "new", clips: [
    { trackId: "video-track", clipId: "v1" }, { trackId: "audio-track", clipId: "a1" },
  ] }), /already belongs/);
});


test("retiming command rejects curves beyond the clip source range atomically", () => {
  const { state } = fixture();
  const history = new EditorHistory(state);
  history.execute({ type: "insert-clip", trackId: "video-track", clip: clip("bounded-retime", 0, 40) });
  assert.throws(() => history.execute({
    type: "set-clip-retiming", trackId: "video-track", clipId: "bounded-retime",
    timeRemap: [
      { timelineFrame: 0, sourceFrame: 0, interpolation: "linear" },
      { timelineFrame: 40, sourceFrame: 41 },
    ],
  }), /exceeds the clip source-out frame/);
  const stored = history.state.project.sequences[0].tracks[0].clips.find(item => item.id === "bounded-retime");
  assert.equal(stored.timeRemap, undefined);
  assert.equal(history.state.revision, 1);
});

test("sets clip retiming as a reversible editor command", () => {
  const { state } = fixture();
  const history = new EditorHistory(state);
  history.execute({ type: "insert-clip", trackId: "video-track", clip: clip("retime-me") });
  const curve = [
    { timelineFrame: 0, sourceFrame: 0, interpolation: "linear" },
    { timelineFrame: 100, sourceFrame: 50 },
  ];
  history.execute({ type: "set-clip-retiming", trackId: "video-track", clipId: "retime-me", timeRemap: curve });
  assert.deepEqual(history.state.project.sequences[0].tracks[0].clips[0].timeRemap, curve);
  history.undo();
  assert.equal("timeRemap" in history.state.project.sequences[0].tracks[0].clips[0], false);
  history.redo();
  assert.deepEqual(history.state.project.sequences[0].tracks[0].clips[0].timeRemap, curve);
  assert.throws(() => history.execute({
    type: "set-clip-retiming", trackId: "video-track", clipId: "retime-me",
    timeRemap: [{ timelineFrame: 0, sourceFrame: 0 }, { timelineFrame: 99, sourceFrame: 50 }],
  }), /start at frame 0 and end at the clip duration/);
});

test("splitting a retimed clip preserves linear source mapping on both sides", () => {
  const { state } = fixture();
  const history = new EditorHistory(state);
  history.execute({ type: "insert-clip", trackId: "video-track", clip: clip("linear-split", 0, 100) });
  const curve = [
    { timelineFrame: 0, sourceFrame: 0, interpolation: "linear" },
    { timelineFrame: 100, sourceFrame: 60 },
  ];
  history.execute({ type: "set-clip-retiming", trackId: "video-track", clipId: "linear-split", timeRemap: curve });
  const before = history.state.project.sequences[0].tracks[0].clips[0];
  const samples = [0, 10, 25, 39, 40, 59, 60];
  const expected = samples.map(frame => evaluateClipSourceFrame(before, frame));
  history.execute({ type: "split-clip", trackId: "video-track", clipId: "linear-split", splitFrame: 40, newClipId: "linear-right" });
  const [left, right] = history.state.project.sequences[0].tracks[0].clips;
  assert.equal(left.durationFrames, 40);
  assert.equal(right.durationFrames, 60);
  const actual = samples.map(frame => frame < 40
    ? evaluateClipSourceFrame(left, frame)
    : evaluateClipSourceFrame(right, frame - 40));
  for (let i = 0; i < samples.length; i++) assert.ok(Math.abs(actual[i] - expected[i]) < 1e-9);
  history.undo();
  assert.deepEqual(history.state.project.sequences[0].tracks[0].clips.find(item => item.id === "linear-split").timeRemap, curve);
});

test("splitting inside a Bézier segment preserves its curve shape", () => {
  const { state } = fixture();
  const history = new EditorHistory(state);
  history.execute({ type: "insert-clip", trackId: "video-track", clip: clip("bezier-split", 0, 100) });
  const curve = [
    { timelineFrame: 0, sourceFrame: 0, interpolation: "bezier",
      outTangent: { timelineFrame: 18, sourceFrame: 2 } },
    { timelineFrame: 100, sourceFrame: 80,
      inTangent: { timelineFrame: 75, sourceFrame: 72 } },
  ];
  history.execute({ type: "set-clip-retiming", trackId: "video-track", clipId: "bezier-split", timeRemap: curve });
  const before = history.state.project.sequences[0].tracks[0].clips[0];
  const samples = [0, 7, 19, 31, 39, 40, 41, 57, 79, 99];
  const expected = samples.map(frame => evaluateClipSourceFrame(before, frame));
  history.execute({ type: "split-clip", trackId: "video-track", clipId: "bezier-split", splitFrame: 40, newClipId: "bezier-right" });
  const [left, right] = history.state.project.sequences[0].tracks[0].clips;
  const actual = samples.map(frame => frame < 40
    ? evaluateClipSourceFrame(left, frame)
    : evaluateClipSourceFrame(right, frame - 40));
  for (let i = 0; i < samples.length; i++) {
    assert.ok(Math.abs(actual[i] - expected[i]) < 1e-6,
      `frame ${samples[i]}: expected ${expected[i]}, received ${actual[i]}`);
  }
  assert.deepEqual(left.timeRemap.map(point => point.timelineFrame), [0, 40]);
  assert.deepEqual(right.timeRemap.map(point => point.timelineFrame), [0, 60]);
});



test("retiming edits respect track locks and video-only constraints", () => {
  const { state } = fixture();
  const audio = state.project.sequences[0].tracks.find(item => item.type === "audio");
  audio.id = "audio-track";
  const history = new EditorHistory(state);
  history.execute({ type: "insert-clip", trackId: "video-track", clip: clip("locked-retime") });
  history.state.project.sequences[0].tracks.find(item => item.id === "video-track").locked = true;
  const curve = [
    { timelineFrame: 0, sourceFrame: 0, interpolation: "linear" },
    { timelineFrame: 100, sourceFrame: 50 },
  ];
  assert.throws(() => history.execute({
    type: "set-clip-retiming", trackId: "video-track", clipId: "locked-retime", timeRemap: curve,
  }), /locked/);
  history.state.project.sequences[0].tracks.find(item => item.id === "video-track").locked = false;
  history.execute({ type: "insert-clip", trackId: "audio-track", clip: clip("audio-retime") });
  assert.throws(() => history.execute({
    type: "set-clip-retiming", trackId: "audio-track", clipId: "audio-retime", timeRemap: curve,
  }), /video clips only/);
  assert.equal(history.state.project.sequences[0].tracks.find(item => item.id === "video-track").clips[0].timeRemap, undefined);
  assert.equal(history.state.project.sequences[0].tracks.find(item => item.id === "audio-track").clips[0].timeRemap, undefined);
});


test("failed undo and redo preserve their history entries for retry", () => {
  const { state } = fixture();
  const history = new EditorHistory(state);
  history.execute({ type: "insert-clip", trackId: "video-track", clip: clip("retry") });
  const undoCount = history.undoCount;
  history.state.project.sequences[0].tracks.find(item => item.id === "video-track").clips = [];
  assert.throws(() => history.undo(), /does not exist/);
  assert.equal(history.undoCount, undoCount);
  assert.equal(history.canUndo, true);

  const secondFixture = fixture();
  const second = new EditorHistory(secondFixture.state);
  second.execute({ type: "insert-clip", trackId: "video-track", clip: clip("redo-retry") });
  second.undo();
  const redoCount = second.redoCount;
  second.state.project.sequences[0].tracks.find(item => item.id === "video-track").locked = true;
  assert.throws(() => second.redo(), /locked/);
  assert.equal(second.redoCount, redoCount);
  assert.equal(second.canRedo, true);
});

test("retiming survives project persistence and can be edited after reload", () => {
  const { state } = fixture();
  const history = new EditorHistory(state);
  history.execute({ type: "insert-clip", trackId: "video-track", clip: clip("persist-retime") });
  const curve = [
    { timelineFrame: 0, sourceFrame: 0, interpolation: "bezier",
      outTangent: { timelineFrame: 20, sourceFrame: 5 } },
    { timelineFrame: 100, sourceFrame: 70,
      inTangent: { timelineFrame: 80, sourceFrame: 60 } },
  ];
  history.execute({ type: "set-clip-retiming", trackId: "video-track", clipId: "persist-retime", timeRemap: curve });

  const restoredProject = parseProject(serializeProject(history.state.project));
  const restoredHistory = new EditorHistory(createEditorState(restoredProject));
  const restoredClip = restoredHistory.state.project.sequences[0].tracks[0].clips[0];
  assert.deepEqual(restoredClip.timeRemap, curve);
  assert.equal(restoredHistory.canUndo, false); // Command history is intentionally session-local.
  restoredHistory.execute({ type: "set-clip-retiming", trackId: "video-track", clipId: "persist-retime", timeRemap: null });
  assert.equal(restoredHistory.state.project.sequences[0].tracks[0].clips[0].timeRemap, undefined);
  restoredHistory.undo();
  assert.deepEqual(restoredHistory.state.project.sequences[0].tracks[0].clips[0].timeRemap, curve);
});

test("splitting a multi-segment Bézier clip at an existing anchor preserves both curves through undo and redo", () => {
  const { state } = fixture();
  const history = new EditorHistory(state);
  history.execute({ type: "insert-clip", trackId: "video-track", clip: clip("bezier-anchor", 0, 100) });
  const curve = [
    { timelineFrame: 0, sourceFrame: 0, interpolation: "bezier",
      outTangent: { timelineFrame: 12, sourceFrame: 3 } },
    { timelineFrame: 40, sourceFrame: 30, interpolation: "bezier",
      inTangent: { timelineFrame: 28, sourceFrame: 24 },
      outTangent: { timelineFrame: 52, sourceFrame: 36 } },
    { timelineFrame: 100, sourceFrame: 90,
      inTangent: { timelineFrame: 84, sourceFrame: 82 } },
  ];
  history.execute({ type: "set-clip-retiming", trackId: "video-track", clipId: "bezier-anchor", timeRemap: curve });
  const original = history.state.project.sequences[0].tracks[0].clips[0];
  const samples = [0, 7, 19, 28, 39, 40, 41, 53, 71, 89, 99];
  const expected = samples.map(frame => evaluateClipSourceFrame(original, frame));

  history.execute({ type: "split-clip", trackId: "video-track", clipId: "bezier-anchor", splitFrame: 40, newClipId: "bezier-anchor-right" });
  let [left, right] = history.state.project.sequences[0].tracks[0].clips;
  assert.deepEqual(left.timeRemap.map(point => point.timelineFrame), [0, 40]);
  assert.deepEqual(right.timeRemap.map(point => point.timelineFrame), [0, 60]);
  let actual = samples.map(frame => frame < 40
    ? evaluateClipSourceFrame(left, frame)
    : evaluateClipSourceFrame(right, frame - 40));
  for (let index = 0; index < samples.length; index++) {
    assert.ok(Math.abs(actual[index] - expected[index]) < 1e-6, `frame ${samples[index]}`);
  }

  history.undo();
  assert.deepEqual(history.state.project.sequences[0].tracks[0].clips[0].timeRemap, curve);
  history.redo();
  [left, right] = history.state.project.sequences[0].tracks[0].clips;
  actual = samples.map(frame => frame < 40
    ? evaluateClipSourceFrame(left, frame)
    : evaluateClipSourceFrame(right, frame - 40));
  for (let index = 0; index < samples.length; index++) {
    assert.ok(Math.abs(actual[index] - expected[index]) < 1e-6, `redo frame ${samples[index]}`);
  }
});
