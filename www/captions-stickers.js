/* Subtitles (manual or SRT) and free stickers, drawn over the preview and in the exporter. */
(() => {
  const $ = id => document.getElementById(id), frame = $('videoFrame'), video = $('video');
  const make = (tag, props = {}, ...children) => { const el = Object.assign(document.createElement(tag), props); el.append(...children); return el; };
  const button = (textContent, onclick) => make('button', { type: 'button', textContent, onclick });
  const looks = { Clásico: ['#fff', '#000', ''], Amarillo: ['#ffe000', '#000', ''], Caja: ['#fff', '', '#000000cc'], Karaoke: ['#ffffff66', '#000', '', '#3dff8b'], Palabra: ['#fff', '#000', '', '', 1] };
  let look = 'Clásico', captions = [], stickers = [];
  const now = () => (window.vanguardTimelineFrame ?? 0) / (window.vanguardFps || 30) || video.currentTime || 0;
  // Words shown at a time, and how many have already been sung.
  const state = (cue, t) => {
    const words = cue.text.split(/\s+/), done = Math.min(words.length, Math.floor((t - cue.start) / (cue.end - cue.start) * words.length) + 1);
    return looks[look][4] ? { words: [words[done - 1]], done: 1 } : { words, done };
  };
  const layer = make('div', { className: 'c-layer' }), line = make('div', { className: 'c-line' });
  layer.append(line); frame.append(layer);
  let shown = '';
  function paint() {
    const t = now(), cue = captions.find(item => t >= item.start && t < item.end);
    const [color, stroke, box, sung] = looks[look];
    const view = cue && state(cue, t), key = cue ? look + view.words.join(' ') + view.done : '';
    if (key !== shown) {
      shown = key;
      line.replaceChildren(...(view ? view.words.map((word, i) => make('span', { textContent: word + ' ', style: `color:${sung && i < view.done ? sung : color}` })) : []));
      line.style.cssText = `-webkit-text-stroke:${stroke ? '.15em ' + stroke : '0'};background:${box && view ? box : 'none'}`;
    }
    requestAnimationFrame(paint);
  }
  requestAnimationFrame(paint);
  window.vanguardDrawLayers = (ctx, w, h, t) => {
    ctx.save(); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const item of stickers) { ctx.font = `${item.size * w / 360}px system-ui`; ctx.fillStyle = '#fff'; ctx.fillText(item.emoji, item.x * w, item.y * h); }
    const cue = captions.find(item => t >= item.start && t < item.end);
    if (cue) {
      const [color, stroke, box, sung] = looks[look], view = state(cue, t), size = w / 18, text = view.words.join(' ');
      ctx.font = `800 ${size}px system-ui`;
      const width = Math.min(ctx.measureText(text).width, w * .9);
      if (box) { ctx.fillStyle = box; ctx.fillRect(w / 2 - width / 2 - size * .3, h * .82 - size * .7, width + size * .6, size * 1.4); }
      if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = size * .15; ctx.strokeText(text, w / 2, h * .82, w * .9); }
      ctx.fillStyle = sung || color; ctx.fillText(text, w / 2, h * .82, w * .9);
    }
    ctx.restore();
  };

  const stamp = s => new Date(Math.round(s * 1000)).toISOString().slice(11, 23).replace('.', ',');
  const seconds = s => s.trim().replace(',', '.').split(':').reduce((total, part) => total * 60 + Number(part), 0);
  const list = make('div', { className: 'c-list' });
  function render() {
    captions.sort((a, b) => a.start - b.start);
    list.replaceChildren(...captions.map(cue => make('div', { className: 'c-row' },
      button(stamp(cue.start).slice(3, 8), () => { $('seek').value = cue.start / (Number(video.duration) || 1); window.vanguardTimelineFrame = Math.round(cue.start * (window.vanguardFps || 30)); document.dispatchEvent(new CustomEvent('vanguard:timeline-seek', { detail: { frame: window.vanguardTimelineFrame } })); }),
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
  const styles = make('div', { className: 'a-grid' }, ...Object.keys(looks).map(name => button(name, () => { look = name; shown = null; })));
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
        const project = window.vanguardAutosave?.getProjectSnapshot?.();
        const clips = project?.sequences[0].tracks.find(track => track.type === 'video')?.clips || [];
        if (clips.length) {
          const { mapCaptionsToClips } = await import('./src/core/caption-mapping.mjs');
          const rate = project.settings.frameRate;
          // Only clips cut from the transcribed file follow its timing.
          const name = document.getElementById('clipName')?.textContent;
          const mine = clips.filter(clip => project.media.find(media => media.id === clip.mediaId)?.name === name);
          found = mapCaptionsToClips(found, mine.length ? mine : clips, rate.numerator / rate.denominator);
        }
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

  function addSticker(emoji) {
    const item = { emoji, x: .5, y: .4, size: 56 }, el = make('div', { className: 's-item', textContent: emoji, title: 'Arrastra. Rueda: tamaño. Doble clic: quitar' });
    const place = () => Object.assign(el.style, { left: item.x * 100 + '%', top: item.y * 100 + '%', fontSize: item.size + 'px' });
    el.onpointerdown = event => { event.stopPropagation(); event.preventDefault(); el.setPointerCapture(event.pointerId); };
    el.onpointermove = event => {
      if (!el.hasPointerCapture(event.pointerId)) return;
      const box = frame.getBoundingClientRect();
      item.x = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)); item.y = Math.min(1, Math.max(0, (event.clientY - box.top) / box.height)); place();
    };
    el.onwheel = event => { event.preventDefault(); item.size = Math.min(200, Math.max(20, item.size - Math.sign(event.deltaY) * 8)); place(); };
    el.ondblclick = () => { stickers.splice(stickers.indexOf(item), 1); el.remove(); };
    stickers.push(item); place(); frame.append(el);
  }
  const emojis = '😂 🤣 😍 🥰 😎 🤩 😭 😱 🤔 😴 🤯 🥳 😡 🙈 🐱 🐶 🌸 🌈 ⭐ ✨ 🔥 ❤️ 💔 💯 👍 👏 👋 🙏 👀 🎉 🎄 🎁 🎵 📣 💡 ⚡ ➡️ ⬅️ ⬇️ ⭕ ❌ ✅'.split(' ');
  $('panel-stickers').append(make('h4', { textContent: 'Stickers libres' }), make('div', { className: 's-grid' }, ...emojis.map(emoji => button(emoji, () => addSticker(emoji)))));
})();
