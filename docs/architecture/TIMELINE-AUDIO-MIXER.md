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


## Native Android audio decoder session (first pipeline milestone)

The Android bridge exposes a pull-based native MediaExtractor + MediaCodec audio decoder session. A caller opens one selected audio track, requests bounded PCM output blocks (1–256 KiB), may seek (extractor reposition + codec flush), and closes the session. Each read returns at most one decoded output buffer with its presentation timestamp, sample rate, channel count, PCM encoding, and EOS/pending state. Pulling provides backpressure: the native side does not decode an entire source or queue an unbounded PCM payload. PCM block transfer is currently a bounded bridge prototype, not a production audio renderer.

This milestone does not connect decoded blocks to AudioTrack, a native multi-source mixer, timeline scheduling, audio focus, or a master A/V clock. It does not enable Android Play or claim native audio playback. The next integration stage must keep mixing/output native (rather than repeatedly shipping PCM blocks through JavaScript), define a bounded multi-track scheduler, and validate timestamp continuity, seek/flush behavior, EOS, interruption, and resource cleanup on physical devices.


## Native Android AudioTrack output (single-track milestone)

The native decoder session can now route decoded PCM directly to Android AudioTrack without sending PCM buffers through the JavaScript bridge. The session exposes start, pause/resume, and a playback-clock snapshot. The clock prefers AudioTrack's AudioTimestamp (frame position plus monotonic nanosecond timestamp), with playback-head position as a fallback. The decoder/output path is serialized per session; seek and close stop the worker before flushing or releasing codec resources. Playback drains queued output at end-of-stream.

This is a single-track output milestone only. It does not yet provide audio focus handling, cross-session mixing, gain/pan automation, timeline clip scheduling, or a shared video/audio master clock. Mono and stereo PCM from 8–192 kHz are accepted; other channel layouts are rejected rather than silently remapped. Device-specific AudioTrack/MediaCodec behavior still requires physical-device testing. Android timeline Play remains gated until continuous video and coordinated A/V scheduling are implemented.


The single-track AudioTrack session now requests Android media audio focus before starting. Transient focus loss pauses the output and resumes only when focus returns (unless the user had independently paused); duck notifications lower output volume, and permanent focus loss interrupts the session. Focus is abandoned when playback completes, stops, or the session is released. Focus behavior still needs validation against real calls, navigation prompts, Bluetooth routing, and OEM-specific audio policies.


## Native PCM16 mixing primitive (DSP groundwork)

`NativePcmMixer` is an allocation-free Java mixing primitive that combines interleaved mono/stereo PCM16 source blocks into stereo output, with per-source gain, mono equal-power pan, stereo balance, and saturating accumulation. It is covered by Android JVM unit tests and is now included in the Android workflow. This is a DSP building block only: decoder sessions still output to their own AudioTrack, and the primitive is not yet connected to a shared multi-track scheduler or output ring buffer.
