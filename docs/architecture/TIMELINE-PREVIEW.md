# Timeline Preview — Browser Canvas integration

## Purpose

This stage connects the existing frame-based timeline evaluator, browser frame decoder and Canvas compositor to the visible preview surface. It is a progressive Preserve integration: the legacy HTML video player remains in the DOM and is restored if the multipista renderer reports a decoding or composition failure.

## Runtime flow

1. The existing autosave coordinator exposes the in-memory media registry. Project files continue to store media metadata and hashes, not object URLs. The new multi-import action hashes each selected file, registers it in memory and appends a sequential clip to the active video track.
2. The timeline workspace emits `vanguard:timeline-changed` after initialization and after edits, undo and redo.
3. The preview adapter reads the active sequence and resolves each clip against the project media table. Browser sources are acquired from the runtime media registry; Android `android-content-uri` sources are routed to the native frame adapter.
4. `TimelinePlaybackController` evaluates exact timeline frames using the project's rational frame rate.
5. `createBrowserFrameDecoder` resolves browser frames into bounded cached canvases. `createAndroidFrameDecoder` requests bounded JPEG frames from the Android bridge, decodes them to WebView `Image` objects and maintains a bounded LRU cache.
6. The shared Canvas compositor draws the resolved browser and Android layers, followed by text layers.
7. The existing Play/Pause and seek controls are intercepted only while the multipista preview is active. Otherwise the legacy event handlers remain untouched.

## Safety and fallback

- The legacy video element is not removed or replaced.
- Preview initialization is conditional on registered media and active video clips.
- A render/decode error pauses the new playback controller, cancels pending work and returns visibility to the legacy player.
- Project snapshots and the existing autosave flow remain authoritative.
- Reinitializing a project preserves the current frame when it remains within the updated sequence bounds.

## Current limitations

- Android preview currently uses native `MediaMetadataRetriever` JPEG frame extraction through a platform adapter. It is a compatibility bridge, not continuous `MediaExtractor`/`MediaCodec` playback; native Windows decoding is not connected yet.
- The Play transport is intentionally blocked for sequences containing Android frame-only video sources. Seeking and still-frame inspection remain available; continuous playback will be enabled only after a streaming native decoder is integrated.
- Android audio URI decoding/mixing is not connected. The current Web Audio mixer consumes browser-registered media only.
- Canvas composition currently renders all video layers followed by text layers; arbitrary interleaving of text and video tracks is not yet represented.
- The browser decoder uses HTMLVideoElement seeks. The Android adapter currently requests individual JPEG frames through `MediaMetadataRetriever`; neither path is the final high-performance continuous native decoder pipeline.
- Preview frame requests are coalesced to the newest pending render, but device-specific performance and memory use still require profiling.
- The existing export path remains legacy single-clip export.

## Verification

The existing decoder, renderer and playback-controller tests remain in the CI suite. The browser decoder test harness models the `loadeddata` readiness transition explicitly so the initial frame-at-zero path is exercised consistently with browser media readiness.
