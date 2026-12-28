/**
 * Owns temporary browser object URLs for imported/relinked media.
 * Project documents must store metadata and hashes, never these runtime URLs.
 */
export function createBrowserMediaRegistry({ URLApi = globalThis.URL } = {}) {
  if (!URLApi || typeof URLApi.createObjectURL !== "function" || typeof URLApi.revokeObjectURL !== "function") {
    throw new TypeError("A URL API with object URL support is required.");
  }
  const entries = new Map();
  let disposed = false;

  function assertActive() {
    if (disposed) throw new Error("Media registry has been disposed.");
  }
  function validateId(mediaId) {
    if (typeof mediaId !== "string" || !mediaId.trim()) throw new TypeError("A non-empty media id is required.");
  }
  function register(mediaId, blob, metadata = {}) {
    assertActive();
    validateId(mediaId);
    if (!blob || typeof blob !== "object" || typeof blob.size !== "number") {
      throw new TypeError("A File or Blob media source is required.");
    }
    const previous = entries.get(mediaId);
    if (previous?.leases > 0) throw new Error("Cannot replace media while it is in use.");
    if (previous) URLApi.revokeObjectURL(previous.url);
    const url = URLApi.createObjectURL(blob);
    entries.set(mediaId, { blob, url, metadata: { ...metadata }, leases: 0 });
    return { mediaId, url, size: blob.size, type: blob.type || "" };
  }
  function resolve(mediaId) {
    assertActive();
    validateId(mediaId);
    const entry = entries.get(mediaId);
    return entry ? { blob: entry.blob, url: entry.url, metadata: { ...entry.metadata } } : null;
  }
  function acquire(mediaId) {
    assertActive();
    const entry = entries.get(mediaId);
    if (!entry) return null;
    entry.leases += 1;
    let released = false;
    return {
      ...resolve(mediaId),
      release() {
        if (released) return;
        released = true;
        entry.leases = Math.max(0, entry.leases - 1);
      },
    };
  }
  function remove(mediaId, { force = false } = {}) {
    assertActive();
    const entry = entries.get(mediaId);
    if (!entry) return false;
    if (entry.leases > 0 && !force) throw new Error("Cannot remove media while it is in use.");
    entries.delete(mediaId);
    URLApi.revokeObjectURL(entry.url);
    return true;
  }
  function clear({ force = false } = {}) {
    assertActive();
    if (!force && [...entries.values()].some(entry => entry.leases > 0)) {
      throw new Error("Cannot clear media while sources are in use.");
    }
    for (const entry of entries.values()) URLApi.revokeObjectURL(entry.url);
    entries.clear();
  }
  function stats() {
    return {
      count: entries.size,
      leased: [...entries.values()].filter(entry => entry.leases > 0).length,
      bytes: [...entries.values()].reduce((sum, entry) => sum + entry.blob.size, 0),
    };
  }
  function dispose() {
    if (disposed) return;
    for (const entry of entries.values()) URLApi.revokeObjectURL(entry.url);
    entries.clear();
    disposed = true;
  }

  return { register, resolve, acquire, remove, clear, stats, dispose };
}
