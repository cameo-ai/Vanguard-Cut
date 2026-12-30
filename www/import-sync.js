/* "Importar video" also adds the clip to the timeline, and the canvas follows the video shape. */
(() => {
  const single = document.getElementById('videoInput'), many = document.getElementById('multiMediaInput'),
    video = document.getElementById('video'), aspect = document.getElementById('aspect');
  // Add to the timeline once the player has read the file, so its duration is already known.
  let pending = null;
  single.addEventListener('change', () => { pending = single.files?.[0] || null; });
  video.addEventListener('loadedmetadata', () => {
    const file = pending;
    pending = null;
    if (!file?.type.startsWith('video/') || !Number.isFinite(video.duration)) return;
    const duration = video.duration;
    // The classic editor may add the clip by itself; wait, and only add it if it is missing.
    setTimeout(() => {
      const project = window.vanguardAutosave?.getProjectSnapshot?.();
      const onTimeline = project?.sequences[0].tracks.some(track => track.type === 'video' &&
        track.clips.some(clip => project.media.find(media => media.id === clip.mediaId)?.name === file.name));
      if (onTimeline) return;
      window.vanguardNextDuration = duration;
      const transfer = new DataTransfer();
      transfer.items.add(file);
      many.files = transfer.files;
      many.dispatchEvent(new Event('change', { bubbles: true }));
    }, 1500);
  });
  // Show the clip volume in decibels as well as percent.
  const gain = document.getElementById('audioGain'), readout = document.getElementById('audioGainOut');
  const decibels = () => {
    const value = Number(gain.value) / 100;
    readout.textContent = gain.value + '% · ' + (value ? (20 * Math.log10(value)).toFixed(1) + ' dB' : 'silencio');
  };
  for (const type of ['input', 'change']) document.addEventListener(type, () => queueMicrotask(decibels));
  document.addEventListener('click', () => setTimeout(decibels));
  video.addEventListener('loadedmetadata', () => {
    const ratio = video.videoWidth / video.videoHeight;
    if (!ratio || window.vanguardShapeChosen) return;
    aspect.value = ratio > 1.2 ? '16:9' : ratio < 0.8 ? '9:16' : '1:1';
    aspect.dispatchEvent(new Event('change', { bubbles: true }));
  });
})();
