# Timeline magnetic snapping

The timeline snapping helper is platform-neutral and works exclusively in integer
timeline frames. It converts candidate distance to screen pixels using the current
zoom and rational frame rate, so the magnetic radius remains visually consistent
when the user zooms in or out.

Supported targets are the playback head, project markers, and the start/end edges
of other clips. The clip being moved is excluded from its own candidate set.
Candidates are deterministic: the nearest target wins, with ties resolved in the
order playhead, marker, clip start, then clip end.

The workspace enables snapping by default. The magnetic toggle switches between
snapped and free movement; holding Alt during a drop bypasses snapping for that
operation without changing the persistent toggle state. A default 10 px radius
is used in the first UI integration.

This stage does not implement marker creation, ripple/roll editing, or magnetic
trimming. Existing project markers are displayed and used as snap targets.
