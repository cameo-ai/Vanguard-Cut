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


## Bounded native PCM queue and lifecycle cleanup

`NativePcmRingBuffer` adds a fixed-capacity, stereo PCM16 queue for the upcoming multi-track scheduler. Producers receive partial-write counts instead of causing unbounded allocation; consumers drain available frames, and both sides can wait with a timeout for readable/writable capacity. The queue supports wraparound, clear, and close notifications. It is deliberately a primitive at this stage: decoder sessions do not yet feed it, and no shared AudioTrack mixer is claimed.

The Android media plugin now releases all open decoder sessions from its destruction lifecycle callback. Session release is idempotent, and released sessions reject further decode, seek, or playback-start operations. This prevents MediaCodec, MediaExtractor, AudioTrack, and audio-focus resources from being left behind when the plugin is destroyed.

The Android JVM suite now includes ring-buffer bounds, wraparound, offsets, backpressure, clear, and close behavior. The next integration milestone is to connect each timeline decoder to one bounded queue and have one output worker mix the active queues into a single AudioTrack, with per-track timeline timestamps and explicit underrun/overrun policy.


## Timeline-aligned multi-source block mixer

`NativePcmTimelineMixer` combines multiple `NativePcmRingBuffer` sources into one reusable stereo PCM16 block. It keeps preallocated scratch buffers and applies per-source gain/pan. It now checks the available frame count of every source and consumes only the common aligned prefix (the minimum available frames). If any source has no frames, it returns zero and consumes none of the other queues. This prevents a faster decoder from advancing the shared timeline cursor past a delayed decoder. Per-block mixing performs no object or array allocation.

**Producer contract:** all source queues represent the same output timeline cursor and sample-rate domain. Every producer must enqueue silence for timeline gaps and inactive intervals; omitting silence would cause later samples to be placed at the wrong timeline position. The mixer assumes one consumer and producers that only append frames. This avoids partial advancement, but a producer that stalls can temporarily stall the whole output; the future scheduler must bound this wait, detect decoder starvation, and define an explicit underrun policy. This mixer is the block-DSP stage only. It is not yet connected to decoder output, timeline scheduling, or a shared `AudioTrack` worker, and therefore does not yet enable synchronized multi-track playback.

The plugin destruction callback now closes all outstanding decoder sessions. A released session is idempotently released and rejects subsequent playback, decode reads, and seeks. Android CI runs JVM unit tests before APK assembly.


## Shared native AudioTrack output worker

`NativeAudioMixerOutput` now owns the single-output worker contract: a fixed set of per-track bounded queues, one reusable timeline mixer, one reusable output block, partial-write handling, pause/resume/stop/release, and surfaced worker errors. `AndroidAudioTrackOutput` is the Android PCM16 stereo `AudioTrack` adapter. The worker accepts a `PcmOutput` interface so its backpressure and partial-write behavior can be tested without audio hardware.

This is the shared output stage, but it is not yet wired to `AudioDecoderSession` or the timeline scheduler. Its producers must supply stereo PCM16 in a common sample-rate domain and preserve timeline alignment, including silence for gaps. Audio focus arbitration and the master A/V clock must be moved to the shared output owner before replacing the current per-decoder AudioTrack path.


## Decoder worker cancellation and session locking

The single-track decoder worker no longer holds the session monitor while waiting on MediaCodec or writing PCM to AudioTrack. It only takes the monitor for pause/resume waits and short state transitions, allowing pause, focus changes, and stop requests to reach the worker while native I/O is active. Stop now pauses/flushes the current output, interrupts the worker, and waits up to three seconds; a timeout is reported rather than silently releasing codec resources while the worker may still be using them. The worker's EOS drain remains tied to the AudioTrack playback head.

## MediaCodec PCM normalization primitive

`NativePcm16Converter` converts bounded MediaCodec output slices from mono or stereo PCM8, PCM16, or PCM float into the shared mixer's canonical interleaved stereo PCM16 format. Mono samples are duplicated to left/right; float samples are clamped to the PCM16 range and non-finite values become silence. Conversion validates complete input frames and destination capacity, respects the supplied byte offset, and does not mutate the source buffer position.

This is a tested format-normalization primitive, not decoder integration. `AudioDecoderSession` still writes to its own per-session `AudioTrack`; it does not yet enqueue converted samples into `NativeAudioMixerOutput`. A future coordinator must also resample differing source sample rates into one output clock domain, map MediaCodec presentation timestamps to absolute output frames, handle discontinuities/seek generations, and apply bounded queue backpressure before the shared worker can replace per-session output.

