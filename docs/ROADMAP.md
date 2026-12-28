# Vanguard-Cut — staged implementation roadmap

The target is a professional editor with a multi-track workflow, non-destructive editing,
native rendering and Windows/Android parity. The roadmap is staged to protect the existing
1.0.0 application rather than replacing it in one rewrite.

## Stage 0 — Preserve and protect

- Freeze the current baseline commit and record existing workflows.
- Keep main stable; work through feature branches and reviewed pull requests.
- Establish behavior-parity checks before migrating existing functionality.

## Stage 1 — Platform-neutral foundation

- Define rational frame timebase and project document versioning.
- Define project, sequence, track and clip contracts.
- Add unit tests for core invariants.
- Keep the new core isolated from the existing UI.

## Stage 2 — Editing state and command history

- [x] Introduce a platform-neutral editor state model without changing project schema v1.
- [x] Implement reversible insert, move, trim, split and delete clip commands.
- [x] Add atomic command batches, bounded undo/redo history and deterministic state tests.
- [ ] Profile structural sharing/history memory on large projects before UI integration.
- [x] Add cross-track clip moves, reversible track ordering, explicit clip link/unlink commands and group-aware synchronized moves with undo/redo.
- [x] Add timeline multi-selection and explicit selected-clip link/unlink controls.
- [x] Add atomic multi-selection Ripple Delete with one undo/redo entry and downstream linked-group propagation across tracks.
- [x] Add atomic multi-selection movement with linked-companion propagation and exact Undo/Redo.
- [x] Add reversible retiming commands for video clips with validated curves and undo/redo.

## Stage 3 — Media library and project persistence

- Multi-file import, metadata extraction, thumbnails and media relinking.
- Versioned .vcut project files and portable .vcutpkg packaging.
- [x] Implement the platform-neutral autosave coordinator: 1.5-second debounce,
  30-second dirty checkpoint, serialized revision writes and retryable failure state.
- [x] Add recovery-candidate validation that ignores corrupt/incompatible snapshots.
- [x] Implement Windows Electron and Android Capacitor storage adapters with recovery enumeration and bounded retention.
- [x] Add best-effort flush hooks for desktop close, page lifecycle and Android background.
- [x] Connect the supported legacy editor controls to versioned single-clip project snapshots.
- [x] Add initial .vcut Save As/Open workflows for Electron, Android app-private storage, and browser download fallback.
- [x] Add Android recent-project browser for app-private `.vcut` files, with validated open.
- [x] Add startup recovery preview with explicit restore or keep-current-session choice.
- [x] Add explicit video relinking control when a project is opened; persist the relink state in the project snapshot.
- [x] Record media SHA-256 identity with bounded-memory chunked hashing and verify it during relink; require explicit confirmation before accepting a different file.
- [x] Add a safe keep-both workflow: export a recovery candidate as a separate .vcut project without replacing the current session.
- [ ] Complete shared adapter contract tests and verify on Windows and Android devices.

## Stage 4 — Multi-track timeline and preview

- [x] Initial timeline rendering for video, audio, text and graphics track types.
- [x] Clip selection, drag/drop repositioning and same-type cross-track moves.
- [x] Add-track controls, zoom, playhead-based split for source-ranged clips, keyboard delete and Undo/Redo.
- [x] Persist timeline command results through the versioned project autosave path.
- [x] Add track reordering through drag-and-drop labels and reversible core track-order commands.
- [x] Add confirmed deletion control for empty tracks; tracks containing clips remain protected.
- [x] Add Shift+click multi-selection and toolbar controls to link/unlink selected clips.
- [ ] Add safe deletion workflow for tracks containing clips, marker creation and richer track controls.
- [x] Ripple delete of a clip and its aligned linked companions, plus Roll edit between adjacent source-ranged clips; reversible frame-based commands and drag handle.
- [x] Extend Ripple Delete to preserve every linked group affected by downstream timeline shifts across all tracks.
- [x] Extend Roll Edit to synchronize adjacent linked audio/video pairs across tracks with atomic validation and reversible history.
- [x] Extend Roll Edit to preserve linear/Bézier retiming when moving the cut in either direction; subdivide trimmed curves, continue extended endpoints at terminal speed, and restore complete clip timing state through undo/redo.
- [x] Pixel-aware magnetic snapping to the playhead, other clip edges and existing project markers; Alt bypass and free-move toggle.
- [x] Platform-neutral frame evaluator and rational playback clock with injected scheduler.
- [x] Add a Canvas 2D compositor adapter for ordered video layers, basic color filters and text overlays (decoder injection remains external).
- [x] Add a browser media registry for runtime File/Blob sources and object URL lifecycle (project files retain metadata/hash only).
- [x] Add a multi-source HTMLVideoElement decoder with per-source seek serialization, cancellation/timeout handling, and a bounded LRU frame cache.
- [x] Bridge asynchronous browser frame resolution into the Canvas compositor; visible preview integration remains pending.
- [x] Add a synchronized audio mixer and integrate the render plan into the visible preview.
- [x] Render audio clip waveforms and overlay editable gain/pan automation in the timeline.
- [ ] Add timeline markers and richer track controls.

