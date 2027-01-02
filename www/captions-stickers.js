/* Subtitles (manual or SRT) and free stickers, drawn over the preview and in the exporter. */
(() => {
  const $ = id => document.getElementById(id), frame = $('videoFrame'), video = $('video');
  const make = (tag, props = {}, ...children) => { const el = Object.assign(document.createElement(tag), props); el.append(...children); return el; };
  const button = (textContent, onclick) => make('button', { type: 'button', textContent, onclick });
  const base = { font: 'system-ui', color: '#ffffff', stroke: '#000000', outline: 15, box: '#000000', boxed: false, accent: '#3dff8b', mode: 'word', name: 'Limpio', anim: '', size: 100, spacing: 0, lineGap: 12, y: 82, upper: false, x: 'center', mix: false, fx: '', tilt: 0 };
  const templates = {
    Limpio: {}, Impacto: { font: 'vc-anton', upper: true, size: 130, anim: 'pop' }, Amarillo: { font: 'vc-archivo-black', color: '#ffe000', anim: 'pop' },
    Caja: { boxed: true, outline: 0 }, 'Neón': { font: 'vc-pacifico', color: '#e8fbff', stroke: '#19d3ff', outline: 4, fx: 'glow', accent: '#ff4fe0', size: 125 },
    '3D': { font: 'vc-poppins', stroke: '#14233f', outline: 8, fx: 'deep', accent: '#46d5ff', size: 130, anim: 'pop' }, Gaming: { font: 'vc-orbitron', fx: 'glow', stroke: '#1b0b3a', accent: '#7dff2e', boxed: true, box: '#12102acc' },
    Oro: { font: 'vc-cinzel', color: '#e9c46a', stroke: '#3a2600', outline: 6, accent: '#fff1b8', size: 120, anim: 'fade' }, Resaltador: { font: 'vc-poppins', color: '#111111', outline: 0, boxed: true, box: '#ffe600', accent: '#d6006c', tilt: -2 },
    Suave: { font: 'vc-fredoka', boxed: true, box: '#00000099', outline: 0, accent: '#9fe8ff', anim: 'fade' }, Animado: { font: 'vc-righteous', outline: 22, stroke: '#10204a', accent: '#ffa61a', tilt: -4, size: 135, anim: 'pop' },
    Podcast: { font: 'vc-montserrat', x: 'left', boxed: true, box: '#14141ae6', outline: 0, accent: '#b44dff' }, 'Mezclar fuentes': { mix: true, font: 'vc-poppins', size: 130, anim: 'rise', accent: '#ffe000' }, Etiqueta: { boxed: true, box: '#ffffff', color: '#111111', outline: 0, anim: 'rise' }, Karaoke: { mode: 'karaoke', color: '#ffffff', accent: '#3dff8b', font: 'vc-archivo-black' },
    Resalta: { mode: 'vanish', accent: '#ff3d7f', font: 'vc-anton', upper: true, size: 125 }, 'Una palabra': { mode: 'single', font: 'vc-archivo-black', size: 160, anim: 'pop' },
    Elegante: { font: 'vc-playfair-display', outline: 0, anim: 'fade' }, Cine: { font: 'vc-bebas-neue', spacing: 3, size: 120, y: 90, anim: 'fade' },
    Manuscrito: { font: 'vc-caveat', size: 135, color: '#fff3c4' }, Cómic: { font: 'vc-bungee', color: '#ff5c50', stroke: '#ffffff', outline: 24, anim: 'pop' },
  };
  const fonts = [['Sistema', 'system-ui'], ...['Anton', 'Archivo Black', 'Bebas Neue', 'Bungee', 'Caveat', 'Cinzel', 'Great Vibes', 'Lobster', 'Monoton', 'Orbitron', 'Pacifico', 'Permanent Marker', 'Playfair Display', 'Poppins', 'Work Sans', 'Montserrat', 'Oswald', 'Dancing Script', 'Fredoka', 'Righteous', 'Abril Fatface']
    .map(name => [name, 'vc-' + name.toLowerCase().replaceAll(' ', '-')])];
  let selected = null, everyone = true, style = { ...base }, captions = [], stickers = [], shown = '';
  const now = () => (window.vanguardTimelineFrame ?? 0) / (window.vanguardFps || 30) || video.currentTime || 0;
  // What is visible at time t: the words, which one is being said, and the entry animation.
  const styleOf = cue => cue.style || style;
  function view(cue, t) {
    const style = styleOf(cue);
    const all = (style.upper ? cue.text.toUpperCase() : cue.text).split(/\s+/);
    const step = (cue.end - cue.start) / all.length;
    // Real word timings when the voice was transcribed; evenly spread for typed or edited text.
    const timed = cue.words?.length === all.length ? cue.words : null;
    const index = Math.max(0, Math.min(all.length - 1, timed ? timed.findLastIndex(word => t >= word.start) : Math.floor((t - cue.start) / step)));
    const k = Math.min(1, (t - (style.mode === 'single' ? timed?.[index].start ?? cue.start + index * step : cue.start)) / 0.18);
    return { words: style.mode === 'single' ? [all[index]] : all, index: style.mode === 'single' ? 0 : index,
      alpha: style.anim ? Math.max(0.05, k) : 1, scale: style.anim === 'pop' ? 0.6 + 0.4 * k : 1, rise: style.anim === 'rise' ? (1 - k) * 0.6 : 0 };
  }
  const colorOf = (style, i, index) => (style.mode === 'karaoke' && i <= index) || ((style.mode === 'word' || style.mode === 'vanish') && i === index) ? style.accent : style.color;
  const layer = make('div', { className: 'c-layer' });
  frame.append(layer);
  const row = make('div', { className: 'c-track' });
  // Every sticker has its own row in the timeline and shows only during its block.
  const stickerRow = make('div', { className: 'c-track x-stickers' });
  const pixels = () => 0.7 * (parseFloat($('zoomLabel')?.textContent) || 100);
  const visible = (item, t) => t >= item.start && t < item.end;
  function stickerTimeline() {
    const tracks = document.querySelector('#timelineTracks'), t = now(), px = pixels();
    if (tracks && stickers.length && !stickerRow.isConnected) tracks.append(stickerRow);
    stickerRow.style.height = stickers.length * 30 + 'px';
    stickerRow.style.margin = stickers.length ? '' : '0';
    stickers.forEach((item, i) => {
      item.view.style.display = visible(item, t) ? '' : 'none';
      Object.assign(item.block.style, { top: i * 30 + 'px', left: item.start * px + 'px', width: Math.max(28, (item.end - item.start) * px) + 'px' });
    });
  }
  function dragX(element, move) {
    let from = 0;
    element.onpointerdown = event => { event.preventDefault(); event.stopPropagation(); element.setPointerCapture(event.pointerId); from = event.clientX; };
    element.onpointermove = event => {
      if (!element.hasPointerCapture(event.pointerId)) return;
      event.stopPropagation(); move((event.clientX - from) / pixels()); from = event.clientX;
    };
  }
  function removeSticker(item) {
    const index = stickers.indexOf(item);
    if (index >= 0) stickers.splice(index, 1);
    item.view.remove(); item.block.remove(); stickerTimeline();
  }
  function timeline() {
    const tracks = document.querySelector('#timelineTracks');
    if (!tracks || !window.vanguardAutosave) return;
    const px = 0.7 * (parseFloat($('zoomLabel')?.textContent) || 100), key = px + JSON.stringify(captions);
    if (tracks.lastElementChild !== row) tracks.append(row); // Keep it below the labelled tracks.
    if (row.dataset.key === key) return;
    row.dataset.key = key;
    // Every subtitle has its own row, the ones of the second text track after the first.
    const order = [...captions].sort((a, b) => (a.track || 1) - (b.track || 1) || a.start - b.start);
    const place = new Map(order.map((cue, i) => [cue, i]));
    row.style.height = order.length * 30 + 'px';
    row.style.margin = order.length ? '' : '0';
    row.replaceChildren(...captions.map(cue => {
      const block = button(cue.text, event => { event.stopPropagation(); selected = cue; sync(); seek(cue.start); editor.value = cue.text; document.querySelector('.rail-btn[data-panel="captions"]').click(); editor.focus(); editor.select(); });
      block.style.top = place.get(cue) * 30 + 'px';
      Object.assign(block.style, { left: cue.start * px + 'px', width: Math.max(8, (cue.end - cue.start) * px) + 'px' });
      return block;
    }));
  }
  // "Mix fonts" splits a phrase: a thin first line and a heavy second line.
  const heavy = (s, i, count) => !s.mix || i >= Math.floor(count / 2);
  const fontOf = (s, i, count) => heavy(s, i, count) ? s.font : 'vc-work-sans';
  const sizeOf = (s, i, count) => s.mix && heavy(s, i, count) ? 1.3 : 1;
  const topOf = (s, track) => track === 2 ? (s.y > 34 ? s.y - 26 : s.y + 26) : s.y;
  const shadowOf = s => s.fx === 'glow' ? `0 0 .15em ${s.stroke}, 0 0 .45em ${s.stroke}` : s.fx === 'deep' ? [.03, .06, .09, .12].map(d => `${d}em ${d}em ${s.stroke}`).join() : 'none';
  // The first text track, and the earliest subtitle, keep their place.
  const active = t => captions.filter(cue => t >= cue.start && t < cue.end).sort((a, b) => (a.track || 1) - (b.track || 1) || a.start - b.start);
  let stack = boxes => boxes.map(box => box.top);
  import('./src/core/caption-stack.mjs').then(module => { stack = module.stackBoxes; shown = null; });
  function paint() {
    // Keep subtitles and stickers inside the video picture, not the black borders around it.
    const ratio = video.videoWidth / video.videoHeight || frame.clientWidth / frame.clientHeight || 1;
    const width = Math.min(frame.clientWidth, frame.clientHeight * ratio), height = width / ratio;
    Object.assign(layer.style, { left: (frame.clientWidth - width) / 2 + 'px', top: (frame.clientHeight - height) / 2 + 'px', width: width + 'px', height: height + 'px' });
    const t = now(), unit = width / 360;
    const live = active(t).map(cue => [styleOf(cue), view(cue, t), cue.track || 1]);
    const key = live.length ? JSON.stringify([live, unit]) : '';
    if (key !== shown) {
      shown = key;
      layer.querySelectorAll('.c-slot').forEach(old => old.remove());
      layer.append(...live.map(([s, v, track]) => {
        const count = v.words.length;
        const line = make('div', { className: 'c-line' }, ...v.words.flatMap((word, i) => [
          ...(s.mix && i && i === Math.floor(count / 2) ? [make('br')] : []),
          make('span', { textContent: word + ' ', style: `color:${colorOf(s, i, v.index)};font-family:${fontOf(s, i, count)};font-weight:${heavy(s, i, count) ? 800 : 300};font-size:${sizeOf(s, i, count)}em;visibility:${s.mode === 'vanish' && i < v.index ? 'hidden' : 'visible'}` })]));
        Object.assign(line.style, { fontSize: 20 * unit * s.size / 100 + 'px', letterSpacing: s.spacing * unit + 'px', lineHeight: 1 + s.lineGap / 100,
          webkitTextStroke: s.outline ? `${s.outline / 100}em ${s.stroke}` : '0', textShadow: shadowOf(s), background: s.boxed ? s.box : 'none',
          opacity: v.alpha, transform: `translateY(${v.rise}em) scale(${v.scale}) rotate(${s.tilt}deg)` });
        return make('div', { className: 'c-slot', style: `top:${topOf(s, track)}%;text-align:${s.x}` }, line);
      }));
      // Slots are centred on their top, so convert to box edges and back.
      const slots = [...layer.querySelectorAll('.c-slot')];
      const boxes = slots.map(slot => ({ top: slot.offsetTop - slot.offsetHeight / 2, height: slot.offsetHeight }));
      stack(boxes, height).forEach((top, i) => { if (top !== boxes[i].top) slots[i].style.top = top + boxes[i].height / 2 + 'px'; });
    }
    timeline();
    stickerTimeline();
    requestAnimationFrame(paint);
  }
  window.vanguardDrawLayers = (ctx, w, h, t) => {
    ctx.save(); ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    for (const item of stickers.filter(sticker => visible(sticker, t))) { const side = item.size * w / 360; ctx.drawImage(item.image, item.x * w - side / 2, item.y * h - side / 2, side, side); }
    const blocks = active(t).map(cue => {
      const s = styleOf(cue), v = view(cue, t), count = v.words.length, size = 20 * w / 360 * s.size / 100 * v.scale;
      const fontFor = i => `${heavy(s, i, count) ? 800 : 300} ${size * sizeOf(s, i, count)}px ${fontOf(s, i, count)}, sans-serif`;
      ctx.letterSpacing = s.spacing * w / 360 + 'px';
      const lines = [[]]; let used = 0;
      v.words.forEach((word, i) => {
        ctx.font = fontFor(i);
        const width = ctx.measureText(word + ' ').width;
        if (lines.at(-1).length && (used + width > w * 0.9 || (s.mix && i === Math.floor(count / 2)))) { lines.push([]); used = 0; }
        lines.at(-1).push([word, i, width]); used += width;
      });
      const height = size * (1 + s.lineGap / 100) * (s.mix ? 1.15 : 1);
      const top = topOf(s, cue.track) / 100 * h - lines.length * height / 2;
      return { s, v, size, fontFor, lines, height, box: { top, height: lines.length * height } };
    });
    const tops = stack(blocks.map(block => block.box), h);
    blocks.forEach(({ s, v, size, fontFor, lines, height }, b) => {
      ctx.letterSpacing = s.spacing * w / 360 + 'px'; ctx.globalAlpha = v.alpha;
      const top = tops[b] + height / 2;
      lines.forEach((words, n) => {
        const total = words.reduce((sum, item) => sum + item[2], 0), y = top + n * height + v.rise * size;
        let x = s.x === 'left' ? w * 0.05 : s.x === 'right' ? w * 0.95 - total : (w - total) / 2;
        if (s.boxed) { ctx.shadowColor = 'transparent'; ctx.fillStyle = s.box; ctx.fillRect(x - size * 0.3, y - height / 2, total + size * 0.4, height); }
        for (const [word, i, width] of words) {
          ctx.font = fontFor(i);
          if (!(s.mode === 'vanish' && i < v.index)) {
            if (s.fx === 'deep') { ctx.fillStyle = s.stroke; for (let d = 4; d > 0; d--) ctx.fillText(word, x + size * 0.03 * d, y + size * 0.03 * d); }
            ctx.shadowColor = s.fx === 'glow' ? s.stroke : 'transparent'; ctx.shadowBlur = size * 0.4;
            if (s.outline) { ctx.strokeStyle = s.stroke; ctx.lineWidth = size * s.outline / 100; ctx.lineJoin = 'round'; ctx.strokeText(word, x, y); }
            ctx.fillStyle = colorOf(s, i, v.index); ctx.fillText(word, x, y);
          }
          x += width;
        }
      });
    });
    ctx.restore();
  };

  const stamp = s => new Date(Math.round(s * 1000)).toISOString().slice(11, 23).replace('.', ',');
  const seconds = s => s.trim().replace(',', '.').split(':').reduce((total, part) => total * 60 + Number(part), 0);
  const list = make('div', { className: 'c-list' });
  function seek(time) {
    window.vanguardTimelineFrame = Math.round(time * (window.vanguardFps || 30));
    document.dispatchEvent(new CustomEvent('vanguard:timeline-seek', { detail: { frame: window.vanguardTimelineFrame } }));
    document.dispatchEvent(new CustomEvent('vanguard:timeline-frame', { detail: { frame: window.vanguardTimelineFrame } }));
  }
  function render() {
    captions.sort((a, b) => a.start - b.start);
    list.replaceChildren(...captions.map(cue => make('div', { className: 'c-row' },
      button(stamp(cue.start).slice(3, 8), () => { selected = cue; sync(); seek(cue.start); }),
      make('input', { value: cue.text, oninput: event => { cue.text = event.target.value; shown = null; } }),
      button('✕', () => { captions.splice(captions.indexOf(cue), 1); shown = null; render(); }))));
  }
  const file = make('input', { type: 'file', accept: '.srt', hidden: true, onchange: async () => {
    const content = await file.files[0]?.text();
    captions = (content || '').replace(/\r/g, '').split(/\n\n+/).flatMap(block => {
      const rows = block.split('\n'), at = rows.findIndex(row => row.includes('-->'));
      if (at < 0) return [];
      const [start, end] = rows[at].split('-->').map(seconds);
      return end > start ? [{ start, end, text: rows.slice(at + 1).join(' ').trim() }] : [];
    });
    file.value = ''; render();
  } });
  const save = () => {
    const srt = captions.map((cue, i) => `${i + 1}\n${stamp(cue.start)} --> ${stamp(cue.end)}\n${cue.text}\n`).join('\n');
    make('a', { href: URL.createObjectURL(new Blob([srt], { type: 'text/plain' })), download: 'subtitulos.srt' }).click();
  };
  const styles = make('div', { className: 'c-design' });
  const inputs = {};
  const current = () => (!everyone && selected?.style) || style;
  const target = () => { if (!everyone && selected) return (selected.style ??= { ...style }); captions.forEach(cue => delete cue.style); return style; };
  const sync = () => { [...styles.querySelectorAll('.a-grid button')].forEach(item => item.setAttribute('aria-pressed', String(item.textContent === current().name))); for (const [key, input] of Object.entries(inputs)) input[input.type === 'checkbox' ? 'checked' : 'value'] = current()[key]; shown = null; };
  function field(label, key, input) {
    inputs[key] = input;
    input.oninput = () => { target()[key] = input.type === 'checkbox' ? input.checked : input.type === 'range' ? Number(input.value) : input.value; shown = null; };
    const row = make('label', {}, make('span', { textContent: label }), input);
    if (input.type === 'range') {
      const output = make('output');
      const show = () => { output.textContent = input.value; };
      input.addEventListener('input', show); setInterval(show, 500); row.append(output);
    }
    return row;
  }
  const range = (min, max) => make('input', { type: 'range', min, max });
  const select = options => make('select', {}, ...options.map(([textContent, value]) => make('option', { textContent, value })));
  styles.append(
    make('div', { className: 'a-grid' }, ...Object.entries(templates).map(([name, values]) => button(name, () => { const next = { ...base, ...values, name }; if (everyone) { style = next; captions.forEach(cue => delete cue.style); } else if (selected) selected.style = next; sync(); }))),
    field('Fuente', 'font', select(fonts)), field('Color', 'color', make('input', { type: 'color' })), field('Destacado', 'accent', make('input', { type: 'color' })),
    field('Color de contorno', 'stroke', make('input', { type: 'color' })), field('Contorno', 'outline', range(0, 30)),
    field('Fondo', 'boxed', make('input', { type: 'checkbox' })), field('Color de fondo', 'box', make('input', { type: 'color' })),
    field('Escala', 'size', range(60, 220)), field('Carácter', 'spacing', range(-2, 12)), field('Línea', 'lineGap', range(0, 60)), field('Posición', 'y', range(10, 92)),
    field('Mayúsculas', 'upper', make('input', { type: 'checkbox' })),
    field('Animación', 'anim', select([['Ninguna', ''], ['Rebote', 'pop'], ['Aparecer', 'fade'], ['Subir', 'rise']])),
    field('Palabras', 'mode', select([['Resaltar la que se dice', 'word'], ['Desaparecer al decirla', 'vanish'], ['Karaoke', 'karaoke'], ['Sin resaltar', ''], ['Una a la vez', 'single']])));
  const choices = (label, options, pick) => make('div', { className: 'c-choices' }, make('span', { textContent: label }), ...options.map(([text, value]) => button(text, () => pick(value))));
  const set = (key, value) => { target()[key] = value; sync(); };
  async function regroup(count) {
    const { groupWords } = await import('./src/core/caption-mapping.mjs');
    const words = captions.flatMap(cue => cue.words || cue.text.split(/\s+/).map((text, i, all) => ({ text, start: cue.start + i * (cue.end - cue.start) / all.length, end: cue.start + (i + 1) * (cue.end - cue.start) / all.length })));
    captions = groupWords(words, count, count * 1.2); selected = null; shown = null; render();
  }
  const only = make('input', { type: 'checkbox', checked: true, onchange: () => { everyone = only.checked; sync(); } });
  styles.prepend(make('label', {}, only, make('b', { textContent: 'Aplicar a todos los subtítulos' })));
  styles.append(
    choices('Palabras', [['1', 1], ['2', 2], ['3', 3], ['4', 4], ['6', 6]], regroup),
    choices('Alinear', [['⇤', 'left'], ['↔', 'center'], ['⇥', 'right']], value => set('x', value)),
    choices('Altura', [['Arriba', 14], ['Medio', 50], ['Abajo', 82]], value => set('y', value)),
    choices('Margen', [['−', -3], ['+', 3]], step => set('y', Math.min(92, Math.max(8, current().y + step)))));
  sync();
  // Subtitles and their design are kept per project on this device.
  let projectId = null, saved = '';
  setInterval(() => {
    const id = window.vanguardAutosave?.getProjectSnapshot?.().id;
    if (!id) return;
    try {
      if (id !== projectId) {
        projectId = id;
        // A project started from the dialog begins clean; a recovered or opened one keeps its subtitles.
        const data = window.vanguardClean ? null : JSON.parse(localStorage.getItem('vc-captions:' + id) || 'null');
        window.vanguardClean = false;
        captions = data?.captions || []; style = { ...base, ...data?.style }; saved = JSON.stringify({ captions, style });
        sync(); render();
      } else if (JSON.stringify({ captions, style }) !== saved) {
        saved = JSON.stringify({ captions, style });
        localStorage.setItem('vc-captions:' + id, saved);
      }
    } catch { /* Storage unavailable: subtitles stay for this session. */ }
  }, 700);
  requestAnimationFrame(paint);
  window.vanguardCaptions = { get: () => ({ captions, style }), reload: () => { projectId = null; window.vanguardClean = false; } };
  document.addEventListener('vanguard:new-project', () => {
    captions = []; stickers = []; style = { ...base }; selected = null; projectId = null; window.vanguardClean = true;
    frame.querySelectorAll('.s-item').forEach(item => item.remove()); stickerRow.replaceChildren(); sync(); render();
  });
  const editor = make('input', { className: 'c-editor', placeholder: 'Toca un bloque y escribe aquí', oninput: () => {
    if (selected) { selected.text = editor.value; shown = null; const row = [...list.querySelectorAll('input')][captions.indexOf(selected)]; if (row) row.value = editor.value; }
  } });
  const panel = make('section', { className: 'panel', id: 'panel-captions' },
    make('h2', { textContent: 'Subtítulos' }), editor, styles,
    ...[1, 2].map(track => button('+ Texto en pista ' + track, () => { const start = now(); captions.push(selected = { start, end: start + 2, text: 'Escribe aquí', track }); render(); editor.value = 'Escribe aquí'; editor.focus(); editor.select(); })),
    button('Importar SRT', () => file.click()), button('Exportar SRT', save), file,
    make('h4', { textContent: 'Transcripción' }), list);
  if (window.vanguardDesktop?.transcribe) {
    const language = make('select', {}, ...[['spanish', 'Español'], ['portuguese', 'Português'], ['english', 'English']]
      .map(([value, textContent]) => make('option', { value, textContent })));
    const status = make('p', { className: 'c-status' });
    const generate = button('Generar subtítulos', async () => {
      generate.disabled = true;
      try {
        if (!video.currentSrc) throw new Error('Importa un vídeo primero.');
        status.textContent = 'Leyendo el audio…';
        const audio = new AudioContext({ sampleRate: 16000 });
        const decoded = await audio.decodeAudioData(await (await fetch(video.currentSrc)).arrayBuffer());
        const samples = new Float32Array(decoded.length);
        for (let channel = 0; channel < decoded.numberOfChannels; channel++) {
          decoded.getChannelData(channel).forEach((value, i) => { samples[i] += value / decoded.numberOfChannels; });
        }
        await audio.close();
        status.textContent = 'Transcribiendo… La primera vez descarga el modelo y tarda más.';
        let found = await window.vanguardDesktop.transcribe({ samples, language: language.value });
        const { mapCaptionsToClips, groupWords } = await import('./src/core/caption-mapping.mjs');
        const project = window.vanguardAutosave?.getProjectSnapshot?.();
        const clips = project?.sequences[0].tracks.find(track => track.type === 'video')?.clips || [];
        if (clips.length) {

          const rate = project.settings.frameRate;
          // Only clips cut from the transcribed file follow its timing.
          const name = document.getElementById('clipName')?.textContent;
          const mine = clips.filter(clip => project.media.find(media => media.id === clip.mediaId)?.name === name);
          found = mapCaptionsToClips(found, mine.length ? mine : clips, rate.numerator / rate.denominator);
        }
        found = groupWords(found);
        captions = found; shown = null; render();
        status.textContent = found.length ? found.length + ' subtítulos creados.' : 'No se detectó voz.';
      } catch (error) {
        status.textContent = 'No se pudo: ' + error.message;
      } finally { generate.disabled = false; }
    });
    styles.after(language, generate, status);
  }
  document.querySelector('.sidebar').append(panel);
  const tab = make('button', { type: 'button', className: 'rail-btn', innerHTML: '<span>▤</span>Subtítulos' });
  tab.dataset.panel = 'captions';
  tab.onclick = () => {
    document.querySelectorAll('.rail-btn').forEach(other => other.classList.toggle('active', other === tab));
    document.querySelectorAll('.panel').forEach(other => other.classList.toggle('active', other === panel));
  };
  document.querySelector('.rail').append(tab);

  window.vanguardAddSticker = src => addSticker(src);
  window.vanguardShiftCaptions = (moved, from = 0) => {
    for (const cue of captions.filter(item => item.start >= from - .02)) for (const item of [cue, ...(cue.words || [])]) { item.start = Math.max(0, item.start + moved); item.end = Math.max(0, item.end + moved); }
    shown = null; render();
  };
  (window.vanguardRippleHooks ||= []).push((from, delta) => {
    window.vanguardShiftCaptions(delta, from);
    for (const item of stickers.filter(sticker => sticker.start >= from - .02)) { const by = Math.max(-item.start, delta); item.start += by; item.end += by; }
    stickerTimeline();
  });
  (window.vanguardLayerStores ||= []).push({
    name: 'stickers',
    get: () => stickers.map(({ image, x, y, size, start, end }) => ({ src: image.getAttribute('src'), x, y, size, start, end })),
    set: data => { [...stickers].forEach(removeSticker); (data || []).forEach(({ src, ...saved }) => addSticker(src, saved)); },
  });
  function addSticker(src, saved) {
    const item = { x: .5, y: .4, size: 72, start: now(), end: now() + 4, ...saved, image: make('img', { src, alt: 'sticker', draggable: false }) }, el = make('div', { className: 's-item', title: 'Arrastra. Rueda: tamaño. Doble clic: quitar' });
    const place = () => Object.assign(el.style, { left: item.x * 100 + '%', top: item.y * 100 + '%', width: item.size + 'px' });
    el.onpointerdown = event => { event.stopPropagation(); event.preventDefault(); el.setPointerCapture(event.pointerId); };
    el.onpointermove = event => {
      if (!el.hasPointerCapture(event.pointerId)) return;
      const box = layer.getBoundingClientRect();
      item.x = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)); item.y = Math.min(1, Math.max(0, (event.clientY - box.top) / box.height)); place();
    };
    el.onwheel = event => { event.preventDefault(); item.size = Math.min(300, Math.max(20, item.size - Math.sign(event.deltaY) * 8)); place(); };
    el.ondblclick = () => removeSticker(item);
    const handle = make('span', { className: 's-handle', title: 'Arrastra para cambiar el tamaño' });
    handle.onpointerdown = event => { event.stopPropagation(); event.preventDefault(); handle.setPointerCapture(event.pointerId); };
    handle.onpointermove = event => {
      if (!handle.hasPointerCapture(event.pointerId)) return;
      event.stopPropagation();
      const box = el.getBoundingClientRect();
      item.size = Math.min(300, Math.max(20, 2 * Math.max(Math.abs(event.clientX - box.left - box.width / 2), Math.abs(event.clientY - box.top - box.height / 2)))); place();
    };
    el.append(item.image.cloneNode(), handle); item.view = el;
    const head = make('i'), tail = make('i', { className: 'end' }), remove = make('span', { className: 'x-remove', textContent: '✕', title: 'Quitar sticker' });
    item.block = make('button', { type: 'button', className: 't-block s-block', title: 'Arrastra para moverlo; estira los extremos para cambiar cuánto dura' },
      head, make('img', { src, alt: '', draggable: false }), remove, tail);
    dragX(item.block, moved => { const by = Math.max(-item.start, moved); item.start += by; item.end += by; });
    dragX(head, moved => { item.start = Math.min(item.end - .3, Math.max(0, item.start + moved)); });
    dragX(tail, moved => { item.end = Math.max(item.start + .3, item.end + moved); });
    remove.onpointerdown = event => { event.preventDefault(); event.stopPropagation(); removeSticker(item); };
    stickers.push(item); place(); layer.append(el); stickerRow.append(item.block); stickerTimeline();
  }
  // The quick emoji buttons are stickers too, so each one gets its own row instead of joining the title text.
  document.querySelectorAll('#panel-stickers [data-sticker]').forEach(old => {
    const fresh = old.cloneNode(true); old.replaceWith(fresh); // Drops the "write into the text box" handler.
    fresh.onclick = () => {
      const picture = make('canvas', { width: 160, height: 160 }), pen = picture.getContext('2d');
      pen.font = '128px system-ui'; pen.textAlign = 'center'; pen.textBaseline = 'middle'; pen.fillText(fresh.dataset.sticker, 80, 88);
      addSticker(picture.toDataURL());
    };
  });
  // The owner's own emoticon set.
  const all = Array.from({ length: 112 }, (_, i) => `stickers/${String(i + 1).padStart(3, '0')}.webp`);
  $('panel-stickers').append(make('h4', { textContent: 'Mis emoticones' }), make('div', { className: 's-grid' },
    ...all.map((src, i) => make('button', { type: 'button', title: 'Emoticón ' + (i + 1), onclick: () => addSticker(src) }, make('img', { src, alt: 'Emoticón ' + (i + 1), loading: 'lazy' })))));
})();
