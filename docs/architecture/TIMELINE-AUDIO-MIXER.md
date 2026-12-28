# Browser multipista audio mixer

The Web Audio adapter schedules concurrent timeline audio clips with per-clip gain and a cached AudioBuffer per imported source. Playback unlocks on the Play gesture. A generation guard prevents a delayed AudioContext resume from restarting playback after a newer pause request. It keeps sources across adjacent frame plans, restarts on timeline seeks (including seeks smaller than the drift tolerance), and stops on pause.

When the multipista preview is playing, `AudioContext.currentTime` is the master playback clock for the timeline controller. The mixer exposes a clock offset by its source scheduling lead so the controller's timeline anchor matches the scheduled audio start. Audio sources retain the unscheduled context-time anchor separately from their future `source.start()` time, avoiding a systematic scheduling-lead error during drift checks.

The mixer observes AudioContext state changes. If the browser or operating system suspends or interrupts audio while the transport is running, the preview pauses its timeline controller and stops scheduled sources while preserving the current frame. Playback can then be resumed from the user gesture, which is required by browser autoplay policies. This avoids a silently advancing or permanently stalled transport when the audio clock stops.

This is best-effort browser synchronization, not sample-accurate A/V sync. Browser scheduling, output-device latency, frame presentation, background throttling and platform audio policies can still introduce latency or drift. The video renderer remains frame-driven and is not genlocked to the audio device.

Multiple audio files can be imported and appended sequentially to an audio track. Project files store metadata and SHA-256 only.

This is an experimental browser adapter. Embedded video audio, waveforms, automation, effects, fades, mixed-audio export, native Windows/Android adapters and device profiling remain pending.

The Android bridge now reports separate native audio decoder/encoder and video decoder/encoder inventories from `MediaCodecList`. This is capability discovery only: no native audio session, track scheduler, clock synchronization, or Android audio mixer is connected yet. The report is used as the foundation for device-specific codec selection and validation.


The timeline render plan now includes `playbackRate` (source frames per timeline frame) for every active layer. Linear, frozen and Bézier curves expose deterministic instantaneous rates. The browser mixer still schedules decoded buffers at their native rate; it does not yet consume this field. Pitch-preserving time-stretch and variable-rate source scheduling remain a separate DSP step, so audio retiming is not advertised as playback-ready yet.

The bridge validates that every reported codec has a non-empty native name and a MIME type matching its category (`video/*` or `audio/*`), and rejects malformed API-level metadata before callers can use the inventory. This prevents a partially populated or misclassified device report from being mistaken for a usable decoder/encoder. The inventory still does not prove that a particular file can be decoded or encoded; actual session configuration and format negotiation must be tested when the native pipeline is implemented.


The Android codec inventory now includes optional per-audio-codec input capability details: supported sample rates (when the platform reports a discrete list) and maximum input channel count. The JavaScript bridge validates these fields when present. These are codec-reported limits, not a negotiated session format; the eventual decoder must still configure against the actual source track and handle devices that omit a discrete sample-rate list.
