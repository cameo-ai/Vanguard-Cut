import { createAutosaveCoordinator } from '../core/autosave-coordinator.mjs';
import { buildEditorProjectSnapshot } from '../core/editor-project-snapshot.mjs';
import { parseProject, serializeProject } from '../core/project-model.mjs';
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
  let projectId = createProjectId();
  let projectRevision = 0;
  let currentProjectPath = null;
  let disposed = false;
  let currentMedia = null;
  let loadedDuration = 0;
  let coordinator;
  let storageAdapter;
  let unbindLifecycle = () => {};
  const listeners = [];

  const readSnapshot = () => buildEditorProjectSnapshot({
    projectId,
    name: element('projectName')?.value || 'Mi primer vídeo',
    aspect: element('aspect')?.value || '9:16',
    duration: Math.max(Number(element('video')?.duration) || 0, loadedDuration),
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
    storageAdapter = await createPlatformAutosaveStorage();
    if (disposed) return null;
    coordinator = createAutosaveCoordinator({
      getProject: readSnapshot,
      storage: storageAdapter,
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

  listen(element('saveProjectBtn'), 'click', () => {
    saveProjectAs().catch(error => onError(error, 'save-project'));
  });
  listen(element('openProjectBtn'), 'click', () => element('openProjectInput')?.click());
  listen(element('openProjectInput'), 'change', event => {
    const file = event.target?.files?.[0];
    if (!file) return;
    openProjectFile(file).catch(error => onError(error, 'open-project')).finally(() => {
      event.target.value = '';
    });
  });

  listen(element('videoInput'), 'change', event => {
    const file = event.target?.files?.[0];
    if (!file) return;
    loadedDuration = 0;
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
    const snapshots = await storageAdapter.listRecoverySnapshots(projectId);
    if (snapshots.length) onStatus('Copia de seguridad disponible');
    else onStatus('Guardado inteligente listo');
  } catch (error) {
    onError(error, 'inspect-recovery');
  }

  const saveProjectAs = async () => {
    const project = readSnapshot();
    project.updatedAt = new Date().toISOString();
    const contents = serializeProject(project);
    let path = null;
    const bridge = globalThis.vanguardDesktop?.autosave;
    if (bridge?.chooseProjectPath && bridge?.writeProjectAtomic) {
      path = await bridge.chooseProjectPath({ suggestedName: (project.name || 'Proyecto') + '.vcut' });
      if (!path) return { canceled: true };
      await bridge.writeProjectAtomic({ projectId, revision: ++projectRevision, path, contents, savedAt: project.updatedAt });
      currentProjectPath = path;
    } else if (globalThis.Capacitor?.isNativePlatform?.() && storageAdapter?.writeProjectAtomic) {
      const safeName = (project.name || 'Proyecto').replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'Proyecto';
      currentProjectPath = 'projects/' + safeName + '.vcut';
      await storageAdapter.writeProjectAtomic({ projectId, revision: ++projectRevision, path: currentProjectPath, contents, savedAt: project.updatedAt });
    } else {
      const blob = new Blob([contents], { type: 'application/vnd.vanguard-cut+json' });
      const url = URL.createObjectURL(blob);
      const anchor = documentRef.createElement('a');
      anchor.href = url;
      anchor.download = (project.name || 'Proyecto').replace(/[\\/:*?"<>|]+/g, '_') + '.vcut';
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    onStatus('Proyecto guardado');
    return { canceled: false, path: currentProjectPath };
  };

  const applyProject = project => {
    projectId = project.id;
    try { globalThis.localStorage?.setItem('vanguard-cut:active-project-id', projectId); } catch {}
    const videoClip = project.sequences.flatMap(sequence => sequence.tracks).find(track => track.type === 'video')?.clips?.[0];
    const audioClip = project.sequences.flatMap(sequence => sequence.tracks).find(track => track.type === 'audio')?.clips?.[0];
    const textClip = project.sequences.flatMap(sequence => sequence.tracks).find(track => track.type === 'text')?.clips?.[0];
    const setValue = (id, value) => { const node = element(id); if (node && value !== undefined && value !== null) node.value = String(value); };
    setValue('projectName', project.name);
    setValue('aspect', project.settings.width > project.settings.height ? '16:9' : project.settings.width === project.settings.height ? '1:1' : '9:16');
    setValue('overlayText', textClip?.content || '');
    setValue('fontSize', textClip?.style?.fontSize ?? 34);
    setValue('textColor', textClip?.style?.color || '#ffffff');
    setValue('textPosition', textClip?.style?.position || 'center');
    const shadow = element('textShadow'); if (shadow) shadow.checked = textClip?.style?.shadow ?? true;
    const effects = videoClip?.effects?.[0] || {};
    setValue('brightness', effects.brightness ?? 100);
    setValue('contrast', effects.contrast ?? 100);
    setValue('saturation', effects.saturation ?? 100);
    documentRef.querySelectorAll('[data-filter]').forEach(button => button.classList.toggle('selected', button.dataset.filter === (effects.filter || 'none')));
    const durationFrames = videoClip?.durationFrames || 0;
    const fps = project.settings.frameRate.numerator / project.settings.frameRate.denominator;
    loadedDuration = Math.max(0, ...project.sequences.flatMap(sequence => sequence.tracks.flatMap(track => track.clips.map(clip => ((clip.sourceOutFrame ?? clip.durationFrames ?? 0) / fps)))));
    const start = (videoClip?.sourceInFrame || 0) / fps;
    const end = (videoClip?.sourceOutFrame || 0) / fps;
    setValue('trimStart', Math.round(start * 10));
    setValue('trimEnd', Math.round(end * 10));
    currentMedia = project.media?.[0] ? {
      name: project.media[0].name,
      type: project.media[0].mimeType,
      size: project.media[0].size,
      lastModified: project.media[0].lastModified,
    } : null;
    projectRevision = Math.max(projectRevision, 0);
    onStatus(currentMedia ? 'Proyecto abierto · vuelve a vincular el vídeo' : 'Proyecto abierto');
    markDirty();
    return { mediaNeedsRelink: Boolean(project.media?.length), durationFrames };
  };

  const openProjectFile = async file => {
    if (!file) return null;
    const contents = await file.text();
    const project = parseProject(contents);
    const result = applyProject(project);
    onStatus('Proyecto abierto correctamente');
    return result;
  };

  return Object.freeze({
    get projectId() { return projectId; },
    markDirty,
    saveProjectAs,
    openProjectFile,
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
