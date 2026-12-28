const MEDIA_URI_PATTERN = /^(content|file):\/\//i;

/**
 * Thin, validated bridge to the Android MediaExtractor/MediaCodec plugin.
 * Browser and desktop callers can detect the missing native bridge and keep
 * using their existing platform media adapters.
 */
export function createAndroidMediaEngine({
  plugin = globalThis.Capacitor?.Plugins?.VanguardMediaEngine,
} = {}) {
  const isAvailable = () => Boolean(
    plugin &&
    typeof plugin.getCapabilities === "function" &&
    typeof plugin.inspectMedia === "function"
  );

  function requirePlugin() {
    if (!isAvailable()) throw new Error("The Vanguard native Android media engine is unavailable on this platform.");
  }

  async function getCapabilities() {
    requirePlugin();
    const result = await plugin.getCapabilities();
    if (!result || result.platform !== "android" ||
        !Array.isArray(result.videoDecoders) || !Array.isArray(result.videoEncoders)) {
      throw new Error("The Android media engine returned an invalid capability report.");
    }
    return result;
  }

  async function inspectMedia(uri) {
    if (typeof uri !== "string" || !MEDIA_URI_PATTERN.test(uri)) {
      throw new TypeError("Media inspection requires a content:// or file:// URI.");
    }
    requirePlugin();
    const result = await plugin.inspectMedia({ uri });
    if (!result || result.uri !== uri || !Array.isArray(result.tracks) ||
        !Number.isSafeInteger(result.trackCount) || result.trackCount !== result.tracks.length ||
        !Number.isFinite(result.durationUs) || result.durationUs < 0) {
      throw new Error("The Android media engine returned invalid media metadata.");
    }
    for (const track of result.tracks) {
      if (!track || !Number.isSafeInteger(track.index) || typeof track.mimeType !== "string") {
        throw new Error("The Android media engine returned an invalid track descriptor.");
      }
    }
    return result;
  }

  return Object.freeze({ isAvailable, getCapabilities, inspectMedia });
}
