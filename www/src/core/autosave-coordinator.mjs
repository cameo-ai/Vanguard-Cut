import { parseProject, serializeProject } from "./project-model.mjs";

export const DEFAULT_AUTOSAVE_DEBOUNCE_MS = 1_500;
export const DEFAULT_AUTOSAVE_CHECKPOINT_MS = 30_000;
export const DEFAULT_RECOVERY_GENERATIONS = 5;

/**
 * Coordinates durable autosave without depending on a platform filesystem.
 *
 * Storage adapter contract:
 * - writeRecoveryAtomic({ projectId, revision, contents, savedAt })
 * - writeProjectAtomic({ path, projectId, revision, contents, savedAt }) (optional)
 *
 * Both methods must resolve only after the write is durable and must preserve the
 * previous valid generation if the write fails. Lifecycle handlers call flush().
 */
export function createAutosaveCoordinator({
  getProject,
  getProjectPath = () => null,
  storage,
  serialize = serializeProject,
  debounceMs = DEFAULT_AUTOSAVE_DEBOUNCE_MS,
  checkpointMs = DEFAULT_AUTOSAVE_CHECKPOINT_MS,
  scheduler = globalThis,
  now = () => new Date().toISOString(),
  onError = () => {},
} = {}) {
  if (typeof getProject !== "function") throw new TypeError("getProject must be a function.");
  if (!storage || typeof storage.writeRecoveryAtomic !== "function") {
    throw new TypeError("storage.writeRecoveryAtomic is required.");
  }
  if (!scheduler || typeof scheduler.setTimeout !== "function" ||
      typeof scheduler.clearTimeout !== "function") {
    throw new TypeError("scheduler must provide setTimeout and clearTimeout.");
  }
  if (!Number.isFinite(debounceMs) || debounceMs < 0) throw new RangeError("debounceMs must be non-negative.");
  if (!Number.isFinite(checkpointMs) || checkpointMs <= 0) throw new RangeError("checkpointMs must be positive.");

  let revision = 0;
  let persistedRevision = 0;
  let lastSerialized = null;
  let lastProjectPath = null;
  let debounceTimer = null;
  let checkpointTimer = null;
  let inFlight = null;
  let disposed = false;

  const clearTimer = (timer) => {
    if (timer !== null) scheduler.clearTimeout(timer);
  };

  const clearDebounce = () => {
    clearTimer(debounceTimer);
    debounceTimer = null;
  };

  const clearCheckpoint = () => {
    clearTimer(checkpointTimer);
    checkpointTimer = null;
  };

  const reportError = (error, context) => {
    try { onError(error, context); } catch { /* Error reporting must not break persistence. */ }
  };

  const scheduleCheckpoint = () => {
    if (disposed || checkpointTimer !== null) return;
    checkpointTimer = scheduler.setTimeout(async () => {
      checkpointTimer = null;
      if (!isDirty() || disposed) return;
      try {
        await flush({ reason: "safety-checkpoint" });
      } catch (error) {
        reportError(error, "safety-checkpoint");
      }
      if (isDirty()) scheduleCheckpoint();
    }, checkpointMs);
  };

  const hasPendingChanges = () => {
    // A Save As / destination switch is meaningful even when the edit revision
    // has not changed. Also allow an explicit first flush to save a new project.
    return revision > persistedRevision ||
      (getProjectPath() !== lastProjectPath && (getProjectPath() != null || lastProjectPath != null)) ||
      (lastSerialized === null && getProjectPath() != null);
  };

  const persistPending = async () => {
    while (!disposed && hasPendingChanges()) {
      const targetRevision = revision;
      const project = getProject();
      const contents = serialize(project);
      // Parse our own payload before writing so adapters never receive invalid JSON.
      const validatedProject = parseProject(contents);
      const projectId = validatedProject.id;
      const savedAt = now();
      const path = getProjectPath();
      const contentChanged = contents !== lastSerialized;
      const destinationChanged = path !== lastProjectPath;

      if (path && typeof storage.writeProjectAtomic !== "function") {
        throw new TypeError("A project path is set but storage.writeProjectAtomic is not implemented.");
      }
      if (contentChanged) {
        await storage.writeRecoveryAtomic({
          projectId, revision: targetRevision, contents, savedAt,
        });
      }
      if (path && (contentChanged || destinationChanged)) {
        await storage.writeProjectAtomic({
          path, projectId, revision: targetRevision, contents, savedAt,
        });
      }
      lastSerialized = contents;
      lastProjectPath = path;
      persistedRevision = targetRevision;
    }
    return { revision: persistedRevision, dirty: isDirty() };
  };

  function isDirty() {
    return hasPendingChanges();
  }

  async function flush({ reason = "manual" } = {}) {
    if (disposed) return { revision: persistedRevision, dirty: isDirty(), disposed: true };
    clearDebounce();

    if (inFlight) {
      await inFlight;
      if (isDirty()) return flush({ reason: "queued-" + reason });
      return { revision: persistedRevision, dirty: false };
    }

    inFlight = persistPending();
    try {
      return await inFlight;
    } catch (error) {
      reportError(error, reason);
      throw error;
    } finally {
      inFlight = null;
      if (isDirty() && !disposed) {
        clearDebounce();
        debounceTimer = scheduler.setTimeout(() => {
          debounceTimer = null;
          flush({ reason: "queued-revision" }).catch(() => {});
        }, 0);
        scheduleCheckpoint();
      } else {
        clearCheckpoint();
      }
    }
  }

  function markDirty() {
    if (disposed) throw new Error("Autosave coordinator has been disposed.");
    revision += 1;
    clearDebounce();
    debounceTimer = scheduler.setTimeout(() => {
      debounceTimer = null;
      flush({ reason: "debounced-edit" }).catch(() => {});
    }, debounceMs);
    scheduleCheckpoint();
    return revision;
  }

  function dispose() {
    disposed = true;
    clearDebounce();
    clearCheckpoint();
  }

  return Object.freeze({
    markDirty,
    flush,
    dispose,
    isDirty,
    getState: () => Object.freeze({
      revision,
      persistedRevision,
      dirty: isDirty(),
      saving: inFlight !== null,
      disposed,
    }),
  });
}

/**
 * Finds a valid recovery generation newer than the saved project revision.
 * Candidates use { revision, contents, savedAt? }. Invalid/incomplete snapshots
 * are ignored; the primary project is never modified by this function.
 */
export function findRecoverableSnapshot({ candidates = [], primaryRevision = 0 } = {}) {
  if (!Array.isArray(candidates)) throw new TypeError("Recovery candidates must be an array.");
  if (!Number.isSafeInteger(primaryRevision) || primaryRevision < 0) {
    throw new RangeError("primaryRevision must be a non-negative safe integer.");
  }

  const valid = [];
  for (const candidate of candidates) {
    if (!candidate || !Number.isSafeInteger(candidate.revision) ||
        candidate.revision <= primaryRevision || typeof candidate.contents !== "string") continue;
    try {
      const project = parseProject(candidate.contents);
      valid.push({ ...candidate, project });
    } catch {
      // Corrupt or incompatible generations are deliberately ignored.
    }
  }
  valid.sort((a, b) => b.revision - a.revision);
  return valid.length
    ? { status: "recovery-available", candidate: valid[0] }
    : { status: "no-newer-recovery", candidate: null };
}