## Decoded PCM coordinator milestone

`NativeAudioMixerCoordinator` now provides a bounded Java entry point between decoded PCM buffers and the shared mixer. It normalizes each mono/stereo PCM8, PCM16, or float block through `NativePcm16Converter`, then submits it to the selected track at an absolute output-frame position using `NativeAudioMixerOutput.enqueueFramesAt()`. It also exposes shared start/pause/resume/stop, track mix, silence advancement, timeline reset, and release operations. The caller supplies a reusable conversion buffer and advances the decoded byte offset and timeline frame only by the number of frames accepted; a zero or partial result is backpressure, not permission to discard source PCM.

This coordinator deliberately rejects source sample rates that differ from the shared output rate. A stateful resampler is still required before mixed sessions with differing source rates can be supported. The coordinator is not yet wired into `AudioDecoderSession` or the Capacitor plugin: the existing plugin playback path continues to create a per-session `AudioTrack`, and decoder scheduling, clip-to-timeline mapping, seek generations, EOS, audio focus ownership, and lifecycle arbitration remain outstanding. Unit tests cover conversion into the shared output, mono/stereo summing, sample-rate rejection, and caller retry after queue backpressure; device playback has not been validated.

`NativeAudioTimelineClock` now maps a MediaCodec presentation timestamp to an absolute output frame using the clip's source-in timestamp, timeline placement, and output sample rate. It uses integer arithmetic with explicit overflow checks and rejects timestamps before source-in. `NativeAudioMixerCoordinator.enqueueDecodedPcmAtTimestamp()` combines that mapping with bounded PCM normalization and enqueue. This is timestamp placement, not sample-rate conversion: the coordinator still requires decoded source sample rate to equal the output rate, and the plugin has not yet attached live decoder sessions to it.

## Streaming sample-rate conversion primitive

`NativePcm16Resampler` adds stateful linear resampling for interleaved stereo PCM16 across decoder block boundaries. It preserves fractional source position, carries the previous sample needed for interpolation, and reports both consumed input frames and produced output frames so callers can bound output memory and retain unconsumed input. It supports explicit reset for seek/discontinuity handling. Unit tests cover equal-rate passthrough, upsampling continuity, downsampling, bounded output, and reset.

The resampler is currently a tested primitive; `NativeAudioMixerCoordinator` does not yet own per-track resampler state or pending output. Its decoded-PCM enqueue path continues to reject mismatched sample rates until that stateful backpressure handoff is integrated.


## Inactive source scheduling in the shared output worker

`NativePcmTimelineMixer` now supports explicit source activation. Inactive sources are excluded from the common-ready-frame calculation and contribute silence, so a paused or not-yet-started source does not stall unrelated active sources. A source activation transition clears its queued PCM; reactivation therefore requires fresh samples and cannot replay stale audio from before the pause. `NativeAudioMixerOutput.setTrackActive()` serializes the transition with the output worker and resets that producer cursor to the next mixed-timeline boundary. The coordinator exposes the same operation.

This is a scheduler primitive and regression-tested worker behavior, not yet plugin integration: `AudioDecoderSession` still owns its own `AudioTrack` and does not register/unregister with one plugin-wide output. The plugin must call the activation API from its session lifecycle and move Audio Focus and clock ownership to the shared engine before claiming cross-session playback.


## End-of-stream scheduling for completed sources

`NativePcmTimelineMixer.setSourceEnded()` marks a source complete without discarding its queued tail. The mixer continues to align and consume that tail with live sources; once the completed queue is empty, that source contributes silence and is removed from readiness checks. Longer live sources can therefore continue without waiting for a decoder that has reached EOS. Reactivating a source clears its old queue and resets the ended state. `NativeAudioMixerOutput.setTrackEnded()` serializes this transition with producers and the output worker, and the coordinator exposes the same operation.

The plugin now calls `setTrackEnded(0)` when its MediaCodec session reports EOS, after all decoded PCM blocks have been submitted, and drains the coordinator before releasing it. Today that coordinator is still owned by one `AudioDecoderSession`, so this verifies the EOS handoff but does not yet provide cross-session playback. When the plugin-wide output owner is introduced, each session must signal its own track's EOS and the shared device must remain alive until all participating tracks drain. Live-source starvation still applies backpressure; this change does not silently skip missing PCM from a decoder that has not declared EOS.
