# Timeline playback core

## Purpose

The playback foundation is split into a deterministic evaluator and an injected-clock
controller. Both are platform-neutral ES modules and do not access the DOM, media
elements, Electron, Capacitor, or native APIs.

## Frame evaluation

`createTimelineRenderPlan(project, frame, sequenceId)` evaluates one exact integer
timeline frame and returns ordered video layers, active text layers, and audible audio
layers. Clip ranges are half-open: a clip is active at its start frame and inactive at
its end frame. Source positions are calculated from the clip's source-in frame plus its
timeline offset. The project's rational frame rate is preserved in the plan.

Track array order is composition order: later video tracks are intended to be composited
above earlier video tracks. Disabled tracks are omitted. Muted audio tracks and muted
audio clips are omitted. Video effects and text style are copied into the render plan so
a renderer cannot mutate the project document through the plan.

The evaluator does not decode media or draw pixels. A platform renderer must resolve
`mediaId` to a source, decode the requested source frame, composite video/text layers,
and mix audio layers. Those responsibilities are deliberately outside the core module.

## Playback clock

`TimelinePlaybackController` owns transport position and derives frames from elapsed
monotonic time using the exact rational frame rate. It accepts injected `requestFrame`,
`cancelFrame`, and `now` functions, making it deterministic in Node tests and adaptable
to requestAnimationFrame or a native scheduler. It supports play, pause, seek, project
replacement, and end-of-sequence stopping. It emits a render plan only at construction,
transport changes, and frame changes.

The clock is not a decoder clock and does not guarantee audio/video synchronization by
itself. A platform playback adapter must schedule decoding and audio against a common
clock, handle dropped frames, and report buffering/device capability.


## Canvas compositor adapter

`www/src/platform/canvas-compositor.mjs` adds a Canvas 2D composition boundary.
It consumes a render plan, resolves each active video layer through an injected
`resolveVideoFrame` callback, composites drawable frames in track order, applies the
current color-adjustment filter fields, and paints text layers with basic position,
font, color and shadow styling. Missing video frames are reported in the result rather
than crashing the whole frame. Canvas state is restored even when a resolver fails.

This is a rendering primitive, not yet a complete playback preview. The browser platform now provides a media registry for imported/relinked File/Blob objects,
a per-media HTMLVideoElement decoder, and a bounded LRU cache of copied frame canvases.
`renderBrowserTimelinePlanToCanvas` resolves all active video layers asynchronously and
passes the decoded canvases to the existing compositor. The legacy autosave integration
registers imported/relinked media under the project media id; runtime object URLs are never
written into `.vcut` files. The adapter is still not wired into the visible preview. Text is drawn after video layers in this
first pass; mixed video/text interleaving by track order is not implemented. Audio
layers are intentionally not rendered by Canvas 2D and require a separate audio mixer.

## Current limitations

- Browser multi-source decoding and bounded frame caching now exist, but no visible preview
  surface consumes them yet. GPU/native composition, audio mixing and waveform generation
  remain unimplemented.
- There is no frame-rate conversion or retiming per clip; source mapping currently
  assumes one source frame per timeline frame.
- Track opacity, blend modes, masks, transitions, keyframes, and audio automation are
  not yet modeled by the render plan.
- The existing legacy HTML video preview and WebM export remain unchanged and do not
  render this multipista plan.
- Windows Electron and Android Capacitor native playback services remain future work.

## Browser media adapters

`www/src/platform/browser-media-registry.mjs` owns object URLs for runtime media sources,
tracks active leases, and revokes URLs on removal/disposal. `.vcut` project documents retain
only stable media metadata and SHA-256 identity; object URLs are session-local and must be
recreated by relinking media after reopening a project.

`www/src/platform/browser-frame-decoder.mjs` keeps one muted video decoder element per
registered media id, serializes seeks per source, waits for metadata/seek completion with
abort and timeout handling, and copies decoded frames into canvases. Its LRU cache is bounded
by both frame count and estimated RGBA bytes. The current implementation is a browser adapter;
Windows/Android native decoders and device performance validation remain future work.

`www/src/platform/browser-timeline-renderer.mjs` bridges asynchronous frame decoding to the
Canvas compositor. A missing/unlinked media source is reported as a missing video layer;
decode failures are propagated to the caller for explicit preview error handling.

## Tests

Core tests cover exact half-open clip activation, rational frame-rate math, source offsets,
track ordering, disabled/muted filtering, sequence bounds, transport seeking, elapsed
frame progression, end-of-sequence behavior, and scheduler cancellation.


## Browser multipista audio mixer

The browser adapter decodes imported File/Blob sources through the runtime media registry,
caches AudioBuffers per session, and schedules concurrent clip sources with per-clip gain.
Playback is unlocked by the user's Play gesture. Pause stops active sources; clip removal
stops its source; discontinuous seeks restart from the evaluated source offset. Scheduling
uses the AudioContext clock and a short lead, not sample-accurate A/V synchronization.

Multiple audio files can be imported from the media panel and appended as sequential
clips on the first audio track. Project documents store metadata and SHA-256 only.

Limitations: embedded video audio is not extracted; there are no gain automation controls,
waveforms, effects, fades or mixed-audio export. Native Windows/Android adapters and
physical-device profiling remain future work. Codec support depends on the browser/device.
