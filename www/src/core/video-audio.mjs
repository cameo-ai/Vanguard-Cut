/**
 * The timeline plan only lists audio tracks. This adds each visible video clip's own
 * sound, unless the same file already plays from an audio track.
 */
export function withVideoAudio(plan, project) {
  const sequence = project?.sequences?.find(item => item.id === plan.sequenceId);
  if (!sequence) return plan;
  if (sequence.tracks.some(track => track.type === "audio" && track.solo === true && !track.muted)) return plan;
  const nameOf = id => project.media?.find(media => media.id === id)?.name ?? id;
  const playing = new Set((plan.audioLayers || []).map(layer => nameOf(layer.mediaId)));
  const rate = plan.frameRate;
  const seconds = frames => frames * rate.denominator / rate.numerator;
  const extra = [];
  for (const layer of plan.videoLayers || []) {
    const track = sequence.tracks.find(item => item.id === layer.trackId);
    const clip = track?.clips.find(item => item.id === layer.clipId);
    if (!clip || !layer.mediaId || track.muted || clip.muted || playing.has(nameOf(layer.mediaId))) continue;
    extra.push({ ...layer, gain: globalThis.vanguardFade?.(clip.id, seconds(layer.offsetFrames), seconds(clip.durationFrames)).audio ?? 1, trackGain: 1, pan: 0, clipPan: 0,
      remainingDurationSeconds: seconds(clip.durationFrames - layer.offsetFrames),
      clipDurationSeconds: seconds(clip.durationFrames) });
  }
  return extra.length ? { ...plan, audioLayers: [...(plan.audioLayers || []), ...extra] } : plan;
}
