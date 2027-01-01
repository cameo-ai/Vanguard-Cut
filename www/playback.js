/* While playing one file, show the native player: it is far smoother than decoding frame by frame.
   Also offers the export formats this computer can record. */
(() => {
  const frame = document.getElementById('videoFrame'), video = document.getElementById('video');
  let last = 0, moved = 0;
  function tick(time) {
    const position = window.vanguardTimelineFrame ?? 0, rate = window.vanguardFps || 30;
    if (position !== last) { if (position > last && position - last < rate / 2) moved = time; last = position; }
    const playing = time - moved < 250;
    const project = window.vanguardAutosave?.getProjectSnapshot?.();
    const clip = window.vanguardTimelineClips?.().find(item => position >= item.timelineStartFrame && position < item.timelineStartFrame + item.durationFrames);
    const same = clip && project?.media.find(item => item.id === clip.mediaId)?.name === document.getElementById('clipName')?.textContent;
    const smooth = Boolean(playing && same && video.currentSrc && !clip.timeRemap);
    if (smooth) {
      const wanted = (clip.sourceInFrame + position - clip.timelineStartFrame) / rate;
      if (Math.abs(video.currentTime - wanted) > 0.3) video.currentTime = wanted;
      video.muted = true; // The timeline mixer is already playing the sound.
      if (video.paused) video.play().catch(() => {});
    } else if (frame.classList.contains('vc-smooth')) {
      video.pause(); video.muted = false;
    }
    frame.classList.toggle('vc-smooth', smooth);
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);

  const formats = [['MP4 (H.264)', ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4;codecs=avc1,opus', 'video/mp4']],
    ['WebM (VP9)', ['video/webm;codecs=vp9,opus']], ['WebM (VP8)', ['video/webm;codecs=vp8,opus', 'video/webm']]]
    .map(([name, types]) => [name, types.filter(type => window.MediaRecorder?.isTypeSupported(type))]).filter(([, types]) => types.length);
  const select = document.createElement('select');
  formats.forEach(([name], i) => select.append(new Option(name, i)));
  const label = Object.assign(document.createElement('label'), { className: 'field-label', textContent: 'Formato' });
  document.getElementById('exportQuality').after(label, select);
  window.vanguardMimes = () => formats[select.value]?.[1] || ['video/webm'];
})();

// Timeline overview, kept in its own file.
document.head.append(Object.assign(document.createElement('script'), { src: 'overview.js' }));
