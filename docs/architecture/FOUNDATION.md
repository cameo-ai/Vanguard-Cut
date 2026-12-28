# Vanguard-Cut foundation

## Product direction

Vanguard-Cut is evolving into a native-media-backed editor for Windows and Android.
The interface will evolve gradually: the existing editor remains available while the
new project model, timeline and media services are introduced behind compatibility
boundaries. No first-foundation change should replace the current UI.

## Architecture boundaries

- **Presentation:** current HTML/CSS/JavaScript remains the active interface during
  the migration. New screens can be introduced incrementally after core contracts stabilize.
- **Vanguard Core:** platform-independent project, timeline, timebase, command and
  capability contracts. It must not import Electron, Capacitor, Android or FFmpeg APIs.
- **Platform adapters:** Windows and Android implement the same capability and media
  service contracts using their native media stacks.
- **Persistence:** project documents are versioned JSON with stable identifiers and
  explicit media references. Media files are not embedded in the project JSON.
- **Rendering:** a future render planner translates the same project semantics into
  platform-specific execution. Unsupported capabilities must be reported, not silently
  removed from a project.

## Time model

Timeline positions and durations are integer frames tied to a rational frame rate.
This avoids accumulating floating-point drift and supports rates such as 30000/1001.
Audio sample positions remain a separate high-resolution domain and must not be rounded
to video frames during mixing or synchronization.

The first implementation exposes pure conversion helpers in
`www/src/core/timebase.mjs`. It is not yet connected to the legacy editor.

## Project document v1

The initial document envelope contains:

- `format` and `schemaVersion` for format identification and migrations.
- Stable project `id`, `name`, `createdAt` and `updatedAt` metadata.
- `settings` for canvas dimensions, rational frame rate and audio format.
- `media` for imported asset records and external references.
- `sequences` containing tracks and future clip records.
- `markers` for timeline annotations.

The initial model is deliberately small. Later schema additions must be backward-aware
and must not invent defaults that alter the meaning of an older project.

## Preserve migration sequence

1. Record current behavior and keep the original entry points intact.
2. Introduce pure, platform-neutral core modules and unit tests.
3. Add adapters that can read legacy UI state without taking ownership of it.
4. Migrate one workflow at a time, with parity tests against the baseline.
5. Introduce the redesigned interface only after the underlying workflows are stable.
6. Retire legacy code only after explicit acceptance criteria and regression coverage.

## Current foundation scope

Implemented in this phase:
- Rational frame-rate and frame/seconds conversion helpers.
- A versioned project envelope and minimal track factory.
- Structural validation and JSON parse/serialize guards.
- Node built-in tests for the pure core modules.
- Preserve baseline and architecture records.

Not implemented in this phase:
- UI integration, timeline editing, playback engine or native rendering.
- FFmpeg, Media3, MediaCodec, native plugins or IPC.
- Project file dialogs, autosave, undo/redo or media relinking.
- Any visual redesign of the current editor.
