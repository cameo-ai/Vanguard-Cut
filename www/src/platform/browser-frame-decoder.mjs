/**
 * Bounded HTMLVideoElement decoder and LRU frame cache for browser previews.
 * Each media id owns at most one decoder element; decoded frames are copied into
 * canvases so later seeks cannot mutate frames already handed to the compositor.
 */
export function createBrowserFrameDecoder({
  registry,
  documentRef = globalThis.document,
  maxCachedFrames = 24,
  maxCacheBytes = 64 * 1024 * 1024,
  seekTimeoutMs = 10000,
  createCanvas = (width, height) => {
    const canvas = documentRef.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    return canvas;
  },
} = {}) {
  if (!registry || typeof registry.acquire !== "function") throw new TypeError("A media registry is required.");
  if (!documentRef || typeof documentRef.createElement !== "function") throw new TypeError("A document reference is required.");
  if (!Number.isSafeInteger(maxCachedFrames) || maxCachedFrames < 0) throw new RangeError("maxCachedFrames must be a non-negative integer.");
  if (!Number.isFinite(maxCacheBytes) || maxCacheBytes < 0) throw new RangeError("maxCacheBytes must be non-negative.");
  if (!Number.isFinite(seekTimeoutMs) || seekTimeoutMs <= 0) throw new RangeError("seekTimeoutMs must be positive.");

  const decoders = new Map();
  const cache = new Map();
  const pending = new Map();
  let cacheBytes = 0;
  let disposed = false;

  function assertActive() {
    if (disposed) throw new Error("Frame decoder has been disposed.");
  }
  function cacheKey(layer) {
    return layer.mediaId + ":" + Number(layer.sourceTimeSeconds).toString();
  }
  function touch(key, value) {
    cache.delete(key);
    cache.set(key, value);
  }
  function clearCache() {
    cache.clear();
    cacheBytes = 0;
  }
  function evict() {
    while (cache.size > maxCachedFrames || cacheBytes > maxCacheBytes) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = cache.get(oldestKey);
      cache.delete(oldestKey);
      cacheBytes -= oldest.bytes;
    }
  }
  function getDecoder(mediaId) {
    let entry = decoders.get(mediaId);
    if (entry) return entry;
    const lease = registry.acquire(mediaId);
    if (!lease) return null;
    const video = documentRef.createElement("video");
    video.preload = "auto";
    video.muted = true;
    video.playsInline = true;
    video.src = lease.url;
    entry = { video, lease, metadataPromise: null, busy: Promise.resolve() };
    // Subscribe before load() so a fast metadata event cannot be missed.
    entry.metadataPromise = waitFor(video, "loadedmetadata").catch(error => {
      entry.metadataPromise = null;
      throw error;
    });
    decoders.set(mediaId, entry);
    video.load?.();
    return entry;
  }
  function waitFor(video, eventName, signal) {
    if (signal?.aborted) return Promise.reject(abortError());
    return new Promise((resolve, reject) => {
      let timer;
      const cleanup = () => {
        video.removeEventListener(eventName, onReady);
        video.removeEventListener("error", onError);
        signal?.removeEventListener("abort", onAbort);
        if (timer) clearTimeout(timer);
      };
      const onReady = () => { cleanup(); resolve(); };
      const onError = () => { cleanup(); reject(new Error("Video media could not be decoded.")); };
      const onAbort = () => { cleanup(); reject(abortError()); };
      video.addEventListener(eventName, onReady, { once: true });
      video.addEventListener("error", onError, { once: true });
      signal?.addEventListener("abort", onAbort, { once: true });
      timer = setTimeout(() => { cleanup(); reject(new Error("Timed out waiting for video " + eventName + ".")); }, seekTimeoutMs);
    });
  }
  async function ensureMetadata(entry, signal) {
    const video = entry.video;
    if (video.readyState >= 1 && Number.isFinite(video.duration)) return;
    if (!entry.metadataPromise) {
      entry.metadataPromise = waitFor(video, "loadedmetadata").catch(error => {
        entry.metadataPromise = null;
        throw error;
      });
    }
    await entry.metadataPromise;
    if (signal?.aborted) throw abortError();
  }
  async function decode(layer, signal) {
    const entry = getDecoder(layer.mediaId);
    if (!entry) return null;
    const video = entry.video;
    await ensureMetadata(entry, signal);
    if (signal?.aborted) throw abortError();
    const duration = Number.isFinite(video.duration) ? video.duration : 0;
    const target = Math.max(0, duration > 0 ? Math.min(duration, layer.sourceTimeSeconds) : layer.sourceTimeSeconds);
    if (!Number.isFinite(target)) throw new TypeError("A finite source time is required.");
    if (Math.abs((video.currentTime || 0) - target) > 0.0000001) {
      const seeked = waitFor(video, "seeked", signal);
      video.currentTime = target;
      await seeked;
    }
    if (signal?.aborted) throw abortError();
    if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
      await waitFor(video, "loadeddata", signal);
    }
    // "seeked" confirms the seek operation, not that the browser has submitted
    // the corresponding decoded frame for presentation. Prefer rVFC when the
    // platform supports it; retain the readyState fallback for older engines.
    await waitForPresentedFrame(video, signal);
    const canvas = createCanvas(video.videoWidth, video.videoHeight);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not create a 2D canvas context.");
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    return { canvas, bytes: canvas.width * canvas.height * 4 };
  }
  async function getFrame(layer, { signal } = {}) {
    assertActive();
    if (!layer || typeof layer.mediaId !== "string" || !layer.mediaId) throw new TypeError("A video layer with mediaId is required.");
    if (!Number.isFinite(layer.sourceTimeSeconds) || layer.sourceTimeSeconds < 0) throw new RangeError("sourceTimeSeconds must be a non-negative finite number.");
    const key = cacheKey(layer);
    const cached = cache.get(key);
    if (cached) {
      touch(key, cached);
      return cached.canvas;
    }
    if (pending.has(key)) return pending.get(key);
    const task = (async () => {
      const decoder = getDecoder(layer.mediaId);
      if (!decoder) return null;
      // Serialize seeks per source so concurrent clips cannot race one decoder element.
      const operation = decoder.busy.then(() => decode(layer, signal));
      decoder.busy = operation.catch(() => {});
      const result = await operation;
      if (!result || disposed) return null;
      if (maxCachedFrames > 0 && result.bytes <= maxCacheBytes) {
        cache.set(key, result);
        cacheBytes += result.bytes;
        evict();
      }
      return result.canvas;
    })().finally(() => pending.delete(key));
    pending.set(key, task);
    return task;
  }
  function stats() {
    return { decoderCount: decoders.size, cachedFrames: cache.size, cacheBytes, pendingFrames: pending.size };
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    clearCache();
    for (const { video, lease } of decoders.values()) {
      video.pause?.();
      video.removeAttribute?.("src");
      video.load?.();
      lease.release();
    }
    decoders.clear();
    pending.clear();
  }
  return { getFrame, stats, clearCache, dispose };
}

function waitForPresentedFrame(video, signal) {
  if (typeof video.requestVideoFrameCallback !== "function") return Promise.resolve();
  if (signal?.aborted) return Promise.reject(abortError());
  return new Promise((resolve, reject) => {
    let timer;
    let callbackId;
    const cleanup = () => {
      if (timer) clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      if (callbackId !== undefined) video.cancelVideoFrameCallback?.(callbackId);
    };
    const onAbort = () => { cleanup(); reject(abortError()); };
    signal?.addEventListener("abort", onAbort, { once: true });
    timer = setTimeout(() => {
      // Android WebView may never fire this callback for an off-screen video. The seek
      // has already completed, so draw the current frame instead of failing the preview.
      cleanup();
      resolve();
    }, 500);
    callbackId = video.requestVideoFrameCallback(() => {
      cleanup();
      resolve();
    });
  });
}

function abortError() {
  if (typeof DOMException === "function") return new DOMException("The operation was aborted.", "AbortError");
  const error = new Error("The operation was aborted.");
  error.name = "AbortError";
  return error;
}
