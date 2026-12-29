/* Phone layout: moves the existing controls into a touch editor shell, keeping their ids and listeners. */
(() => {
  if (!window.matchMedia('(max-width:650px)').matches) return;
  const $ = id => document.getElementById(id), q = s => document.querySelector(s);
  const icon = d => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
  const make = (tag, cls, html = '') => Object.assign(document.createElement(tag), { className: cls, innerHTML: html });
  const button = (cls, label, html, action) => {
    const b = make('button', cls, html); b.type = 'button'; b.setAttribute('aria-label', label); b.onclick = action; return b;
  };
  const workspace = q('.workspace'), sidebar = q('.sidebar'), timeline = q('.timeline');
  if (!workspace || !sidebar || !timeline || !$('exportQuality') || !$('playBtn')) return;
  const sheet = make('div', 'm-sheet'); sheet.hidden = true;
  const body = make('div', 'm-sheet-body');
  const edits = make('div', 'm-group'), menu = make('div', 'm-group');
  const close = () => { sheet.hidden = true; };
  const open = view => { [sidebar, edits, menu].forEach(v => { v.hidden = v !== view; }); sheet.hidden = false; };
  sheet.append(button('m-sheet-close', 'Cerrar panel', 'Listo ✓', close), body);
  body.append(sidebar, edits, menu);
  workspace.append(sheet); // Attach first: getElementById cannot find detached nodes.
  edits.append(...[q('.timeline-actions'), $('audioClipControls'), $('audioAutomationControls'), $('audioTrackControls')].filter(Boolean));
  menu.append(...[$('projectName'), $('saveProjectBtn'), $('openProjectBtn'), $('recentProjectsBtn'), $('aspect')].filter(Boolean));

  const top = make('div', 'm-top');
  const quality = $('exportQuality').cloneNode(true); quality.removeAttribute('id'); quality.className = 'm-quality';
  quality.onchange = () => { $('exportQuality').value = quality.value; };
  [...quality.options].forEach(o => { o.textContent = o.value + 'p'; });
  top.append(button('m-icon', 'Proyecto', icon('M3 6h7l2 2h9v11H3z'), () => open(menu)), quality,
    button('m-export', 'Exportar', 'Exportar', () => $('exportBtn').click()));

  const transport = make('div', 'm-transport');
  const undo = button('m-icon', 'Deshacer', icon('M9 7L4 12l5 5M4 12h10a6 6 0 016 6'), () => $('undoEdit').click());
  const redo = button('m-icon', 'Rehacer', icon('M15 7l5 5-5 5M20 12H10a6 6 0 00-6 6'), () => $('redoEdit').click());
  const sync = () => { undo.disabled = $('undoEdit').disabled; redo.disabled = $('redoEdit').disabled; };
  new MutationObserver(sync).observe(edits, { subtree: true, attributes: true, attributeFilter: ['disabled'] }); sync();
  transport.append(button('m-icon', 'Pantalla completa', icon('M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5'),
    () => q('.preview-stage').requestFullscreen?.()), $('playBtn'), undo, redo);

  const time = make('div', 'm-time'); time.append($('currentTime'), ' / ', $('duration'));
  const area = make('div', 'm-timeline');
  const mute = button('m-mute', 'Silenciar', icon('M4 10v4h4l5 4V6L8 10zM17 9a4 4 0 010 6') + '<small>Silenciar</small>', () => {
    const video = $('video'); video.muted = !video.muted;
    mute.querySelector('small').textContent = video.muted ? 'Activar audio' : 'Silenciar';
  });
  const add = button('m-add', 'Añadir vídeo', '+', () => $($('video').currentSrc ? 'multiMediaInput' : 'videoInput').click());
  area.append(mute, timeline, add);

  const nav = make('nav', 'm-nav');
  const panel = (name, then) => () => { const railButton = q(`.rail-btn[data-panel="${name}"]`); if (!railButton) return; railButton.click(); open(sidebar); then?.(); };
  for (const [label, d, action] of [
    ['Dividir', 'M12 3v18M7 8l-4 4 4 4M17 8l4 4-4 4', () => $('splitAtPlayhead').click()],
    ['Borrar', 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13', () => $('rippleDeleteSelected').click()],
    ['Ediciones', 'M6 9a3 3 0 100-6 3 3 0 000 6zM6 21a3 3 0 100-6 3 3 0 000 6zM8 8l12 10M8 16L20 6', () => open(edits)],
    ['Audio', 'M9 18V5l10-2v13M9 18a3 3 0 11-6 0 3 3 0 016 0zM19 16a3 3 0 11-6 0 3 3 0 016 0z', panel('media', () => $('addAudioMediaBtn')?.scrollIntoView({ block: 'center', behavior: 'smooth' }))],
    ['Texto', 'M5 6V4h14v2M12 4v16M9 20h6', panel('text')],
    ['Efectos', 'M12 3l3 6 6 1-4 5 1 6-6-3-6 3 1-6-4-5 6-1z', panel('filters')],
    ['Superposición', 'M4 4h16v16H4zM12 12h6v6h-6z', panel('pip')],
    ['Subtítulos', 'M3 5h18v14H3zM7 12h4M13 12h4M7 16h10', panel('text', () => $('overlayText')?.scrollIntoView({ block: 'center', behavior: 'smooth' }))],
  ]) nav.append(button('', label, icon(d) + `<small>${label}</small>`, action));

  const stickersShortcut = button('m-sheet-shortcut', 'Abrir stickers', icon('M12 21a9 9 0 110-18 9 9 0 010 18zM8 14c2 3 6 3 8 0M9 9h.01M15 9h.01') + '<span>Stickers</span>', panel('stickers'));
  $('panel-text').append(stickersShortcut);

  document.body.classList.add('m-editor');
  workspace.prepend(top);
  workspace.append(transport, time, area, nav, sheet);
})();
