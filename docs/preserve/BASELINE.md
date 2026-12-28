# Preserve baseline — Vanguard-Cut 1.0.0

## Purpose

This document records the current behavior that must remain available while the new
Vanguard Core is introduced. It is a preservation checklist, not a claim that the
existing editor already has professional timeline capabilities.

## Baseline snapshot

- Repository baseline: `main` at `507b24937fcf237098f19a103bb5bfdb32dc75d8`.
- Existing application entry point: `www/index.html`.
- Existing editor behavior: `www/app.js`.
- Existing native bridge: `www/native.js`.
- Existing Android shell: Capacitor project under `android/`.
- Existing desktop shell: Electron entry point at `electron/main.js`.

## Existing user-visible behavior to preserve

- Import and preview one local video at a time.
- Playback, seek and mute controls.
- Start/end trim values for the selected source clip.
- Aspect-ratio selection: 9:16, 16:9 and 1:1.
- Text overlay with size, color, position and shadow controls.
- Built-in visual filters and brightness, contrast and saturation adjustments.
- WebM export through browser media capture where the runtime supports it.
- Android save/share behavior provided by the existing native bridge.
- Existing PWA and desktop/Android launch paths.

## Explicit limitations of the baseline

- The displayed timeline is not yet a multi-clip editing model.
- The current split control is an informational placeholder.
- The current undo control resets selected adjustments; it is not a command history.
- Export is WebM/browser-capture based, not a native MP4 render pipeline.
- The current editor does not define a portable, versioned project document.

## Preserve rules

1. Do not replace or delete `www/app.js`, `www/native.js`, `www/index.html` or
   `www/styles.css` as part of the foundation work.
2. New core modules remain isolated until behavior parity tests exist.
3. Keep the current UI usable while new modules are introduced behind adapters.
4. Never silently discard unsupported media, effects, metadata or project fields.
5. Make project migrations explicit, versioned and testable.
6. Treat any behavior change as intentional only when documented and covered by tests.

## Validation checklist for later migration

- [ ] Import a representative local video.
- [ ] Preview and seek from beginning to end.
- [ ] Mute/unmute source audio.
- [ ] Adjust start and end trim.
- [ ] Change all three aspect ratios.
- [ ] Add, position and style text.
- [ ] Apply each existing filter.
- [ ] Adjust brightness, contrast and saturation.
- [ ] Export supported WebM profiles.
- [ ] Save and share on a real Android device.
- [ ] Launch the current Electron desktop build.

This baseline is derived from the repository source at the commit listed above. Device-level
behavior still requires validation on physical Windows and Android targets.
