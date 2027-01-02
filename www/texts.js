/* Any number of independent texts, each with its own style, place and time. */
(() => {
  const $ = id => document.getElementById(id);
  const make = (tag, props = {}, ...children) => { const el = Object.assign(document.createElement(tag), props); el.append(...children); return el; };
  const now = () => (window.vanguardTimelineFrame ?? 0) / (window.vanguardFps || 30);
  const texts = [], list = make('div'), row = make('div', { className: 'c-track x-texts' });
  const layer = () => document.querySelector('#videoFrame .c-layer');
  const pixels = () => 0.7 * (parseFloat($('zoomLabel')?.textContent) || 100);

  function paint(item) {
    const fx = item.style?.fx || {};
    Object.assign(item.view.style, { left: item.x * 100 + '%', top: item.y * 100 + '%', fontFamily: item.style?.font || 'system-ui', color: fx.m ? 'transparent' : item.color,
      webkitTextStroke: fx.s ? '.16em ' + fx.s : '0', textShadow: fx.g ? `0 0 .2em ${fx.g}, 0 0 .5em ${fx.g}` : 'none', backgroundColor: fx.b || '',
      backgroundImage: fx.m ? `linear-gradient(${fx.m.join()})` : '', backgroundClip: fx.m ? 'text' : '' });
    item.view.textContent = item.text;
    item.block.firstChild.textContent = 'T  ' + item.text;
  }
  function drag(element, move) {
    element.onpointerdown = event => { event.preventDefault(); event.stopPropagation(); element.setPointerCapture(event.pointerId); element.from = event.clientX; };
    element.onpointermove = event => { if (element.hasPointerCapture(event.pointerId)) { event.stopPropagation(); move(event); element.from = event.clientX; } };
  }
  function remove(item) {
    const index = texts.indexOf(item);
    if (index >= 0) texts.splice(index, 1);
    item.view.remove(); item.block.remove(); item.entry.remove();
  }
  function add(saved) {
    const typed = saved ? '' : $('overlayText').value.trim();
    const item = { text: typed || 'Nuevo texto', color: $('textColor').value, style: window.vanguardTextStyle, size: 34, x: .5, y: .2 + (texts.length % 5) * .14, start: now(), end: now() + 4, ...saved };
    // The text typed above becomes this new layer, so the box is free for the next one.
    if (typed) { $('overlayText').value = ''; $('overlayText').dispatchEvent(new Event('input', { bubbles: true })); }
    item.view = make('div', { className: 'x-text' });
    const edge = make('i', { className: 'end' });
    item.block = make('button', { type: 'button', className: 't-block' }, make('span'), edge);
    drag(item.view, event => {
      const box = layer().getBoundingClientRect();
      item.x = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)); item.y = Math.min(1, Math.max(0, (event.clientY - box.top) / box.height)); paint(item);
    });
    drag(item.block, event => { const moved = Math.max(-item.start, (event.clientX - item.block.from) / pixels()); item.start += moved; item.end += moved; });
    drag(edge, event => { item.end = Math.max(item.start + .3, item.end + (event.clientX - edge.from) / pixels()); });
    const field = (type, key, extra = {}) => make('input', { type, value: item[key], ...extra, oninput: event => { item[key] = type === 'range' ? Number(event.target.value) : event.target.value; paint(item); } });
    const entry = make('div', { className: 'x-entry' }, field('text', 'text'), field('color', 'color'), field('range', 'size', { min: 12, max: 120 }),
      make('button', { type: 'button', textContent: '✕', onclick: () => remove(item) }));
    item.entry = entry;
    texts.push(item); list.append(entry); row.append(item.block); layer().append(item.view); paint(item);
  }
  $('panel-text').prepend(make('button', { type: 'button', className: 'd-import', textContent: '＋ Agregar otro texto', onclick: () => add() }), list);
  (window.vanguardRippleHooks ||= []).push((from, delta) => texts.filter(item => item.start >= from - .02).forEach(item => {
    const by = Math.max(-item.start, delta); item.start += by; item.end += by;
  }));
  (window.vanguardLayerStores ||= []).push({
    name: 'texts',
    get: () => texts.map(({ text, color, style, size, x, y, start, end }) => ({ text, color, style, size, x, y, start, end })),
    set: saved => { [...texts].forEach(remove); (saved || []).forEach(add); },
  });

  setInterval(() => {
    const unit = (layer()?.clientWidth || 360) / 360, tracks = $('timelineTracks');
    if (texts.length && tracks && !row.isConnected) tracks.append(row);
    row.style.height = texts.length * 30 + 'px';
    texts.forEach((item, i) => {
      item.view.style.display = now() >= item.start && now() < item.end ? '' : 'none';
      item.view.style.fontSize = item.size * unit + 'px';
      Object.assign(item.block.style, { left: item.start * pixels() + 'px', width: (item.end - item.start) * pixels() + 'px', top: i * 30 + 'px' });
    });
  }, 80);

  const layers = window.vanguardDrawLayers;
  window.vanguardDrawLayers = (ctx, width, height, time) => {
    layers?.(ctx, width, height, time);
    const saved = window.vanguardTextStyle;
    for (const item of texts.filter(text => time >= text.start && time < text.end)) {
      const size = item.size * width / 360;
      window.vanguardTextStyle = item.style;
      ctx.save(); ctx.font = `800 ${size}px ${item.style?.font || 'system-ui'}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = item.color;
      if (window.vanguardDrawText) window.vanguardDrawText(ctx, item.text, item.x * width, item.y * height, width * .92, size);
      else ctx.fillText(item.text, item.x * width, item.y * height);
      ctx.restore();
    }
    window.vanguardTextStyle = saved;
  };
})();
