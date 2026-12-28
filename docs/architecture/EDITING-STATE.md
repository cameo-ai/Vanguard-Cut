# Editing state and reversible commands

## Scope

The first editing-core increment introduces one platform-neutral editor state and
reversible timeline commands. It is deliberately independent of the legacy DOM and
does not replace the current single-clip interface. Project schema v1 remains unchanged.

## State contract

`createEditorState(project)` creates an isolated state containing the versioned project,
active sequence ID, an optional selection slot and a monotonic in-memory revision.
The input project is cloned; editing operations never mutate the caller's project object.

Timeline positions, source ranges and durations are non-negative safe integer frames.
Frame-rate conversion remains owned by `timebase.mjs`; commands never accept seconds.

## Commands

- `insert-clip`: inserts a validated clip into an editable track.
- `move-clip`: changes the clip's timeline start.
- `trim-clip`: changes the source in/out range and derives duration from that range.
- `split-clip`: splits a clip at an interior timeline frame, retaining the original ID
  on the left and assigning a caller-provided stable ID to the right.
- `delete-clip`: removes a clip and retains enough data in its inverse to restore it.
- `batch`: applies several commands atomically and creates one undo step.

Commands reject missing IDs, invalid frame values, duplicate clip IDs, disabled or locked
tracks, empty trim ranges and split points outside the clip. A failed batch leaves state
and history unchanged. Split currently assumes normal-speed one-to-one source/timeline
mapping; retiming, transitions, linked A/V groups and ripple behavior are future commands.

## History

`EditorHistory` keeps a bounded command/inverse stack (default 100 entries). Undo and
redo apply inverse/original commands; a new edit clears redo. A configurable entry limit
prevents unbounded history growth. History is in-memory only in this increment and is not
yet persisted in .vcut or connected to autosave.

## Performance and compatibility

The initial reducer clones the project for each successful command to prioritize
deterministic isolation and correctness. Large-project structural sharing, memory
budgeting and history compaction require profiling before optimization. Project schema
v1 and existing snapshots are unchanged. The new module has no Electron, Capacitor,
browser or UI dependencies.

## Validation and next steps

Node tests cover isolation, insert/move/trim/split/delete, inverse operations, atomic
batches, redo invalidation, bounded history and invalid edits. Next increments can add
track creation/reordering and explicit cross-track move semantics, then connect the
state/history to a new timeline view behind the Preserve compatibility boundary.
