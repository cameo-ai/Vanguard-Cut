/* Overview of the whole timeline above the detailed one. It reads what is drawn, so new row types appear too. */
(() => {
  const tracks = document.getElementById('timelineTracks');
  const outer = tracks?.closest('.timeline');
  if (!outer) return;
  // The tracks area scrolls sideways on desktop; on narrow screens the outer panel does.
  const pane = () => (tracks.scrollWidth > tracks.clientWidth + 1 ? tracks : outer);
  const canvas = document.createElement('canvas');
  canvas.className = 'o-map';
  canvas.title = 'Vista general: toca o arrastra para ir a esa parte';
  canvas.style.cssText = 'display:block;width:100%;height:46px;flex:none;background:#0b0d11;border-radius:6px;margin:2px 0;cursor:pointer;touch-action:none';
  outer.before(canvas);
  const pen = canvas.getContext('2d');
  let total = 1;
  // Horizontal position of an element inside the scrollable timeline.
  const left = element => element.getBoundingClientRect().left - pane().getBoundingClientRect().left + pane().scrollLeft;
  const color = element => element.matches('.vcut-video-clip') ? '#3f8cff' : element.matches('.vcut-clip') ? '#2fbf7f'
    : element.closest('.c-track') ? getComputedStyle(element).backgroundColor : '#888';
  function draw() {
    const width = canvas.clientWidth, height = canvas.clientHeight, scroller = pane();
    if (width) {
      canvas.width = width; canvas.height = height;
      const origin = document.getElementById('ruler');
      const zero = origin ? left(origin) : 0;
      const items = [...tracks.querySelectorAll('.vcut-clip, .c-track button')].filter(item => item.offsetWidth);
      total = Math.max(scroller.clientWidth - zero, ...items.map(item => left(item) + item.offsetWidth - zero)) || 1;
      const rows = [...new Set(items.map(item => Math.round(item.getBoundingClientRect().top)))].sort((a, b) => a - b);
      const rowHeight = Math.max(2, Math.min(9, (height - 4) / (rows.length || 1)));
      for (const item of items) {
        pen.fillStyle = color(item);
        pen.fillRect((left(item) - zero) / total * width, 2 + rows.indexOf(Math.round(item.getBoundingClientRect().top)) * rowHeight,
          Math.max(2, item.offsetWidth / total * width - 1), rowHeight - 1);
      }
      // The part currently visible below, and the playhead.
      pen.strokeStyle = '#c8ff3d'; pen.lineWidth = 2;
      pen.strokeRect(scroller.scrollLeft / total * width + 1, 1, Math.min(width - 2, (scroller.clientWidth - zero) / total * width - 2), height - 2);
      const head = tracks.querySelector('.vcut-playhead');
      if (head) { pen.fillStyle = '#ff5c50'; pen.fillRect((left(head) - zero) / total * width, 0, 2, height); }
    }
  }
  function go(event) {
    const box = canvas.getBoundingClientRect(), scroller = pane();
    const target = Math.max(0, Math.min(1, (event.clientX - box.left) / box.width)) * total;
    scroller.scrollLeft = target - scroller.clientWidth / 2;
    draw();
  }
  canvas.addEventListener('pointerdown', event => { canvas.setPointerCapture(event.pointerId); go(event); });
  canvas.addEventListener('pointermove', event => { if (canvas.hasPointerCapture(event.pointerId)) go(event); });
  setInterval(draw, 150);
})();
