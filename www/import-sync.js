/* "Importar video" also adds the clip to the timeline, and the canvas follows the video shape. */
(() => {
  const single = document.getElementById('videoInput'), many = document.getElementById('multiMediaInput'),
    video = document.getElementById('video'), aspect = document.getElementById('aspect');
  single.addEventListener('change', () => {
    const file = single.files?.[0];
    if (!file?.type.startsWith('video/')) return;
    const transfer = new DataTransfer();
    transfer.items.add(file);
    many.files = transfer.files;
    many.dispatchEvent(new Event('change', { bubbles: true }));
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
