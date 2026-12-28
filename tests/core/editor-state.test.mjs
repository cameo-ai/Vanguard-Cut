import test from "node:test";
import assert from "node:assert/strict";
import { createProject } from "../../www/src/core/project-model.mjs";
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
