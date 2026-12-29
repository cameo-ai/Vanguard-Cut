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
  video.addEventListener('loadedmetadata', () => {
    const ratio = video.videoWidth / video.videoHeight;
    if (!ratio) return;
    aspect.value = ratio > 1.2 ? '16:9' : ratio < 0.8 ? '9:16' : '1:1';
    aspect.dispatchEvent(new Event('change', { bubbles: true }));
  });
})();