## Stage 5 — Native platform engines

- Windows: Electron preload/IPC boundary and isolated native render service.
- Android: Capacitor native plugin with Kotlin media services.
- Shared capability reporting and platform-specific render planning.

## Stage 6 — Audio, effects and motion

- [x] Add deterministic per-video-clip time-remap curves in the core: linear and Bézier timeline-to-source mapping, including constant-speed changes and hold segments.
- [x] Evaluate remapped video source frames in the platform-neutral render plan; validate and serialize curves in existing .vcut projects without changing the schema version.
- [x] Add reversible editor command support for setting/removing clip retiming, with undo/redo.
- [x] Add a visual speed inspector with constant-speed percentage control, reset, intermediate remap points, and linear/Bézier segment selection.
- [x] Add draggable Bézier in/out tangent handles with monotonic segment constraints; each drag is committed as one undoable retiming command.
- [x] Route retiming edits through the timeline-changed event so the multipista preview re-evaluates the current playhead frame using the updated render plan.
- [ ] Verify frame-seek accuracy and visual playback on Windows and Android with real media assets.
- [x] Make the timeline engine frame authoritative for split and magnetic snapping; use the legacy video clock only as a fallback.
- [x] Expose instantaneous source-frames-per-timeline-frame playback rate for linear, frozen and Bézier retiming in the timeline audio render plan; add deterministic rate-evaluation tests.
- [ ] Implement pitch-preserving audio time-stretch/DSP and linked A/V retiming; current audio render plans expose remapped source positions but no time-stretch engine.
- [x] Implement retiming-aware Trim and Slip core commands: Trim crops linear/Bézier curves at frame-quantized source boundaries and restores full state through undo/redo; Slip shifts source bounds, curve points and Bézier handles while preserving timeline placement and linked A/V alignment.
- [x] Expose Trim and Slip handles on selected timeline clips; inward edge drags dispatch retiming-aware Trim commands and the center Slip handle shifts source content without moving the clip.
- [x] Validate retiming source-in/source-out frame bounds and reject curves that exceed the original media range; cover invalid bounds and atomic command rejection with unit tests.
- [x] Preserve linear and Bézier time-remap curves when splitting clips; subdivide Bézier segments with de Casteljau and verify source-frame continuity on both sides.
- [ ] Validate retimed playback and frame seeking against real media on Windows and Android; implement pitch-preserving audio time-stretch and linked A/V retiming.
- [ ] Verify frame-seek accuracy and visual playback on Windows and Android with real media assets; add end-to-end platform acceptance tests.



- Audio mixing, waveforms, gain automation and synchronization.
- Non-destructive effects, keyframes, curves, transitions and masks.
- Titles, captions, picture-in-picture, chroma key and speed controls.

## Stage 7 — Professional export and delivery

- MP4/H.264 and other explicitly supported export profiles.
- Render queue, progress, cancellation, validation and recovery.
- Hardware acceleration where available and tested.
- Signed Windows installers and Android release artifacts.

## Stage 8 — Advanced and pro workflows

- Proxy media, batch export, advanced color tools and stabilization.
- Tracking/assisted masking only after performance and quality targets are defined.
- Cross-platform project compatibility tests and release hardening.

## Release discipline

Each stage must have:
- A reviewed pull request that does not rewrite the legacy UI prematurely.
- Unit/integration tests for its contracts.
- Explicit platform capability and fallback behavior.
- A manual acceptance checklist for Windows and Android.
- No claim of feature completion until the target workflow is tested.
