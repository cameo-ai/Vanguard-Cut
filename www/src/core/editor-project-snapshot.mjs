import { createProject } from './project-model.mjs';
import { secondsToFrames } from './timebase.mjs';

const FRAME_RATE = Object.freeze({ numerator: 30, denominator: 1 });

function clampTime(value, max) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return 0;
  return Math.min(number, max);
}

/** Build a versioned project snapshot from the controls currently supported by the legacy editor. */
export function buildEditorProjectSnapshot({
  projectId,
  name = 'Untitled project',
  aspect = '9:16',
  duration = 0,
  trimStart = 0,
  trimEnd = duration,
  media = null,
  text = '',
  fontSize = 34,
  textColor = '#ffffff',
  textPosition = 'center',
  textShadow = true,
  filter = 'none',
  brightness = 100,
  contrast = 100,
  saturation = 100,
  muted = false,
  now = new Date().toISOString(),
} = {}) {
  const dimensions = aspect === '16:9'
    ? { width: 1920, height: 1080 }
    : aspect === '1:1'
      ? { width: 1080, height: 1080 }
      : { width: 1080, height: 1920 };
  const project = createProject({
    id: projectId,
    name: String(name || 'Untitled project'),
    ...dimensions,
    frameRate: FRAME_RATE,
    now,
  });
  project.updatedAt = now;
  project.settings.aspect = aspect;

  const safeDuration = clampTime(duration, Number.MAX_SAFE_INTEGER);
  const sourceIn = clampTime(trimStart, safeDuration);
  const sourceOut = Math.max(sourceIn, clampTime(trimEnd, safeDuration));
  const sourceInFrame = secondsToFrames(sourceIn, FRAME_RATE, 'floor');
  const sourceOutFrame = secondsToFrames(sourceOut, FRAME_RATE, 'ceil');
  const sequence = project.sequences[0];
  const videoTrack = sequence.tracks.find(track => track.type === 'video');
  const audioTrack = sequence.tracks.find(track => track.type === 'audio');
  const textTrack = sequence.tracks.find(track => track.type === 'text');

  if (media && typeof media.name === 'string') {
    const mediaId = 'media-' + projectId;
    project.media.push({
      id: mediaId,
      name: media.name,
      mimeType: String(media.type || 'video/*'),
      size: Number.isSafeInteger(media.size) ? media.size : null,
      lastModified: Number.isFinite(media.lastModified) ? media.lastModified : null,
      source: { kind: 'external-file', path: null, sha256: media.sha256 || null, needsRelink: media.needsRelink !== false },
    });
    if (sourceOutFrame > sourceInFrame) {
      const clip = {
        id: 'clip-video-' + projectId,
        mediaId,
        timelineStartFrame: 0,
        sourceInFrame,
        sourceOutFrame,
        durationFrames: sourceOutFrame - sourceInFrame,
        effects: [{
          type: 'color-adjustment',
          filter,
          brightness: Number(brightness),
          contrast: Number(contrast),
          saturation: Number(saturation),
        }],
      };
      videoTrack.clips.push(clip);
      if (!muted) audioTrack.clips.push({
        id: 'clip-audio-' + projectId,
        mediaId,
        timelineStartFrame: 0,
        sourceInFrame,
        sourceOutFrame,
        durationFrames: sourceOutFrame - sourceInFrame,
        source: 'embedded-video-audio',
      });
    }
  }

  if (String(text).trim()) {
    textTrack.clips.push({
      id: 'clip-text-' + projectId,
      timelineStartFrame: 0,
      durationFrames: Math.max(0, sourceOutFrame - sourceInFrame),
      content: String(text),
      style: {
        fontSize: Number(fontSize),
        color: String(textColor),
        position: ['top', 'center', 'bottom'].includes(textPosition) ? textPosition : 'center',
        shadow: Boolean(textShadow),
      },
    });
  }

  return project;
}
