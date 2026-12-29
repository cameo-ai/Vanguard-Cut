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
export function canStartContinuousPreview({ hasAndroidFrameOnlyVideo }) {
  return hasAndroidFrameOnlyVideo !== true;
}

/**
 * Audio-only sequences are valid preview projects. A missing video clip must
 * not prevent the audio transport and its audio-master clock from initializing.
 */
export function hasTimelinePreviewContent({ videoClips = [], audioClips = [] } = {}) {
  return videoClips.length > 0 || audioClips.length > 0;
}
