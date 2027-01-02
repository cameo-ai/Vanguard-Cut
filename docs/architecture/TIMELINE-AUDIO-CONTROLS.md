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

This automation pass is frame-based and clip-level. It does not yet provide
track automation lanes, sample-accurate automation, audio effects, mixed-audio
export or sample-accurate A/V synchronization.


## Visual automation overlay

Audio clip waveforms now share their canvas with a lightweight automation overlay:
volume keyframes are drawn in the upper band and stereo-pan keyframes in the lower
band, with visible control points. The display uses clip-relative frame positions and
the same linear segments consumed by the render-plan evaluator. It is a read-only
visual aid in this pass; keyframe editing remains available through the inspector.


## Direct keyframe editing

Existing volume and stereo-pan control points can be dragged directly on an audio clip's waveform canvas. The upper band edits gain (0–400%) and the lower band edits pan (-100–100%). Frame positions remain clip-relative, points cannot cross adjacent keyframes, and edits are committed through the existing undoable `set-audio-automation` command. Locked or disabled tracks do not expose drag editing.




## Bézier automation

Automation keyframes remain clip-relative { frame, value } records. A keyframe may
optionally declare interpolation: "bezier" to use a cubic Bézier segment up to the
next keyframe; otherwise the segment remains linear. The outgoing handle is stored on
the left keyframe as outTangent: { frame, value }, and the incoming handle is stored
on the right keyframe as inTangent: { frame, value }. Missing handles default to
one-third/two-thirds positions on the straight line, so a Bézier segment can be enabled
without manually placing both handles. The evaluator solves the cubic time coordinate
before evaluating its value coordinate, keeping automation deterministic at timeline
frames. Tangents are validated against the clip bounds, value range and segment order.
Existing projects and keyframes without interpolation metadata continue to render
linearly and need no migration. The inspector can toggle the outgoing segment at the playhead between linear and Bézier when a keyframe exists there and has a following keyframe. The waveform overlay renders cubic Bézier segments as sampled curves and exposes
incoming/outgoing tangent handles. Dragging a handle updates its tangent while leaving
the keyframe fixed; neighboring handles constrain its horizontal travel to prevent
crossing. Handle edits use the same undoable automation command as point edits.