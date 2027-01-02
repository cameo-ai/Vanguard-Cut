/* Wide screens: library top left, player in the middle, details right, timeline across the bottom. */
(() => {
  if (!window.matchMedia('(min-width:1000px)').matches) return;
  const q = s => document.querySelector(s), $ = id => document.getElementById(id);
  const box = (cls, ...nodes) => { const el = document.createElement('div'); el.className = cls; el.append(...nodes.filter(Boolean)); return el; };
  const workspace = q('.workspace');
  const library = box('d-library', q('.rail'), q('.sidebar'));
  const player = box('d-player', q('.preview-head'), q('.preview-stage'), q('.transport'));
  const details = box('d-details');
  details.innerHTML = '<h3>Detalles</h3>';
  const bottom = box('d-timeline');
  workspace.append(library, player, details, bottom); // Attach before moving, so ids stay findable.
  details.append(...['audioClipControls', 'audioAutomationControls', 'audioTrackControls'].map($).filter(Boolean));
  bottom.append(q('.timeline-actions'), q('.trim-controls'), q('.timeline'));
  [...workspace.children].forEach(child => { if (![library, player, details, bottom].includes(child)) child.style.display = 'none'; });
  document.body.classList.add('d-editor');
})();
