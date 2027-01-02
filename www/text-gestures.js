/* Drag the title to move it; pinch with two fingers to resize it. */
(() => {
  const frame = document.getElementById('videoFrame'), title = document.getElementById('titleOverlay'),
    size = document.getElementById('fontSize'), position = document.getElementById('textPosition');
  const pointers = new Map();
  let start = null;
  title.style.cssText += ';pointer-events:auto;touch-action:none;cursor:move';
  const distance = () => { const [a, b] = [...pointers.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  function place(x, y) {
    window.vanguardTextPos = { x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)) };
    Object.assign(title.style, { left: window.vanguardTextPos.x * 100 + '%', top: window.vanguardTextPos.y * 100 + '%',
      right: 'auto', bottom: 'auto', transform: 'translate(-50%,-50%)', width: 'max-content', maxWidth: '82%' });
  }
  function begin() {
    const box = frame.getBoundingClientRect(), rect = title.getBoundingClientRect(), [first] = pointers.values();
    start = pointers.size > 1 ? { span: distance(), size: Number(size.value) } : first && {
      dx: first.x - (rect.left + rect.width / 2), dy: first.y - (rect.top + rect.height / 2), box };
  }
  frame.addEventListener('pointerdown', event => {
    if (!pointers.size && event.target !== title) return;
    event.preventDefault();
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    frame.setPointerCapture(event.pointerId);
    begin();
  });
  frame.addEventListener('pointermove', event => {
    if (!pointers.has(event.pointerId)) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size > 1) {
      size.value = start.size * distance() / (start.span || 1); // The range input clamps the value.
      size.dispatchEvent(new Event('input', { bubbles: true }));
    } else {
      place((event.clientX - start.dx - start.box.left) / start.box.width, (event.clientY - start.dy - start.box.top) / start.box.height);
    }
  });
  for (const type of ['pointerup', 'pointercancel']) frame.addEventListener(type, event => {
    if (pointers.delete(event.pointerId)) begin();
  });
  position.addEventListener('change', () => {
    window.vanguardTextPos = null;
    for (const key of ['left', 'top', 'right', 'bottom', 'transform', 'width', 'maxWidth']) title.style[key] = '';
  });
})();
