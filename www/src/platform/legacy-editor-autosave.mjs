import { createAutosaveCoordinator } from '../core/autosave-coordinator.mjs';
import { buildEditorProjectSnapshot } from '../core/editor-project-snapshot.mjs';
import { createPlatformAutosaveStorage } from './desktop-autosave-storage.mjs';
import { bindAutosaveLifecycle } from './autosave-lifecycle.mjs';

function createProjectId() {
  const key = 'vanguard-cut:active-project-id';
  try {
    const existing = globalThis.localStorage?.getItem(key);
    if (existing && /^[a-zA-Z0-9_-]{1,100}$/.test(existing)) return existing;
  } catch { /* Private browsing or disabled storage: use a session-only id. */ }
  const created = globalThis.crypto?.randomUUID?.() || 'vcut-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  try { globalThis.localStorage?.setItem(key, created); } catch { /* Recovery remains available for this session only. */ }
  return created;
}

function element(id) {
  return globalThis.document?.getElementById(id) || null;
}

/** Connect the existing single-clip editor UI to the versioned project model and autosave core. */
export async function connectLegacyEditorAutosave({
  documentRef = globalThis.document,
  windowRef = globalThis.window,
  onStatus = status => {
    const target = element('saveStatus');
    if (target) target.textContent = status;
  },
  onError = error => {
    const target = element('saveStatus');
    if (target) target.textContent = 'Error de guardado';
    const toast = element('toast');
    if (toast) {
      toast.textContent = 'No se pudo guardar el proyecto: ' + (error?.message || error);
      toast.classList.add('show');
    }
  },
} = {}) {
  if (!documentRef) return null;
  const projectId = createProjectId();
  let disposed = false;
  let currentMedia = null;
  let coordinator;
  let unbindLifecycle = () => {};
  const listeners = [];

  const readSnapshot = () => buildEditorProjectSnapshot({
    projectId,
    name: element('projectName')?.value || 'Mi primer vídeo',
    aspect: element('aspect')?.value || '9:16',
    duration: Number(element('video')?.duration) || 0,
    trimStart: (Number(element('trimStart')?.value) || 0) / 10,
    trimEnd: (Number(element('trimEnd')?.value) || 0) / 10,
    media: currentMedia,
    text: element('overlayText')?.value || '',
    fontSize: Number(element('fontSize')?.value) || 34,
    textColor: element('textColor')?.value || '#ffffff',
    textPosition: element('textPosition')?.value || 'center',
    textShadow: element('textShadow')?.checked ?? true,
    filter: documentRef.querySelector('[data-filter].selected')?.dataset.filter || 'none',
    brightness: Number(element('brightness')?.value) || 100,
    contrast: Number(element('contrast')?.value) || 100,
    saturation: Number(element('saturation')?.value) || 100,
    muted: Boolean(element('video')?.muted),
  });

  try {
    const storage = await createPlatformAutosaveStorage();
    if (disposed) return null;
    coordinator = createAutosaveCoordinator({
      getProject: readSnapshot,
      storage,
      onError: (error, reason) => {
        onError(error, reason);
      },
    });
  } catch (error) {
    onError(error, 'initialize-storage');
    return null;
  }

  const markDirty = () => {
    if (disposed || !coordinator) return;
    try {
      coordinator.markDirty();
      onStatus('Cambios pendientes…');
    } catch (error) {
      onError(error, 'mark-dirty');
    }
  };
  const listen = (target, eventName, handler) => {
    if (!target?.addEventListener) return;
    target.addEventListener(eventName, handler);
    listeners.push(() => target.removeEventListener(eventName, handler));
  };

  [
    ['projectName', 'input'], ['aspect', 'change'],
    ['overlayText', 'input'], ['fontSize', 'input'], ['textColor', 'input'],
    ['textPosition', 'change'], ['textShadow', 'change'],
    ['brightness', 'input'], ['contrast', 'input'], ['saturation', 'input'],
    ['trimStart', 'input'], ['trimEnd', 'input'],
  ].forEach(([id, eventName]) => listen(element(id), eventName, markDirty));

  documentRef.querySelectorAll('[data-filter]').forEach(button => listen(button, 'click', () => {
    // The editor's own click handler updates the selected filter class first.
    queueMicrotask(markDirty);
  }));

  listen(element('videoInput'), 'change', event => {
    const file = event.target?.files?.[0];
    if (!file) return;
    currentMedia = { name: file.name, type: file.type, size: file.size, lastModified: file.lastModified };
    markDirty();
  });
  listen(element('video'), 'loadedmetadata', markDirty);
  listen(element('muteBtn'), 'click', () => queueMicrotask(markDirty));
  listen(element('resetAdjust'), 'click', () => queueMicrotask(markDirty));
  listen(element('undoBtn'), 'click', () => queueMicrotask(markDirty));

  unbindLifecycle = bindAutosaveLifecycle({
    coordinator,
    documentRef,
    windowRef,
    onError,
  });

  // A recovery snapshot is kept separate from the editor state until the recovery
  // UI can safely preview and restore it; never silently replace the current edit.
  try {
    const snapshots = await storage.listRecoverySnapshots(projectId);
    if (snapshots.length) onStatus('Copia de seguridad disponible');
    else onStatus('Guardado inteligente listo');
  } catch (error) {
    onError(error, 'inspect-recovery');
  }

  return Object.freeze({
    projectId,
    markDirty,
    flush: options => coordinator.flush(options),
    dispose() {
      disposed = true;
      listeners.splice(0).forEach(remove => remove());
      unbindLifecycle();
      coordinator.dispose();
    },
  });
}

if (typeof document !== 'undefined') {
  const start = () => {
    connectLegacyEditorAutosave().then(api => {
      if (api) globalThis.vanguardAutosave = api;
    }).catch(error => {
      const status = element('saveStatus');
      if (status) status.textContent = 'Guardado no disponible';
      console.error('[Vanguard-Cut] Autosave initialization failed:', error);
    });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
}
