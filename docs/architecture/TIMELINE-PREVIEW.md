# Timeline Preview — Browser Canvas integration

## Purpose

This stage connects the existing frame-based timeline evaluator, browser frame decoder and Canvas compositor to the visible preview surface. It is a progressive Preserve integration: the legacy HTML video player remains in the DOM and is restored if the multipista renderer reports a decoding or composition failure.

## Runtime flow

1. The existing autosave coordinator exposes the in-memory media registry. Project files continue to store media metadata and hashes, not object URLs. The new multi-import action hashes each selected file, registers it in memory and appends a sequential clip to the active video track.
2. The timeline workspace emits `vanguard:timeline-changed` after initialization and after edits, undo and redo.
3. The preview adapter reads the active sequence and checks that at least one video clip resolves to a registered browser media source.
4. `TimelinePlaybackController` evaluates exact timeline frames using the project's rational frame rate.
5. `createBrowserFrameDecoder` resolves source frames. Seeks are serialized per media element and decoded frames are copied into bounded cached canvases.
6. `renderBrowserTimelinePlanToCanvas` composes the ordered video layers and text layers into the preview Canvas.
7. The existing Play/Pause and seek controls are intercepted only while the multipista preview is active. Otherwise the legacy event handlers remain untouched.

## Safety and fallback

- The legacy video element is not removed or replaced.
- Preview initialization is conditional on registered media and active video clips.
- A render/decode error pauses the new playback controller, cancels pending work and returns visibility to the legacy player.
- Project snapshots and the existing autosave flow remain authoritative.
- Reinitializing a project preserves the current frame when it remains within the updated sequence bounds.

## Current limitations

- Browser preview only; no native Windows or Android decoder adapter is connected yet.
- Audio layers are evaluated by the timeline core but are not mixed or played by this adapter.
- Canvas composition currently renders all video layers followed by text layers; arbitrary interleaving of text and video tracks is not yet represented.
- The browser decoder uses HTMLVideoElement seeks. It is a functional first preview path, not a frame-accurate high-performance decoder pipeline.
- Preview frame requests are coalesced to the newest pending render, but device-specific performance and memory use still require profiling.
- The existing export path remains legacy single-clip export.

## Verification

The existing decoder, renderer and playback-controller tests remain in the CI suite. The browser decoder test harness models the `loadeddata` readiness transition explicitly so the initial frame-at-zero path is exercised consistently with browser media readiness.
