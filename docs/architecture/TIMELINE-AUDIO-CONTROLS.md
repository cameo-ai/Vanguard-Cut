# Audio waveforms, clip controls and track mixer

Audio clips render cached peak waveforms derived lazily from decoded AudioBuffers.
Clip controls provide linear gain (0–400%) and fade-in/fade-out durations (0–10 s).
These properties are stored on the clip, edited through undoable history commands and
evaluated as a linear gain envelope on each timeline frame.

Audio tracks add independent mute and solo states, track gain (0–400%) and stereo
panorama (-100% left to +100% right). Track controls are reversible editor commands.
Solo isolates the soloed audio tracks; mute always takes precedence. The browser
mixer routes each clip through its track gain and optional stereo panner, then an
AnalyserNode for live peak/RMS metering. Browsers without stereo panning or analyser
support retain the gain-only playback path.

This remains an initial browser implementation. It does not provide sample-accurate
A/V synchronization, automation curves, audio effects or mixed-audio export.
