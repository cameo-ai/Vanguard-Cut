# Vanguard-Cut foundation

## Product direction

Vanguard-Cut is evolving into a native-media-backed editor for Windows and Android.
The interface will evolve gradually: the existing editor remains available while the
new project model, timeline and media services are introduced behind compatibility
boundaries. No first-foundation change should replace the current UI.

## Architecture boundaries

- **Presentation:** current HTML/CSS/JavaScript remains the active interface during
  the migration. New screens can be introduced incrementally after core contracts stabilize.
- **Vanguard Core:** platform-independent project, timeline, timebase, command and
  capability contracts. It must not import Electron, Capacitor, Android or FFmpeg APIs.
- **Platform adapters:** Windows and Android implement the same capability and media
  service contracts using their native media stacks.
- **Persistence:** project documents are versioned JSON with stable identifiers and
  explicit media references. Media files are not embedded in the project JSON.
- **Rendering:** a future render planner translates the same project semantics into
  platform-specific execution. Unsupported capabilities must be reported, not silently
  removed from a project.

## Time model

Timeline positions and durations are integer frames tied to a rational frame rate.
This avoids accumulating floating-point drift and supports rates such as 30000/1001.
Audio sample positions remain a separate high-resolution domain and must not be rounded
to video frames during mixing or synchronization.

The first implementation exposes pure conversion helpers in
www/src/core/timebase.mjs. It is not yet connected to the legacy editor.

## Project document v1

The initial document envelope contains:

- format and schemaVersion for format identification and migrations.
- Stable project id, name, createdAt and updatedAt metadata.
- settings for canvas dimensions, rational frame rate and audio format.
- media for imported asset records and external references.
- sequences containing tracks and future clip records.
- markers for timeline annotations.

The initial model is deliberately small. Later schema additions must be backward-aware
and must not invent defaults that alter the meaning of an older project.

## Project storage formats

Vanguard-Cut will support both complementary project formats:

- **.vcut — working project:** a single versioned JSON document. It stores the edit
  model, settings, effects and references to source media; it does not copy or embed
  the original video/audio/image files. This keeps routine saves small and fast. A
  project may reference media by stable asset ID plus a path/URI and optional metadata.
  Missing media must be reported and relinkable; it must never be silently dropped.
- **.vcutpkg — portable project package:** a ZIP-based container with a manifest,
  the same versioned project document and the media/resources explicitly included by
  the user. It is intended for transfer, backup and handoff to another machine/device.
  The package must preserve relative paths, asset IDs and checksums so imported media
  can be verified and relinked deterministically.

Both formats share the same project schema and editing semantics. Packaging is a
transport/persistence layer, not a second editor model. Exporting a package must never
modify the source project or source media. Import must validate the manifest, schema,
archive paths, file sizes and checksums before extraction. Absolute paths and path
traversal entries must be rejected. Large media must be streamed; do not load an
entire package or source video into memory.

The package manifest and exact archive layout are specified in
docs/architecture/PROJECT-FORMATS.md. Implementations are planned for a later
persistence stage; the current foundation does not yet read or write either format.

## Autosave and crash recovery

The approved behavior is intelligent autosave: debounce meaningful edits by 1.5 seconds,
create a durable safety checkpoint at least every 30 seconds while dirty, and request
best-effort flushes on app background/close and project switches. A versioned recovery
snapshot and bounded journal must remain separate from the user's primary project.
Writes must be validated and atomic (or use a two-generation commit protocol), and
startup must offer recovery when a newer valid checkpoint exists rather than silently
overwriting the saved project.

The complete policy, crash-safe protocol, retention rules and acceptance tests are
specified in docs/architecture/AUTOSAVE-RECOVERY.md. The platform-neutral autosave
coordinator and recovery-candidate validator are implemented in
www/src/core/autosave-coordinator.mjs. They are not yet connected to the editor UI;
durable Windows and Android storage adapters are implemented in www/src/platform/. Editor-state integration and recovery UI remain pending.

## Preserve migration sequence

1. Record current behavior and keep the original entry points intact.
2. Introduce pure, platform-neutral core modules and unit tests.
3. Add adapters that can read legacy UI state without taking ownership of it.
4. Migrate one workflow at a time, with parity tests against the baseline.
5. Introduce the redesigned interface only after the underlying workflows are stable.
6. Retire legacy code only after explicit acceptance criteria and regression coverage.

## Editing state and command history

The first editing-core increment is implemented in `www/src/core/editor-state.mjs`.
`createEditorState` creates an isolated in-memory state around the existing project v1
model. `applyEditorCommand` and `EditorHistory` provide reversible insert, move, trim,
split and delete operations, atomic batches, bounded undo/redo and redo invalidation.
Commands use integer frames and enforce stable IDs, positive clip ranges and track lock/
enabled constraints. Split currently assumes normal-speed one-to-one source/timeline
mapping. The command stack is in-memory; each resulting project state is persisted through the existing autosave coordinator.
See `docs/architecture/EDITING-STATE.md` for the contract and limitations. An initial DOM timeline workspace is integrated in `www/src/platform/timeline-workspace.mjs`; it preserves the legacy preview and controls while rendering the project's tracks.

## Current foundation scope

Implemented in this phase:
- Platform-neutral autosave coordinator and recovery-candidate validation.
- Rational frame-rate and frame/seconds conversion helpers.
- A versioned project envelope and minimal track factory.
- Structural validation and JSON parse/serialize guards.
- Node built-in tests for the pure core modules.
- Preserve baseline and architecture records.

Not implemented in this phase:
- Full professional timeline workflows (snapping, ripple/roll, waveforms, frame-accurate preview), playback engine or native rendering.
- FFmpeg, Media3, MediaCodec, native plugins or IPC.
- Persisted command-history stack, track deletion/reordering UI, advanced cross-track workflows, or native rendering.
- Reading/writing .vcut or .vcutpkg files, archive creation or extraction.
- Any visual redesign of the current editor.
