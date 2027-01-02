/* Title style presets plus a selection frame with a resize handle. */
(() => {
  const $ = id => document.getElementById(id);
  const frame = $('videoFrame'), title = $('titleOverlay'), text = $('overlayText'), size = $('fontSize');
  const f = name => `vc-${name}, system-ui, sans-serif`;
  // [name, font, color, {s: outline, b: box, g: glow, m: metal gradient}]
  const groups = {
    'Básicos': [['Simple', 'system-ui', '#ffffff'], ['Rotundo', f('archivo-black'), '#ffffff'], ['Contorno', f('archivo-black'), '#ffffff', { s: '#000000' }],
      ['Atención', f('archivo-black'), '#ffe000', { s: '#000000' }], ['ALTURA', f('anton'), '#ffffff'], ['ESBELTO', f('bebas-neue'), '#ffffff'],
      ['Relato', f('playfair-display'), '#ffffff'], ['A mano', f('caveat'), '#ffffff'], ['Fiesta', f('bungee'), '#ff5c50', { s: '#ffffff' }]],
    'Cajas': [['Noticia', f('anton'), '#111111', { b: '#ffffff' }], ['Nocturno', 'system-ui', '#ffffff', { b: '#1c1c20' }], ['Fresa', 'system-ui', '#ffffff', { b: '#ff2d70' }],
      ['Cielo', 'system-ui', '#ffffff', { b: '#1f8bff' }], ['Idea', f('archivo-black'), '#111111', { b: '#ffe34d' }], ['Menta', f('archivo-black'), '#08251a', { b: '#4dffb0' }],
      ['Alerta', f('anton'), '#ffffff', { b: '#e31414' }], ['Violeta', 'system-ui', '#ffffff', { b: '#6a3df0' }], ['Marcador', f('caveat'), '#111111', { b: '#c8ff3d' }]],
    'Neón': [['Abierto', f('pacifico'), '#ffd6fb', { g: '#ff2bd6' }], ['Ruta', f('lobster'), '#d8ecff', { g: '#2288ff' }], ['En vivo', f('monoton'), '#d9ffe6', { g: '#14e06a' }],
      ['Hotel', f('monoton'), '#ffd2d2', { g: '#ff2222' }], ['Cena', f('lobster'), '#fff0cc', { g: '#ff9a00' }], ['Señal', f('orbitron'), '#e0ffff', { g: '#00e1ff' }],
      ['Amor', f('great-vibes'), '#ffe0e6', { g: '#ff1453' }], ['Club', f('bungee'), '#f0e0ff', { g: '#9b3dff' }], ['Halo', 'system-ui', '#111111', { g: '#ffffff' }]],
    'Efectos': [['Sticker', f('archivo-black'), '#111111', { s: '#ffffff' }], ['Cinta', f('anton'), '#ffffff', { b: '#d81f26' }], ['Chicle', f('fredoka'), '#ff8fc4', { s: '#4a0d2c' }],
      ['Ultravioleta', f('poppins'), '#14002e', { g: '#b44dff' }], ['Papel', f('oswald'), '#222222', { b: '#f1e3bf' }], ['Fuego', f('bungee'), '#ffb300', { s: '#7a1500', g: '#ff4d00' }],
      ['Pop', f('righteous'), '#ffd400', { s: '#0b4fd8' }], ['Humo', f('montserrat'), '#ffffff', { g: '#000000' }], ['Sello', f('abril-fatface'), '#b3141d', { s: '#ffffff' }]],
    'Metálicos': [['ORO', f('cinzel'), '#e8b53a', { m: ['#fff3b0', '#d99a1b', '#8a5a00'] }], ['Dorado', f('great-vibes'), '#e8b53a', { m: ['#fff3b0', '#d99a1b'] }], ['Acero', f('archivo-black'), '#c9d1da', { m: ['#ffffff', '#8c98a6', '#e5ebf2'] }],
      ['Cromo', f('lobster'), '#8cc8ff', { m: ['#ffffff', '#4aa3ff', '#7a4a20'] }], ['Cobre', f('archivo-black'), '#c8743a', { m: ['#ffd2a8', '#b5602a', '#6e3413'] }], ['Hielo', f('anton'), '#aee6ff', { m: ['#ffffff', '#6fc8ff', '#1f6fd0'] }],
      ['Rosado', f('playfair-display'), '#e9a58f', { m: ['#ffe1d6', '#c9735c'] }], ['Prisma', f('orbitron'), '#c59bff', { m: ['#ff7ad9', '#8db4ff', '#6dffc8'] }], ['Leyenda', f('cinzel'), '#d0d0d0', { m: ['#ffffff', '#777777'] }]],
  };
  const glow = color => `0 0 .08em ${color}, 0 0 .25em ${color}, 0 0 .5em ${color}`;
  function paint(element, font, color, fx) {
    Object.assign(element.style, { fontFamily: font, color: fx.m ? 'transparent' : color, paintOrder: 'stroke fill',
      webkitTextStroke: fx.s ? '.16em ' + fx.s : '0', textShadow: fx.g ? glow(fx.g) : 'none', backgroundColor: fx.b || '',
      backgroundImage: fx.m ? `linear-gradient(${fx.m.join()})` : '', webkitBackgroundClip: fx.m ? 'text' : '', backgroundClip: fx.m ? 'text' : '' });
  }
  let active = null;
  const restyle = () => { if (active) paint(title, active.font, $('textColor').value, active.fx); };
  // Canvas version of the same style, used by the exporter.
  window.vanguardDrawText = (ctx, line, x, y, maxWidth, px) => {
    const fx = window.vanguardTextStyle?.fx || {};
    ctx.save();
    if (fx.b) {
      const width = Math.min(maxWidth, ctx.measureText(line).width) + px * .5, fill = ctx.fillStyle;
      ctx.fillStyle = fx.b; ctx.shadowColor = 'transparent'; ctx.fillRect(x - width / 2, y - px * .62, width, px * 1.24); ctx.fillStyle = fill;
    }
    if (fx.s) { ctx.strokeStyle = fx.s; ctx.lineWidth = px * .16; ctx.lineJoin = 'round'; ctx.strokeText(line, x, y, maxWidth); }
    if (fx.g) { ctx.shadowColor = fx.g; ctx.shadowBlur = px * .4; ctx.shadowOffsetY = 0; }
    if (fx.m) {
      const gradient = ctx.createLinearGradient(0, y - px / 2, 0, y + px / 2);
      fx.m.forEach((color, i) => gradient.addColorStop(i / (fx.m.length - 1), color));
      ctx.fillStyle = gradient;
    }
    ctx.fillText(line, x, y, maxWidth);
    ctx.restore();
  };
  const gallery = document.createElement('div');
  const tabs = Object.assign(document.createElement('div'), { className: 't-tabs' });
  const grid = Object.assign(document.createElement('div'), { className: 't-gallery' });
  gallery.append(tabs, grid);
  function show(group) {
    [...tabs.children].forEach(tab => tab.classList.toggle('on', tab.textContent === group));
    grid.replaceChildren(...groups[group].map(([name, font, color, fx = {}]) => {
      const button = Object.assign(document.createElement('button'), { type: 'button' });
      const sample = Object.assign(document.createElement('span'), { textContent: name });
      paint(sample, font, color, fx);
      button.append(sample);
      button.onclick = () => {
        [...grid.children].forEach(other => other.setAttribute('aria-pressed', String(other === button)));
        active = { font, fx };
        window.vanguardTextStyle = active;
        if (!text.value.trim()) { text.value = 'Tu texto'; text.dispatchEvent(new Event('input', { bubbles: true })); }
        $('textColor').value = color;
        $('textColor').dispatchEvent(new Event('input', { bubbles: true }));
        title.style.width = 'fit-content';
        title.style.marginInline = 'auto';
        restyle();
      };
      return button;
    }));
  }
  for (const group of Object.keys(groups)) {
    const tab = Object.assign(document.createElement('button'), { type: 'button', textContent: group });
    tab.onclick = () => show(group);
    tabs.append(tab);
  }
  show('Básicos');
  // app.js rewrites the colour and shadow on every change, so the chosen style is applied again.
  for (const type of ['input', 'change']) document.addEventListener(type, restyle);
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
