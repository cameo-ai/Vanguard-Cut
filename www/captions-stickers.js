/* Subtitles (manual or SRT) and free stickers, drawn over the preview and in the exporter. */
(() => {
  const $ = id => document.getElementById(id), frame = $('videoFrame'), video = $('video');
  const make = (tag, props = {}, ...children) => { const el = Object.assign(document.createElement(tag), props); el.append(...children); return el; };
  const button = (textContent, onclick) => make('button', { type: 'button', textContent, onclick });
  const base = { font: 'system-ui', color: '#ffffff', stroke: '#000000', outline: 15, box: '#000000', boxed: false, accent: '#3dff8b', mode: 'word', name: 'Limpio', anim: '', size: 100, spacing: 0, lineGap: 12, y: 82, upper: false };
  const templates = {
    Limpio: {}, Impacto: { font: 'vc-anton', upper: true, size: 130, anim: 'pop' }, Amarillo: { font: 'vc-archivo-black', color: '#ffe000', anim: 'pop' },
    Caja: { boxed: true, outline: 0 }, Etiqueta: { boxed: true, box: '#ffffff', color: '#111111', outline: 0, anim: 'rise' }, Karaoke: { mode: 'karaoke', color: '#ffffff', accent: '#3dff8b', font: 'vc-archivo-black' },
    Resalta: { mode: 'word', accent: '#ff3d7f', font: 'vc-anton', upper: true, size: 125 }, 'Una palabra': { mode: 'single', font: 'vc-archivo-black', size: 160, anim: 'pop' },
    Elegante: { font: 'vc-playfair-display', outline: 0, anim: 'fade' }, Cine: { font: 'vc-bebas-neue', spacing: 3, size: 120, y: 90, anim: 'fade' },
    Manuscrito: { font: 'vc-caveat', size: 135, color: '#fff3c4' }, Cómic: { font: 'vc-bungee', color: '#ff5c50', stroke: '#ffffff', outline: 24, anim: 'pop' },
  };
  const fonts = [['Sistema', 'system-ui'], ...['Anton', 'Archivo Black', 'Bebas Neue', 'Bungee', 'Caveat', 'Cinzel', 'Great Vibes', 'Lobster', 'Monoton', 'Orbitron', 'Pacifico', 'Permanent Marker', 'Playfair Display']
    .map(name => [name, 'vc-' + name.toLowerCase().replaceAll(' ', '-')])];
  let style = { ...base }, captions = [], stickers = [], shown = '';
  const now = () => (window.vanguardTimelineFrame ?? 0) / (window.vanguardFps || 30) || video.currentTime || 0;
  // What is visible at time t: the words, which one is being said, and the entry animation.
  function view(cue, t) {
    const all = (style.upper ? cue.text.toUpperCase() : cue.text).split(/\s+/);
    const step = (cue.end - cue.start) / all.length;
    // Real word timings when the voice was transcribed; evenly spread for typed or edited text.
    const timed = cue.words?.length === all.length ? cue.words : null;
    const index = Math.max(0, Math.min(all.length - 1, timed ? timed.findLastIndex(word => t >= word.start) : Math.floor((t - cue.start) / step)));
    const k = Math.min(1, (t - (style.mode === 'single' ? timed?.[index].start ?? cue.start + index * step : cue.start)) / 0.18);
    return { words: style.mode === 'single' ? [all[index]] : all, index: style.mode === 'single' ? 0 : index,
      alpha: style.anim ? Math.max(0.05, k) : 1, scale: style.anim === 'pop' ? 0.6 + 0.4 * k : 1, rise: style.anim === 'rise' ? (1 - k) * 0.6 : 0 };
  }
  const colorOf = (i, index) => (style.mode === 'karaoke' && i <= index) || (style.mode === 'word' && i === index) ? style.accent : style.color;
  const layer = make('div', { className: 'c-layer' }), line = make('div', { className: 'c-line' });
  layer.append(line); frame.append(layer);
  const row = make('div', { className: 'c-track' });
  function timeline() {
    const tracks = document.querySelector('#timelineTracks');
    if (!tracks || !window.vanguardAutosave) return;
    const px = 0.7 * (parseFloat($('zoomLabel')?.textContent) || 100), key = px + JSON.stringify(captions);
    if (tracks.lastElementChild !== row) tracks.append(row); // Keep it below the labelled tracks.
    if (row.dataset.key === key) return;
    row.dataset.key = key;
    row.replaceChildren(...captions.map(cue => {
      const block = button(cue.text, event => { event.stopPropagation(); seek(cue.start); });
      Object.assign(block.style, { left: cue.start * px + 'px', width: Math.max(8, (cue.end - cue.start) * px) + 'px' });
      return block;
    }));
  }
  function paint() {
    const t = now(), cue = captions.find(item => t >= item.start && t < item.end), v = cue && view(cue, t);
    const unit = frame.clientWidth / 360, key = v ? JSON.stringify([style, v, unit]) : '';
    if (key !== shown) {
      shown = key;
      line.replaceChildren(...(v ? v.words.map((word, i) => make('span', { textContent: word + ' ', style: `color:${colorOf(i, v.index)}` })) : []));
      if (v) {
        layer.style.top = style.y + '%';
        Object.assign(line.style, { fontFamily: `${style.font}, sans-serif`, fontSize: 20 * unit * style.size / 100 + 'px', letterSpacing: style.spacing * unit + 'px',
          lineHeight: 1 + style.lineGap / 100, webkitTextStroke: style.outline ? `${style.outline / 100}em ${style.stroke}` : '0',
          background: style.boxed ? style.box : 'none', opacity: v.alpha, transform: `translateY(${v.rise}em) scale(${v.scale})` });
      } else line.style.background = 'none';
    }
    timeline();
    requestAnimationFrame(paint);
  }
  window.vanguardDrawLayers = (ctx, w, h, t) => {
    ctx.save(); ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    for (const item of stickers) { const side = item.size * w / 360; ctx.drawImage(item.image, item.x * w - side / 2, item.y * h - side / 2, side, side); }
    const cue = captions.find(item => t >= item.start && t < item.end);
    if (cue) {
      const v = view(cue, t), size = 20 * w / 360 * style.size / 100 * v.scale;
      ctx.font = `800 ${size}px ${style.font}, sans-serif`; ctx.letterSpacing = style.spacing * w / 360 + 'px'; ctx.globalAlpha = v.alpha;
      const lines = [[]];
      v.words.forEach((word, i) => {
        const current = lines.at(-1);
        if (current.length && ctx.measureText([...current.map(item => item[0]), word].join(' ')).width > w * 0.88) lines.push([[word, i]]); else current.push([word, i]);
      });
      const height = size * (1 + style.lineGap / 100);
      lines.forEach((words, n) => {
        const total = ctx.measureText(words.map(item => item[0]).join(' ')).width, y = h * style.y / 100 + n * height + v.rise * size;
        let x = (w - total) / 2;
        if (style.boxed) { ctx.fillStyle = style.box; ctx.fillRect(x - size * 0.3, y - height / 2, total + size * 0.6, height); }
        for (const [word, i] of words) {
          if (style.outline) { ctx.strokeStyle = style.stroke; ctx.lineWidth = size * style.outline / 100; ctx.lineJoin = 'round'; ctx.strokeText(word, x, y); }
          ctx.fillStyle = colorOf(i, v.index); ctx.fillText(word, x, y);
          x += ctx.measureText(word + ' ').width;
        }
      });
    }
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
      button(stamp(cue.start).slice(3, 8), () => seek(cue.start)),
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
  const sync = () => { [...styles.querySelectorAll('.a-grid button')].forEach(item => item.setAttribute('aria-pressed', String(item.textContent === style.name))); for (const [key, input] of Object.entries(inputs)) input[input.type === 'checkbox' ? 'checked' : 'value'] = style[key]; shown = null; };
  function field(label, key, input) {
    inputs[key] = input;
    input.oninput = () => { style[key] = input.type === 'checkbox' ? input.checked : input.type === 'range' ? Number(input.value) : input.value; shown = null; };
    return make('label', {}, make('span', { textContent: label }), input);
  }
  const range = (min, max) => make('input', { type: 'range', min, max });
  const select = options => make('select', {}, ...options.map(([textContent, value]) => make('option', { textContent, value })));
  styles.append(
    make('div', { className: 'a-grid' }, ...Object.entries(templates).map(([name, values]) => button(name, () => { style = { ...base, ...values, name }; sync(); }))),
    field('Fuente', 'font', select(fonts)), field('Color', 'color', make('input', { type: 'color' })), field('Destacado', 'accent', make('input', { type: 'color' })),
    field('Color de contorno', 'stroke', make('input', { type: 'color' })), field('Contorno', 'outline', range(0, 30)),
    field('Fondo', 'boxed', make('input', { type: 'checkbox' })), field('Color de fondo', 'box', make('input', { type: 'color' })),
    field('Escala', 'size', range(60, 220)), field('Carácter', 'spacing', range(-2, 12)), field('Línea', 'lineGap', range(0, 60)), field('Posición', 'y', range(10, 92)),
    field('Mayúsculas', 'upper', make('input', { type: 'checkbox' })),
    field('Animación', 'anim', select([['Ninguna', ''], ['Rebote', 'pop'], ['Aparecer', 'fade'], ['Subir', 'rise']])),
    field('Palabras', 'mode', select([['Resaltar la que se dice', 'word'], ['Karaoke', 'karaoke'], ['Sin resaltar', ''], ['Una a la vez', 'single']])));
  sync();
  // Subtitles and their design are kept per project on this device.
  let projectId = null, saved = '';
  setInterval(() => {
    const id = window.vanguardAutosave?.getProjectSnapshot?.().id;
    if (!id) return;
    try {
      if (id !== projectId) {
        projectId = id;
        const data = JSON.parse(localStorage.getItem('vc-captions:' + id) || 'null');
        captions = data?.captions || []; style = { ...base, ...data?.style }; saved = JSON.stringify({ captions, style });
        sync(); render();
      } else if (JSON.stringify({ captions, style }) !== saved) {
        saved = JSON.stringify({ captions, style });
        localStorage.setItem('vc-captions:' + id, saved);
      }
    } catch { /* Storage unavailable: subtitles stay for this session. */ }
  }, 700);
  requestAnimationFrame(paint);
  const panel = make('section', { className: 'panel', id: 'panel-captions' },
    make('h2', { textContent: 'Subtítulos' }), styles,
    button('+ Añadir en el cursor', () => { const start = now(); captions.push({ start, end: start + 2, text: 'Escribe aquí' }); render(); }),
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

  function addSticker(src) {
    const item = { x: .5, y: .4, size: 72, image: make('img', { src, alt: 'sticker', draggable: false }) }, el = make('div', { className: 's-item', title: 'Arrastra. Rueda: tamaño. Doble clic: quitar' });
    const place = () => Object.assign(el.style, { left: item.x * 100 + '%', top: item.y * 100 + '%', width: item.size + 'px' });
    el.onpointerdown = event => { event.stopPropagation(); event.preventDefault(); el.setPointerCapture(event.pointerId); };
    el.onpointermove = event => {
      if (!el.hasPointerCapture(event.pointerId)) return;
      const box = frame.getBoundingClientRect();
      item.x = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)); item.y = Math.min(1, Math.max(0, (event.clientY - box.top) / box.height)); place();
    };
    el.onwheel = event => { event.preventDefault(); item.size = Math.min(300, Math.max(20, item.size - Math.sign(event.deltaY) * 8)); place(); };
    el.ondblclick = () => { stickers.splice(stickers.indexOf(item), 1); el.remove(); };
    el.append(item.image.cloneNode()); stickers.push(item); place(); frame.append(el);
  }
  // The owner's own emoticon set.
  const all = Array.from({ length: 112 }, (_, i) => `stickers/${String(i + 1).padStart(3, '0')}.webp`);
  $('panel-stickers').append(make('h4', { textContent: 'Mis emoticones' }), make('div', { className: 's-grid' },
    ...all.map((src, i) => make('button', { type: 'button', title: 'Emoticón ' + (i + 1), onclick: () => addSticker(src) }, make('img', { src, alt: 'Emoticón ' + (i + 1), loading: 'lazy' })))));
})();
