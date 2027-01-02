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
    typeof plugin.inspectMedia === "function" &&
    typeof plugin.decodeVideoFrame === "function" &&
    typeof plugin.pickMedia === "function" &&
    typeof plugin.hashMedia === "function"
  );

  function requirePlugin() {
    if (!isAvailable()) throw new Error("The Vanguard native Android media engine is unavailable on this platform.");
  }

  function requireAudioDecoder() {
    requirePlugin();
    if (typeof plugin.openAudioDecoder !== "function" ||
        typeof plugin.readAudioPcmChunk !== "function" ||
        typeof plugin.seekAudioDecoder !== "function" ||
        typeof plugin.closeAudioDecoder !== "function") {
      throw new Error("The native Android audio decoder session API is unavailable.");
    }
  }

  function requireNativeAudioPlayback() {
    requireAudioDecoder();
    if (typeof plugin.startAudioPlayback !== "function" ||
        typeof plugin.setAudioPlaybackPaused !== "function" ||
        typeof plugin.getAudioPlaybackClock !== "function") {
      throw new Error("The native Android AudioTrack playback API is unavailable.");
    }
  }

  async function getCapabilities() {
    requirePlugin();
    const result = await plugin.getCapabilities();
    if (!result || result.platform !== "android" ||
        !Number.isSafeInteger(result.apiLevel) || result.apiLevel < 1 ||
        !Array.isArray(result.videoDecoders) || !Array.isArray(result.videoEncoders) ||
        !Array.isArray(result.audioDecoders) || !Array.isArray(result.audioEncoders)) {
      throw new Error("The Android media engine returned an invalid capability report.");
    }
    for (const [kind, codecs] of Object.entries({
      videoDecoders: result.videoDecoders,
      videoEncoders: result.videoEncoders,
      audioDecoders: result.audioDecoders,
      audioEncoders: result.audioEncoders,
    })) {
      for (const codec of codecs) {
        if (!codec || typeof codec.name !== "string" || !codec.name ||
            typeof codec.mimeType !== "string" ||
            !codec.mimeType.startsWith(kind.startsWith("video") ? "video/" : "audio/")) {
          throw new Error("The Android media engine returned an invalid " + kind + " codec descriptor.");
        }
        if (kind.startsWith("audio")) {
          if (codec.maxInputChannelCount !== undefined &&
              (!Number.isSafeInteger(codec.maxInputChannelCount) || codec.maxInputChannelCount < 1)) {
            throw new Error("The Android media engine returned invalid audio channel capabilities.");
          }
          if (codec.supportedSampleRates !== undefined &&
              (!Array.isArray(codec.supportedSampleRates) ||
               codec.supportedSampleRates.some(rate => !Number.isSafeInteger(rate) || rate < 1))) {
            throw new Error("The Android media engine returned invalid audio sample-rate capabilities.");
          }
        }
      }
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


  async function decodeVideoFrame(uri, {
    timeUs = 0,
    maxWidth = 1280,
    maxHeight = 720,
    quality = 82,
  } = {}) {
    if (typeof uri !== "string" || !MEDIA_URI_PATTERN.test(uri)) {
      throw new TypeError("Frame decoding requires a content:// or file:// URI.");
    }
    if (!Number.isSafeInteger(timeUs) || timeUs < 0) {
      throw new RangeError("timeUs must be a non-negative safe integer.");
    }
    if (!Number.isSafeInteger(maxWidth) || maxWidth < 64 || maxWidth > 4096 ||
        !Number.isSafeInteger(maxHeight) || maxHeight < 64 || maxHeight > 4096) {
      throw new RangeError("Frame dimensions must be integers between 64 and 4096.");
    }
    if (!Number.isSafeInteger(quality) || quality < 50 || quality > 90) {
      throw new RangeError("JPEG quality must be an integer between 50 and 90.");
    }
    requirePlugin();
    const result = await plugin.decodeVideoFrame({ uri, timeUs, maxWidth, maxHeight, quality });
    if (!result || result.uri !== uri || result.timeUs !== timeUs ||
        !Number.isSafeInteger(result.width) || result.width < 1 || result.width > maxWidth ||
        !Number.isSafeInteger(result.height) || result.height < 1 || result.height > maxHeight ||
        result.mimeType !== "image/jpeg" ||
        typeof result.dataBase64 !== "string" || !result.dataBase64 ||
        result.dataBase64.length > 12 * 1024 * 1024) {
      throw new Error("The Android media engine returned invalid decoded-frame data.");
    }
    return Object.freeze({
      ...result,
      dataUrl: "data:image/jpeg;base64," + result.dataBase64,
    });
  }



  async function hashMedia(uri) {
    if (typeof uri !== "string" || !MEDIA_URI_PATTERN.test(uri)) {
      throw new TypeError("Media hashing requires a content:// or file:// URI.");
    }
    requirePlugin();
    const result = await plugin.hashMedia({ uri });
    if (!result || result.uri !== uri || typeof result.sha256 !== "string" ||
        !/^[a-f0-9]{64}$/i.test(result.sha256) ||
        !Number.isSafeInteger(result.size) || result.size < 0) {
      throw new Error("The Android media engine returned invalid SHA-256 metadata.");
    }
    return Object.freeze({ sha256: result.sha256.toLowerCase(), size: result.size });
  }

  async function pickMedia({ kind = "video" } = {}) {
    if (kind !== "video" && kind !== "audio") {
      throw new TypeError("Media kind must be video or audio.");
    }
    requirePlugin();
    const result = await plugin.pickMedia({ kind });
    if (!result || typeof result.cancelled !== "boolean") {
      throw new Error("The Android media engine returned an invalid media picker result.");
    }
    if (result.cancelled) return Object.freeze({ cancelled: true });
    if (typeof result.uri !== "string" || !/^content:\/\//i.test(result.uri) ||
        typeof result.name !== "string" || !result.name ||
        typeof result.mimeType !== "string" || !result.mimeType ||
        result.persistedReadPermission !== true ||
        (result.size !== undefined && (!Number.isSafeInteger(result.size) || result.size < 0))) {
      throw new Error("The Android media engine returned invalid selected-media metadata.");
    }
    return Object.freeze({ ...result });
  }

  async function openAudioDecoder(uri, { trackIndex } = {}) {
    if (typeof uri !== "string" || !MEDIA_URI_PATTERN.test(uri)) throw new TypeError("Audio decoding requires a content:// or file:// URI.");
    if (trackIndex !== undefined && (!Number.isSafeInteger(trackIndex) || trackIndex < 0)) throw new RangeError("trackIndex must be a non-negative safe integer.");
    requireAudioDecoder();
    const result = await plugin.openAudioDecoder({ uri, ...(trackIndex === undefined ? {} : { trackIndex }) });
    if (!result || typeof result.sessionId !== "string" || !result.sessionId ||
        !Number.isSafeInteger(result.trackIndex) || result.trackIndex < 0 ||
        typeof result.mimeType !== "string" || !result.mimeType.startsWith("audio/") ||
        !Number.isSafeInteger(result.sampleRate) || result.sampleRate < 0 ||
        !Number.isSafeInteger(result.channelCount) || result.channelCount < 0 ||
        !Number.isFinite(result.durationUs) || result.durationUs < 0) {
      throw new Error("The Android media engine returned invalid audio decoder session metadata.");
    }
    return Object.freeze({ ...result });
  }

  async function readAudioPcmChunk(sessionId, { maxBytes = 65536 } = {}) {
    if (typeof sessionId !== "string" || !sessionId) throw new TypeError("A decoder session ID is required.");
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 1024 || maxBytes > 262144) throw new RangeError("maxBytes must be an integer between 1024 and 262144.");
    requireAudioDecoder();
    const result = await plugin.readAudioPcmChunk({ sessionId, maxBytes });
    if (!result || typeof result.dataBase64 !== "string" ||
        result.dataBase64.length > Math.ceil(maxBytes * 4 / 3) + 8 ||
        typeof result.eos !== "boolean" || typeof result.pending !== "boolean" ||
        (result.dataBase64.length > 0 &&
          (!Number.isFinite(result.presentationTimeUs) || result.presentationTimeUs < 0 ||
           !Number.isSafeInteger(result.sampleRate) || result.sampleRate < 1 ||
           !Number.isSafeInteger(result.channelCount) || result.channelCount < 1 ||
           !Number.isSafeInteger(result.pcmEncoding)))) {
      throw new Error("The Android media engine returned an invalid PCM decoder block.");
    }
    return Object.freeze({ ...result });
  }

  async function seekAudioDecoder(sessionId, timeUs) {
    if (typeof sessionId !== "string" || !sessionId) throw new TypeError("A decoder session ID is required.");
    if (!Number.isSafeInteger(timeUs) || timeUs < 0) throw new RangeError("timeUs must be a non-negative safe integer.");
    requireAudioDecoder();
    const result = await plugin.seekAudioDecoder({ sessionId, timeUs });
    if (!result || result.sessionId !== sessionId || result.timeUs !== timeUs || result.flushed !== true) throw new Error("The Android media engine returned an invalid audio decoder seek result.");
    return Object.freeze({ ...result });
  }

  async function closeAudioDecoder(sessionId) {
    if (typeof sessionId !== "string" || !sessionId) throw new TypeError("A decoder session ID is required.");
    requireAudioDecoder();
    const result = await plugin.closeAudioDecoder({ sessionId });
    if (!result || result.sessionId !== sessionId || result.closed !== true) throw new Error("The Android media engine returned an invalid audio decoder close result.");
    return Object.freeze({ ...result });
  }

  async function startAudioPlayback(sessionId, { useNativeMixer = false } = {}) {
    if (typeof sessionId !== "string" || !sessionId) throw new TypeError("A decoder session ID is required.");
    requireNativeAudioPlayback();
    const result = await plugin.startAudioPlayback({ sessionId, ...(useNativeMixer === true ? { useNativeMixer: true } : {}) });
    if (!result || result.sessionId !== sessionId ||
        !["preparing", "playing"].includes(result.state)) {
      throw new Error("The Android media engine returned an invalid native audio playback start result.");
    }
    return Object.freeze({ ...result });
  }

  async function setAudioPlaybackPaused(sessionId, paused) {
    if (typeof sessionId !== "string" || !sessionId) throw new TypeError("A decoder session ID is required.");
    if (typeof paused !== "boolean") throw new TypeError("paused must be a boolean.");
    requireNativeAudioPlayback();
    const result = await plugin.setAudioPlaybackPaused({ sessionId, paused });
    if (!result || result.sessionId !== sessionId ||
        !["preparing", "playing", "paused"].includes(result.state)) {
      throw new Error("The Android media engine returned an invalid native audio playback state.");
    }
    return Object.freeze({ ...result });
  }

  async function getAudioPlaybackClock(sessionId) {
    if (typeof sessionId !== "string" || !sessionId) throw new TypeError("A decoder session ID is required.");
    requireNativeAudioPlayback();
    const result = await plugin.getAudioPlaybackClock({ sessionId });
    if (!result || result.sessionId !== sessionId ||
        typeof result.state !== "string" ||
        !Number.isFinite(result.positionUs) || result.positionUs < 0 ||
        typeof result.timestampValid !== "boolean" ||
        (result.timestampValid && (!Number.isFinite(result.timestampNanoTime) || result.timestampNanoTime < 0))) {
      throw new Error("The Android media engine returned an invalid native audio playback clock.");
    }
    return Object.freeze({ ...result });
  }

  return Object.freeze({
    isAvailable, getCapabilities, inspectMedia, decodeVideoFrame, pickMedia, hashMedia,
    openAudioDecoder, readAudioPcmChunk, seekAudioDecoder, closeAudioDecoder,
    startAudioPlayback, setAudioPlaybackPaused, getAudioPlaybackClock,
  });
}
