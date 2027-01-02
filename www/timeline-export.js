/* Exports the whole timeline in real time, adds a timed block for the title and one media import button. */
(() => {
  const $ = id => document.getElementById(id), make = (tag, props = {}) => Object.assign(document.createElement(tag), props);
  const project = () => window.vanguardAutosave?.getProjectSnapshot?.();
  const load = (tag, url) => new Promise((resolve, reject) => {
    const el = make(tag, { preload: 'auto', src: url });
    el.onloadeddata = () => resolve(el);
    el.onerror = () => reject(new Error('No se pudo leer un archivo de la línea de tiempo.'));
  });
  let title = { start: 0, end: null }, stop = false;

  async function exportTimeline() {
    const data = project(), sequence = data.sequences[0], fps = data.settings.frameRate.numerator / data.settings.frameRate.denominator;
    const anyVideo = sequence.tracks.filter(track => track.type === 'video');
    const clips = sequence.tracks.filter(track => track.type !== 'text').flatMap(track => track.clips.map(clip => ({ track, clip,
      start: clip.timelineStartFrame / fps, end: (clip.timelineStartFrame + clip.durationFrames) / fps, from: clip.sourceInFrame / fps })));
    const total = Math.max(window.vanguardExtraEnd?.() || 0, ...clips.map(item => item.end));
    if (!total) throw new Error('La línea de tiempo está vacía.');
    const quality = Number($('exportQuality').value), [a, b] = $('aspect').value.split(':').map(Number);
    const canvas = make('canvas', { width: a >= b ? Math.round(quality * a / b / 2) * 2 : quality, height: a >= b ? quality : Math.round(quality * b / a / 2) * 2 });
    const ctx = canvas.getContext('2d'), before = make('canvas', { width: canvas.width, height: canvas.height });
    const audio = new AudioContext(), mix = audio.createMediaStreamDestination();
    for (const item of clips) {
      const source = window.vanguardAutosave.mediaRegistry.resolve(item.clip.mediaId);
      if (!source?.url) throw new Error('Falta un archivo: vuelve a importarlo.');
      item.el = await load(item.track.type === 'video' ? 'video' : 'audio', source.url);
      item.el.currentTime = item.from;
      const gain = audio.createGain();
      gain.gain.value = item.clip.muted || item.track.muted ? 0 : item.clip.gain ?? 1;
      audio.createMediaElementSource(item.el).connect(gain).connect(mix);
      item.gain = gain; item.level = gain.gain.value;
    }
    const stream = canvas.captureStream(30);
    mix.stream.getAudioTracks().forEach(track => stream.addTrack(track));
    const mimeType = (window.vanguardMimes?.() || []).find(type => MediaRecorder.isTypeSupported(type)) || 'video/webm';
    const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: quality >= 1080 ? 8e6 : 4e6 }), chunks = [];
    recorder.ondataavailable = event => chunks.push(event.data);
    const finished = new Promise(resolve => { recorder.onstop = resolve; });
    const cuts = clips.filter(item => item.track === anyVideo[0]).sort((x, y) => x.start - y.start).slice(1);
    await audio.resume();
    recorder.start(500);
    const began = performance.now();
    await new Promise(resolve => {
      (function frame() {
        const t = (performance.now() - began) / 1000;
        if (t >= total || stop) return resolve();
        ctx.fillStyle = '#000'; ctx.fillRect(0, 0, canvas.width, canvas.height);
        for (const item of clips) {
          const live = t >= item.start && t < item.end;
          const fade = live && item.track.type === 'video' ? window.vanguardFade?.(item.clip.id, t - item.start, item.end - item.start) : null;
          if (fade) item.gain.gain.value = item.level * fade.audio;
          if (live && item.el.paused) item.el.play().catch(() => {});
          if (!live && !item.el.paused) item.el.pause();
          if (!live || item.track.type !== 'video' || item.track.enabled === false) continue;
          const scale = Math.min(canvas.width / item.el.videoWidth, canvas.height / item.el.videoHeight);
          const w = item.el.videoWidth * scale, h = item.el.videoHeight * scale;
          ctx.globalAlpha = fade?.image ?? 1;
          const x = (canvas.width - w) / 2, y = (canvas.height - h) / 2;
          if (!window.vanguardChroma?.draw(ctx, item.el, item.clip.id, x, y, w, h)) ctx.drawImage(item.el, x, y, w, h);
          ctx.globalAlpha = 1;
        }
        const cut = cuts.find(item => t >= item.start && t < item.start + 0.7);
        const mixed = cut !== undefined && window.vanguardTransition?.(before, canvas, (t - cut.start) / 0.7, cut.clip.id);
        if (mixed) ctx.drawImage(mixed, 0, 0);
        else if (cut === undefined) before.getContext('2d').drawImage(canvas, 0, 0);
        const text = $('overlayText').value.trim();
        if (text && t >= title.start && t < (title.end ?? total)) {
          const size = Number($('fontSize').value) * canvas.width / 360, place = window.vanguardTextPos || { x: .5, y: { top: .12, bottom: .88 }[$('textPosition').value] ?? .5 };
          ctx.font = `800 ${size}px ${window.vanguardTextStyle?.font || 'system-ui'}`;
          ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = $('textColor').value;
          if (window.vanguardDrawText) window.vanguardDrawText(ctx, text, place.x * canvas.width, place.y * canvas.height, canvas.width * .9, size);
          else ctx.fillText(text, place.x * canvas.width, place.y * canvas.height);
        }
        window.vanguardDrawLayers?.(ctx, canvas.width, canvas.height, t);
        $('tlStatus').textContent = `Exportando ${Math.floor(t)} de ${Math.ceil(total)} s`;
        requestAnimationFrame(frame);
      })();
    });
    clips.forEach(item => item.el.pause());
    recorder.stop(); await finished; await audio.close();
    return new Blob(chunks, { type: mimeType });
  }

  const status = make('p', { id: 'tlStatus' });
  $('startExport').before(status);
  let running = false;
  document.addEventListener('click', async event => {
    if (event.target.id === 'closeModal') stop = true;
    if (event.target.id !== 'startExport' || !project()?.sequences[0].tracks.some(track => track.clips.length)) return;
    event.stopImmediatePropagation(); // Replaces the old single-file exporter.
    if (running) return;
    running = true; stop = false;
    try {
      const blob = await exportTimeline();
      if (stop) return;
      const link = make('a', { href: URL.createObjectURL(blob), download: 'vanguard-cut.' + (blob.type.includes('mp4') ? 'mp4' : 'webm'), textContent: 'Descargar vídeo', className: 'd-import' });
      status.replaceChildren(`Vídeo exportado (${(blob.size / 1048576).toFixed(1)} MB). `, link);
      $('exportTitle').textContent = 'Vídeo exportado';
      $('exportDone').classList.remove('hidden');
    } catch (error) { status.textContent = 'No se pudo exportar: ' + error.message; }
    finally { running = false; }
  }, true);

  // Timed title block: drag its ends to choose when the title is on screen.
  const row = make('div', { className: 'c-track t-row' });
  const block = make('button', { type: 'button', className: 't-block' });
  const left = make('i'), right = make('i', { className: 'end' }), label = make('span');
  block.append(left, label, right); row.append(block);
  const pixels = () => 0.7 * (parseFloat($('zoomLabel')?.textContent) || 100);
  for (const [handle, key] of [[left, 'start'], [right, 'end']]) {
    handle.onpointerdown = event => { event.preventDefault(); event.stopPropagation(); handle.setPointerCapture(event.pointerId); };
    handle.onpointermove = event => {
      if (!handle.hasPointerCapture(event.pointerId)) return;
      const value = Math.max(0, (event.clientX - row.getBoundingClientRect().left) / pixels());
      title[key] = key === 'start' ? Math.min(value, (title.end ?? 1e9) - .3) : Math.max(value, title.start + .3);
    };
  }
  setInterval(() => {
    const tracks = $('timelineTracks'), text = $('overlayText').value.trim();
    if (!tracks) return;
    if (!text) { row.remove(); $('titleOverlay').style.visibility = ''; return; }
    if (!row.isConnected) tracks.append(row);
    const length = Math.max(5, ...(window.vanguardTimelineClips?.() || []).map(clip => (clip.timelineStartFrame + clip.durationFrames) / (window.vanguardFps || 30)));
    const end = title.end ?? length; // Until its block is resized, the title lasts the whole video.
    const at = (window.vanguardTimelineFrame ?? 0) / (window.vanguardFps || 30);
    Object.assign(block.style, { left: title.start * pixels() + 'px', width: (end - title.start) * pixels() + 'px' });
    label.textContent = 'T  ' + text;
    const show = at >= title.start && at < end ? '' : 'hidden';
    $('titleOverlay').style.visibility = show;
    document.querySelectorAll('.t-handle').forEach(handle => { handle.style.visibility = show; });
  }, 100);

  // One button for video and audio files.
  const input = make('input', { type: 'file', accept: 'video/*,audio/*', multiple: true, hidden: true, id: 'mediaAny' });
  const send = (id, files) => {
    if (!files.length) return;
    const transfer = new DataTransfer();
    files.forEach(file => transfer.items.add(file));
    $(id).files = transfer.files;
    $(id).dispatchEvent(new Event('change', { bubbles: true }));
  };
  input.onchange = () => {
    const videos = [...input.files].filter(file => file.type.startsWith('video/'));
    send('audioMediaInput', [...input.files].filter(file => file.type.startsWith('audio/')));
    if (videos.length && !$('video').currentSrc) { send('videoInput', [videos.shift()]); setTimeout(() => send('multiMediaInput', videos), 4000); }
    else send('multiMediaInput', videos);
    input.value = '';
  };
  const button = make('button', { type: 'button', className: 'd-import', textContent: '＋ Importar archivos multimedia', onclick: () => input.click() });
  $('panel-media').prepend(button, input);
  $('panel-media').querySelectorAll('button, label').forEach(el => { if (/Importar vídeo|Añadir varios|Importar audio/.test(el.textContent)) el.style.display = 'none'; });

  // Side bar: an import icon on top and a transitions panel with one button per effect.
  const rail = document.querySelector('.rail');
  const tab = (icon, text, onclick) => make('button', { type: 'button', className: 'rail-btn', innerHTML: `<span>${icon}</span>${text}`, onclick });
  rail.prepend(tab('⤓', 'Importar', () => input.click()));
  const list = make('div', { className: 'a-grid' });
  const choose = (value, button) => {
    const select = $('transitionSelect');
    select.value = value;
    select.dispatchEvent(new Event('change'));
    [...list.children].forEach(other => other.setAttribute('aria-pressed', String(other === button)));
  };
  [['Ninguna', ''], ...(window.vanguardGLTransitions || []).map((item, i) => [item.n, String(i)])].forEach(([name, value]) => {
    const button = make('button', { type: 'button', textContent: name });
    button.onclick = () => choose(value, button);
    list.append(button);
  });
  const search = make('input', { className: 'c-editor', placeholder: 'Buscar (fade, zoom, wipe, cube…)',
    oninput: () => [...list.children].forEach(button => { button.hidden = !button.textContent.toLowerCase().includes(search.value.toLowerCase()); }) });
  const panel = make('section', { className: 'panel', id: 'panel-transitions' });
  panel.append(make('h2', { textContent: 'Transiciones' }), make('p', { textContent: 'Toca una para ver una muestra. Se usa en todos los cortes. Para cambiar solo uno, selecciona el clip que entra y usa «Este corte», sobre la línea de tiempo.' }), search, list);
  document.querySelector('.sidebar').append(panel);
  const open = tab('⧉', 'Transiciones', () => {
    document.querySelectorAll('.rail-btn').forEach(other => other.classList.toggle('active', other === open));
    document.querySelectorAll('.panel').forEach(other => other.classList.toggle('active', other === panel));
  });
  open.dataset.panel = 'transitions';
  rail.insertBefore(open, rail.children[4] || null);
})();
