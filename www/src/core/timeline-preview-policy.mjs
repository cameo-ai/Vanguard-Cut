/**
 * A preview engine that has fallen back after a decode/render error must be
 * recreated on the next project refresh, even when the project ID is unchanged.
 */
export function canReuseTimelinePreviewEngine({ currentProjectId, nextProjectId, hasController, failed, forceRecreate }) {
  return forceRecreate !== true && currentProjectId === nextProjectId && hasController === true && failed !== true;
}

/**
 * MediaMetadataRetriever is suitable for frame inspection, not continuous
 * playback. Keep the transport stopped until a native streaming decoder exists.
 */
export function canStartContinuousPreview({ hasAndroidFrameOnlyVideo, hasAndroidNativeAudioPending }) {
  return hasAndroidFrameOnlyVideo !== true && hasAndroidNativeAudioPending !== true;
}

/**
 * Android content URIs are not browser-registry entries. Keep audio sources
 * explicitly classified so they can initialize the timeline without being
 * sent to the browser Web Audio mixer or falsely treated as playable.
 */
export function hasAndroidContentUriAudioSources(audioClips = [], mediaById = new Map()) {
  return audioClips.some(clip => {
    const source = mediaById.get(clip.mediaId)?.source;
    return source?.kind === "android-content-uri" && typeof source.uri === "string";
  });
}

/**
 * Audio-only sequences are valid preview projects. A missing video clip must
 * not prevent the audio transport and its audio-master clock from initializing.
 */
export function hasTimelinePreviewContent({ videoClips = [], audioClips = [] } = {}) {
  return videoClips.length > 0 || audioClips.length > 0;
}
