# Vanguard-Cut autosave and crash recovery

Status: approved behavior. The platform-neutral coordinator and Electron desktop storage/IPC close-flush path are implemented on the development branch. A Capacitor Filesystem adapter and generic lifecycle hooks are present but still require contract tests and Android device validation. Editor-state integration and the recovery UI remain pending.

## Goals

- Protect editing work without requiring manual saves after every operation.
- Keep routine saves small by persisting the .vcut project document and references,
  not copying source media.
- Recover the latest valid state after a process crash, forced shutdown or device restart.
- Use the same observable behavior on Windows and Android, while allowing platform-native
  durable storage implementations.
- Never overwrite a known-good project with a partial or corrupt write.

## Save policy

1. **Debounced save:** after a meaningful project mutation, mark the project dirty and
   schedule a save 1.5 seconds after the most recent mutation. Further edits reset the
   debounce window.
2. **Safety checkpoint:** while the project remains dirty, create a durable recovery
   checkpoint at least every 30 seconds. A successful normal save resets the dirty
   interval. The checkpoint timer is a safety net, not a replacement for the debounce.
3. **Immediate flush events:** request a flush when the app is backgrounded, the window
   is being closed, the document is switched or closed, or the user explicitly saves.
   Lifecycle callbacks are best-effort; correctness must not depend on receiving them.
4. **No-op suppression:** do not write when the serialized project revision/hash has
   not changed.
5. **Large operations:** import, relink, package extraction and other long-running
   tasks must checkpoint only committed state; never serialize half-applied mutations.

The debounce and checkpoint intervals are policy defaults, centralized and configurable
for tests. A save-in-progress must be serialized: later revisions remain dirty and are
saved immediately after the current write completes.

## Persistence layers

- **Primary document:** the user-selected .vcut path, containing the versioned project
  JSON and media references.
- **Recovery snapshot:** an app-managed copy of the latest committed project state,
  stored separately from the user document.
- **Write journal:** a compact, versioned record of committed editor-state revisions
  since the last confirmed primary save. Journal records must be bounded and compacted
  after a successful checkpoint.
- **Package export:** .vcutpkg is an explicit portability/backup operation. Autosave
  must not repeatedly package or duplicate large source media.

Platform adapters own durable writes and app-private recovery storage. Vanguard Core
defines the save coordinator and storage contract but must not depend on Electron,
Capacitor, Android, filesystem or database APIs.

## Crash-safe write protocol

1. Capture an immutable project snapshot and its revision number.
2. Validate the snapshot against the current schema before persistence.
3. Write to a sibling temporary file or transactional record.
4. Flush data where the platform supports durable synchronization.
5. Verify the written payload (at minimum parse it and verify revision/schema metadata).
6. Atomically replace the previous snapshot/document where supported; otherwise use a
   two-slot generation scheme with a small commit marker.
7. Only then mark that revision as persisted. If newer edits occurred during the write,
   keep the project dirty and immediately schedule the next save.

A failed write must preserve the last known-good snapshot and leave the project dirty.
Report storage-full, permission-revoked and I/O errors visibly without discarding edits.

## Recovery on next launch

- Inspect the recovery metadata and candidate snapshots before opening the project.
- Validate schema version, project identity, revision, payload and checksum when present.
- Compare the newest valid recovery revision with the primary .vcut revision.
- If recovery is newer, offer **Recover**, **Open saved version** and **Keep both**.
- If the primary file is missing or invalid, offer recovery without overwriting the
  invalid source file.
- Never silently replace a user's primary project during startup recovery.
- After successful recovery, write a new valid .vcut snapshot and retain the previous
  recovery generation until the new write is confirmed.

## Retention and privacy

- Keep a small rolling set of recovery generations (initial target: last 5 valid
  checkpoints) and prune older generations only after a newer one is verified.
- Recovery data stays in app-private storage and follows the platform's app-data
  protection model. Do not upload project contents.
- Source media is never copied into autosave storage. Only project state, references,
  and compact metadata are included.
- Provide a user-visible recovery status and a way to discard stale recovery data after
  the project is safely opened.

## Core implementation

`www/src/core/autosave-coordinator.mjs` provides a platform-neutral coordinator with configurable scheduling, debounced saves, dirty safety checkpoints, serialized revision writes, retryable dirty state after failures, and recovery candidate validation. The injected storage adapter is responsible for durable atomic writes. The core does not import Electron, Capacitor, filesystem or browser storage APIs.

