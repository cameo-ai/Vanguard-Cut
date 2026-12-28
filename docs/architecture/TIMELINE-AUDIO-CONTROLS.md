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


## Visual automation overlay

Audio clip waveforms now share their canvas with a lightweight automation overlay:
volume keyframes are drawn in the upper band and stereo-pan keyframes in the lower
band, with visible control points. The display uses clip-relative frame positions and
the same linear segments consumed by the render-plan evaluator. It is a read-only
visual aid in this pass; keyframe editing remains available through the inspector.


## Direct keyframe editing

Existing volume and stereo-pan control points can be dragged directly on an audio clip's waveform canvas. The upper band edits gain (0–400%) and the lower band edits pan (-100–100%). Frame positions remain clip-relative, points cannot cross adjacent keyframes, and edits are committed through the existing undoable `set-audio-automation` command. Locked or disabled tracks do not expose drag editing.
