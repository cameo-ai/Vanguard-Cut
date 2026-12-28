/**
 * A preview engine that has fallen back after a decode/render error must be
 * recreated on the next project refresh, even when the project ID is unchanged.
 */
export function canReuseTimelinePreviewEngine({ currentProjectId, nextProjectId, hasController, failed }) {
  return currentProjectId === nextProjectId && hasController === true && failed !== true;
}
