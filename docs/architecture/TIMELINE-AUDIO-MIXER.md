# Browser multipista audio mixer

The Web Audio adapter schedules concurrent timeline audio clips with per-clip gain and a cached AudioBuffer per imported source. Playback unlocks on the Play gesture. It keeps sources across adjacent frame plans, restarts on timeline seeks (including seeks smaller than the drift tolerance), and stops on pause.

When the multipista preview is playing, `AudioContext.currentTime` is the master playback clock for the timeline controller. The mixer exposes a clock offset by its source scheduling lead so the controller's timeline anchor matches the scheduled audio start. Audio sources retain the unscheduled context-time anchor separately from their future `source.start()` time, avoiding a systematic scheduling-lead error during drift checks.

This is best-effort browser synchronization, not sample-accurate A/V sync. Browser scheduling, output-device latency, frame presentation, background throttling and platform audio policies can still introduce latency or drift. The video renderer remains frame-driven and is not genlocked to the audio device.

Multiple audio files can be imported and appended sequentially to an audio track. Project files store metadata and SHA-256 only.

This is an experimental browser adapter. Embedded video audio, waveforms, automation, effects, fades, mixed-audio export, native Windows/Android adapters and device profiling remain pending.
