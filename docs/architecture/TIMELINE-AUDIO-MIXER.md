# Browser multipista audio mixer

The Web Audio adapter schedules concurrent timeline audio clips with per-clip gain and a cached AudioBuffer per imported source. Playback unlocks on the Play gesture. It keeps sources across adjacent frame plans, restarts on seeks, and stops on pause.

Multiple audio files can be imported and appended sequentially to an audio track. Project files store metadata and SHA-256 only.

This is an experimental browser adapter, not sample-accurate A/V sync. Embedded video audio, waveforms, automation, effects, fades, mixed-audio export, native Windows/Android adapters and device profiling remain pending.
