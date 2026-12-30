/* Title style presets plus a selection frame with a resize handle. */
(() => {
  const $ = id => document.getElementById(id);
  const frame = $('videoFrame'), title = $('titleOverlay'), text = $('overlayText'), size = $('fontSize');
  const sans = 'system-ui, sans-serif', heavy = '"Arial Black", system-ui, sans-serif',
    tall = 'Impact, "Roboto Condensed", sans-serif-condensed, sans-serif', serif = 'Georgia, serif', mono = 'Consolas, monospace';
  const presets = [['Simple', sans, '#ffffff'], ['Grande', heavy, '#ffffff'], ['Contorno', heavy, '#ffffff', '#000000'],
    ['Amarillo', heavy, '#ffe000', '#000000'], ['ALTO', tall, '#ffffff'], ['Coral', tall, '#ff5c50', '#ffffff'],
    ['Historia', serif, '#ffffff'], ['Capítulo', serif, '#f3e7c9'], ['Neón', sans, '#5ffbf1', '#0a4f6e'],
    ['Lima', heavy, '#c8ff3d', '#102000'], ['Rosa', sans, '#ff6fb5', '#ffffff'], ['Código', mono, '#7dff9b', '#000000']];
  const gallery = Object.assign(document.createElement('div'), { className: 't-gallery' });
  for (const [name, font, color, stroke] of presets) {
    const button = Object.assign(document.createElement('button'), { type: 'button', textContent: name });
    Object.assign(button.style, { fontFamily: font, color, webkitTextStroke: stroke ? '3px ' + stroke : '0', paintOrder: 'stroke fill' });
    button.onclick = () => {
      window.vanguardTextStyle = { font, stroke };
      Object.assign(title.style, { fontFamily: font, webkitTextStroke: stroke ? '.16em ' + stroke : '0', paintOrder: 'stroke fill' });
      if (!text.value.trim()) { text.value = 'Tu texto'; text.dispatchEvent(new Event('input', { bubbles: true })); }
      $('textColor').value = color;
      $('textColor').dispatchEvent(new Event('input', { bubbles: true }));
    };
    gallery.append(button);
  }
  (text.closest('label') || text).before(gallery);

  const handle = Object.assign(document.createElement('div'), { className: 't-handle' });
  frame.append(handle);
  const place = () => {
    handle.hidden = title.hidden || !title.offsetWidth;
    if (handle.hidden) return;
    const box = title.getBoundingClientRect(), base = frame.getBoundingClientRect();
    handle.style.left = box.right - base.left - 9 + 'px';
    handle.style.top = box.bottom - base.top - 9 + 'px';
  };
  new MutationObserver(place).observe(title, { attributes: true, childList: true });
  new ResizeObserver(place).observe(frame);
  let start = null;
  const distance = event => {
    const box = title.getBoundingClientRect();
    return Math.hypot(event.clientX - (box.left + box.width / 2), event.clientY - (box.top + box.height / 2));
  };
  handle.addEventListener('pointerdown', event => {
    event.preventDefault(); event.stopPropagation();
    handle.setPointerCapture(event.pointerId);
    start = { distance: distance(event) || 1, size: Number(size.value) };
  });
  handle.addEventListener('pointermove', event => {
    if (!start) return;
    size.value = start.size * distance(event) / start.distance;
    size.dispatchEvent(new Event('input', { bubbles: true }));
    place();
  });
  for (const type of ['pointerup', 'pointercancel']) handle.addEventListener(type, () => { start = null; });
  frame.addEventListener('pointermove', place);
})();
