# Audio waveforms, clip controls, track mixer and automation

Audio clips render cached peak waveforms derived lazily from decoded AudioBuffers.
Clip controls provide linear gain (0–400%) and fade-in/fade-out durations (0–10 s).
These properties are stored on the clip, edited through undoable history commands and
evaluated as a linear gain envelope on each timeline frame.

Audio tracks provide independent mute/solo, gain (0–400%) and stereo pan
(-100% to +100%). The browser mixer routes each clip through clip gain and optional
clip panning, then through track gain/pan and an AnalyserNode for peak/RMS metering.

Per-clip automation stores independent volume and panorama keyframes as
{ frame, value } pairs, where frame is relative to the clip start. Gain keyframes
are multipliers applied to the clip's base gain; pan keyframes control the clip's
stereo position independently of track panorama. Keyframes are sorted, unique,
range-validated and undoable. The render plan interpolates linearly at each
timeline frame, and the browser mixer applies the resulting values through
AudioParam smoothing. Projects validate automation when parsed or serialized.

This first automation pass is frame-based and clip-level. It does not yet provide
track automation lanes, Bézier curves, sample-accurate automation, audio effects,
mixed-audio export or sample-accurate A/V synchronization.