The renderer adapters live in `www/src/platform/desktop-autosave-storage.mjs` and `www/src/platform/capacitor-autosave-storage.mjs`; generic lifecycle hooks live in `www/src/platform/autosave-lifecycle.mjs`. Electron main-process persistence is implemented in `electron/autosave-storage.cjs` and is exposed through validated IPC handlers in `electron/main.js` and the isolated preload bridge. The Capacitor adapter still needs the same adapter contract suite and on-device validation. The current implementation is intentionally not connected to mutations in the legacy editor; it must not be activated until a valid versioned project snapshot is assembled.

## Required tests

- Debounce coalesces rapid edits into one save.
- Dirty checkpoint occurs at the safety interval even during continuous edits.
- A successful save clears only the revision it actually persisted.
- Edits made during an in-flight save trigger a subsequent save.
- Failed/short writes preserve the previous valid generation.
- Recovery chooses the newest valid revision and ignores corrupt/incomplete candidates.
- A newer recovery prompts the user rather than silently replacing the primary file.
- Storage-full, permission loss and app-background/close paths are covered.
- Windows and Android adapters pass the same contract suite, plus platform-specific
  lifecycle and storage tests.

## Initial acceptance criteria

- No committed editor mutation is lost after a completed save/checkpoint.
- On forced termination, recovery restores the latest completed durable checkpoint.
  Edits made after that checkpoint may be lost; the UI must communicate the recovered
  revision/time.
- A failed save never destroys the last known-good project or recovery snapshot.
- .vcut and .vcutpkg remain readable by the same versioned project model.


## Legacy editor integration — first pass

The existing single-clip editor now loads `www/src/platform/legacy-editor-autosave.mjs` as a separate ES module. It observes project name, aspect, trim controls, text styling, filters, image adjustments, mute state, and imported video metadata. These controls are translated into a validated v1 project snapshot by `www/src/core/editor-project-snapshot.mjs` and passed to the platform-neutral autosave coordinator.

- The active project ID is retained in localStorage so recovery generations remain discoverable after a reload on the same browser profile.
- Media is represented as an external source with `needsRelink: true`; the browser's temporary File/Blob URL is never serialized as a durable path.
- The first `.vcut` workflow is now present: Save As writes through the Electron native dialog/storage bridge on Windows, through app-private Capacitor Filesystem storage on Android, and downloads a `.vcut` document in browser fallback mode. Open accepts a selected `.vcut` file and validates it before applying supported settings to the legacy editor. The Android-private recent-project browser and explicit startup recovery preview/restore flow are now implemented on the development branch. A basic explicit video relink control is now implemented for the legacy single-clip editor; selecting a replacement file updates the media metadata and clears the relink-needed flag. Content-hash identity verification and a safe keep-both recovery workflow remain pending.
- The current legacy UI is a single-clip editor. This integration persists only the supported single-clip state and does not claim to persist a professional multitrack timeline or features that the UI does not yet expose.
- Recovery candidates are deliberately not loaded automatically; the editor must not silently replace a user's current session.
- If browser localStorage is unavailable, the project ID is session-only and recovery discovery across restarts cannot be guaranteed.

The snapshot tests verify trim-to-frame conversion, effects/text metadata, empty projects, and muted audio. The desktop adapter tests cover durable project writes and recovery generations. The Capacitor adapter tests cover recovery retention, invalid paths, verified writes, and recent-project enumeration/read. Snapshot tests cover the explicit relink-needed state. GitHub Actions Core tests completed successfully for commit ec62c7aa665f4c3e7ed0dfe380470c728b54c39e (PR run 52228076607), including npm ci and npm test. Device-level Android and packaged Electron smoke tests remain outstanding.


## Media identity and relinking

New media imports are fingerprinted with SHA-256 using bounded-memory chunks (4 MiB by default), avoiding a full-file buffer for large videos. The digest is stored in the .vcut media source record. On relink, the selected file is hashed and compared with the saved digest; a mismatch is not linked unless the user explicitly confirms using it as a replacement, in which case the new digest is stored. Legacy projects without a digest remain openable and establish a digest the next time media is selected. Project validation rejects malformed optional SHA-256 values.

This is an integrity/identity check, not a guarantee that media content is safe to decode. Hashing performance on large files and mobile hardware still needs device-level acceptance testing.


## Keeping both recovery states

The recovery dialog now offers three explicit choices: continue with the current session, restore the recovery candidate, or save the candidate as a separate .vcut project. The separate-copy action assigns a fresh project ID and writes through the native Windows dialog, Android app-private project storage, or browser download fallback. It does not change the active project ID or replace the current editor state.

Recovery candidates that the user explicitly keeps or saves separately are marked dismissed for the active project, so the same unchanged candidate is not repeatedly offered on every startup. A later autosave with a newer timestamp can still become a new recovery candidate.
