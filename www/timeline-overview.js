/* Whole-project strip above the timeline. The timeline stays as the detail view; dragging here moves it.
   It reads the blocks already on screen, so new kinds of rows show up without changes. */
(() => {
  const tracks = document.getElementById('timelineTracks'), timeline = tracks?.closest('.timeline');
  if (!timeline) return;
  const canvas = Object.assign(document.createElement('canvas'), { className: 'o-strip', title: 'Vista general: haz clic o arrastra para moverte' });
  canvas.setAttribute('aria-label', 'Vista general de la línea de tiempo');
  timeline.before(canvas);
  const colorOf = block => block.matches('.f-block') ? '#22b8c8' : block.matches('.s-block') ? '#e58ad0' : block.matches('.t-block') ? '#8b66ff'
    : block.closest('[data-track-type="audio"]') ? '#39a47e' : block.closest('[data-track-type="video"]') ? '#4b82f4' : '#d08a4a';
  let view = null;
  function measure() {
    const host = tracks.getBoundingClientRect();
    const place = node => {
      const box = node.getBoundingClientRect();
      return { x: box.left - host.left + tracks.scrollLeft, y: box.top - host.top, w: box.width, h: box.height };
    };
    const blocks = [...tracks.querySelectorAll('.vcut-clip, .c-track button')].map(node => ({ ...place(node), color: colorOf(node) })).filter(item => item.w > 0);
    // The whole project: up to the last block, and never less than what is visible.
    const width = Math.max(tracks.clientWidth, ...blocks.map(item => item.x + item.w));
    return { blocks, width, height: Math.max(1, host.height) };
  }
  function draw() {
    if (!canvas.clientWidth) return;
    const ratio = window.devicePixelRatio || 1, w = canvas.clientWidth, h = canvas.clientHeight;
    if (canvas.width !== Math.round(w * ratio)) { canvas.width = Math.round(w * ratio); canvas.height = Math.round(h * ratio); }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, w, h);
    view = measure();
    const sx = w / view.width, sy = h / view.height;
    for (const item of view.blocks) { ctx.fillStyle = item.color; ctx.fillRect(item.x * sx, item.y * sy, Math.max(2, item.w * sx - 1), Math.max(2, item.h * sy - 1)); }
    const head = tracks.querySelector('.vcut-playhead');
    if (head) { ctx.fillStyle = '#ff5c50'; ctx.fillRect(parseFloat(head.style.left || 0) * sx, 0, 2, h); }
    // The part shown in detail below.
    const left = tracks.scrollLeft * sx, size = Math.min(w, tracks.clientWidth * sx);
    const top = timeline.scrollTop * sy, tall = Math.min(h - top, timeline.clientHeight * sy);
    ctx.fillStyle = 'rgba(255,255,255,.10)'; ctx.fillRect(left, top, size, tall);
    ctx.strokeStyle = '#eef1f7'; ctx.strokeRect(left + .5, top + .5, size - 1, tall - 1);
  }
  function jump(event) {
    if (!view) return;
    const box = canvas.getBoundingClientRect();
    const x = (event.clientX - box.left) / box.width * view.width, y = (event.clientY - box.top) / box.height * view.height;
    tracks.scrollLeft = x - tracks.clientWidth / 2;
    timeline.scrollTop = y - timeline.clientHeight / 2;
    draw();
  }
  canvas.addEventListener('pointerdown', event => { event.preventDefault(); canvas.setPointerCapture(event.pointerId); jump(event); });
  canvas.addEventListener('pointermove', event => { if (canvas.hasPointerCapture(event.pointerId)) jump(event); });
  tracks.addEventListener('scroll', draw);
  timeline.addEventListener('scroll', draw);
  setInterval(draw, 200);
})();
