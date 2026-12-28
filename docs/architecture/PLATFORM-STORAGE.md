# Platform autosave storage adapters

## Windows (Electron)

- The renderer receives only the narrow API exposed by electron/preload.js through contextBridge.
- The renderer has no Node integration and cannot access arbitrary filesystem paths.
- The native process owns recovery storage under Electron userData/recovery/<projectId>.
- Recovery writes use a same-directory temporary file, file sync, rename, and best-effort directory sync.
- Five newest valid recovery generations are retained.
- A primary .vcut destination must first be selected with the native Save dialog. The main process remembers that approved destination for the current session and rejects unapproved paths.
- Window close asks the renderer to flush. The main process waits for the renderer acknowledgement, with a bounded 2.5 second fallback because OS termination cannot be blocked indefinitely.

## Android (Capacitor)

- Recovery files are stored under the app-private Filesystem Directory.Data area.
- The adapter validates project IDs and relative project paths, verifies each temporary write by reading it back, then renames it into place.
- Recovery generations are bounded (five by default) and can be enumerated for recovery UI.
- Android primary project paths are app-relative paths such as projects/demo.vcut. A user-facing Storage Access Framework picker/export flow is a separate integration task; do not treat these internal paths as arbitrary external filesystem paths.
- The adapter is injected with the Capacitor Filesystem plugin; Vanguard Core remains platform independent.

## Lifecycle

www/src/platform/autosave-lifecycle.mjs requests a flush when the document is hidden, pagehide fires, beforeunload fires, Android reports the app inactive, or Electron requests a flush before closing. Lifecycle notifications are best effort. Completed durable checkpoints—not unload events—are the crash-recovery guarantee.

## Integration boundary

These adapters and lifecycle hooks are implemented but not yet connected to mutations in the legacy www/app.js editor. Do not mark a project dirty until the editor has produced a valid versioned project snapshot. The next integration stage must map each meaningful UI edit/import/trim/filter/text/format operation into the project model and call coordinator.markDirty(), then present recovery choices before opening a project.
