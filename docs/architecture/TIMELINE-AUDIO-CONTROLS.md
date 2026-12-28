# Audio waveforms and clip controls

Audio clips render cached peak waveforms derived lazily from decoded AudioBuffers.
Selecting a clip exposes linear gain (0–400%) and fade-in/fade-out durations (0–10 s).
These properties are stored on the clip, edited through undoable history commands and
evaluated as a linear gain envelope on each timeline frame.

This is an initial browser implementation. It does not provide sample-accurate A/V
synchronization, automation curves, effects or mixed-audio export.
