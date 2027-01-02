/**
 * Android frame adapter for the timeline compositor.
 *
 * Resolves project media IDs to persistent content:// URIs, asks the native
 * bridge for bounded JPEG frames and returns decoded Image objects drawable by
 * CanvasRenderingContext2D. The cache is bounded by frame count and bytes.
 */
export function createAndroidFrameDecoder({
  engine,
  mediaById,
  imageFactory = () => new Image(),
  maxCachedFrames = 12,
  maxCacheBytes = 48 * 1024 * 1024,
  maxWidth = 1280,
  maxHeight = 720,
} = {}) {
  if (!engine || typeof engine.decodeVideoFrame !== "function") throw new TypeError("An Android media engine is required.");
  if (!(mediaById instanceof Map)) throw new TypeError("A media lookup map is required.");
  if (typeof imageFactory !== "function") throw new TypeError("An image factory is required.");
  if (!Number.isSafeInteger(maxCachedFrames) || maxCachedFrames < 0) throw new RangeError("maxCachedFrames must be a non-negative integer.");
  if (!Number.isSafeInteger(maxCacheBytes) || maxCacheBytes < 0) throw new RangeError("maxCacheBytes must be a non-negative integer.");
  if (!Number.isSafeInteger(maxWidth) || maxWidth < 64 || maxWidth > 4096 ||
      !Number.isSafeInteger(maxHeight) || maxHeight < 64 || maxHeight > 4096) {
    throw new RangeError("Frame dimensions must be integers between 64 and 4096.");
  }

  const cache = new Map();
  const pending = new Map();
  let cacheBytes = 0;
  let disposed = false;

  function assertActive() {
    if (disposed) throw new Error("Android frame decoder has been disposed.");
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
  function decodeImage(dataUrl, signal) {
    if (signal?.aborted) return Promise.reject(abortError());
    return new Promise((resolve, reject) => {
      const image = imageFactory();
      let settled = false;
      const cleanup = () => {
        image.removeEventListener?.("load", onLoad);
        image.removeEventListener?.("error", onError);
        signal?.removeEventListener("abort", onAbort);
      };
      const finish = (error) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (error) reject(error);
        else resolve(image);
      };
      const onLoad = () => finish();
      const onError = () => finish(new Error("Android returned a JPEG frame that WebView could not decode."));
      const onAbort = () => finish(abortError());
      image.addEventListener?.("load", onLoad, { once: true });
      image.addEventListener?.("error", onError, { once: true });
      signal?.addEventListener("abort", onAbort, { once: true });
      image.src = dataUrl;
      if (typeof image.decode === "function") {
        image.decode().then(() => finish(), error => {
          // Some WebViews reject decode() even though the load event succeeds.
          if (image.complete && image.naturalWidth > 0) finish();
          else finish(error instanceof Error ? error : new Error("Android JPEG frame decode failed."));
        });
      } else if (image.complete && image.naturalWidth > 0) {
        finish();
      }
    });
  }

  async function getFrame(layer, { signal } = {}) {
    assertActive();
    if (!layer || typeof layer.mediaId !== "string" || !layer.mediaId.trim()) throw new TypeError("A video layer with mediaId is required.");
    if (!Number.isFinite(layer.sourceTimeSeconds) || layer.sourceTimeSeconds < 0) throw new RangeError("sourceTimeSeconds must be a non-negative finite number.");
    if (signal?.aborted) throw abortError();
    const media = mediaById.get(layer.mediaId);
    const uri = media?.source?.kind === "android-content-uri" ? media.source.uri : null;
    if (typeof uri !== "string" || !uri.startsWith("content://")) return null;
    const timeUs = Math.max(0, Math.round(layer.sourceTimeSeconds * 1_000_000));
    const key = layer.mediaId + ":" + timeUs;
    const cached = cache.get(key);
    if (cached) {
      cache.delete(key);
      cache.set(key, cached);
      return cached.image;
    }
    if (pending.has(key)) return pending.get(key);
    const task = (async () => {
      const frame = await engine.decodeVideoFrame(uri, { timeUs, maxWidth, maxHeight });
      if (signal?.aborted) throw abortError();
      const image = await decodeImage(frame.dataUrl, signal);
      if (disposed) return null;
      const bytes = Math.max(1, frame.width * frame.height * 4);
      if (maxCachedFrames > 0 && bytes <= maxCacheBytes) {
        cache.set(key, { image, bytes });
        cacheBytes += bytes;
        evict();
      }
      return image;
    })().finally(() => pending.delete(key));
    pending.set(key, task);
    return task;
  }

  function stats() {
    return { cachedFrames: cache.size, cacheBytes, pendingFrames: pending.size };
  }
  function clearCache() {
    cache.clear();
    cacheBytes = 0;
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    clearCache();
    pending.clear();
  }
  return { getFrame, stats, clearCache, dispose };
}

function abortError() {
  if (typeof DOMException === "function") return new DOMException("The operation was aborted.", "AbortError");
  const error = new Error("The operation was aborted.");
  error.name = "AbortError";
  return error;
}
