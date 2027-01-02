import { createAutosaveCoordinator } from '../core/autosave-coordinator.mjs';
import { buildEditorProjectSnapshot } from '../core/editor-project-snapshot.mjs';
import { calculateMediaSha256, isValidSha256 } from '../core/media-integrity.mjs';
import { parseProject, serializeProject } from '../core/project-model.mjs';
import { createPlatformAutosaveStorage } from './desktop-autosave-storage.mjs';
import { bindAutosaveLifecycle } from './autosave-lifecycle.mjs';
import { createBrowserMediaRegistry } from './browser-media-registry.mjs';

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

/**
 * Apply a recovery candidate before marking it as dismissed.
 * If parsing or applying fails, the candidate remains available on next launch.
 */
export async function restoreRecoverySnapshot({ snapshot, parse, apply, dismiss, flush = async () => {} }) {
  if (!snapshot) return null;
  const project = parse(snapshot.contents);
  // Preserve edits from the active project before replacing it with recovery data.
  // If flushing fails, do not apply or dismiss the recovery candidate.
  await flush({ reason: 'before-recovery-restore' });
  const result = apply(project);
  dismiss(snapshot);
  return result;
}

/** Keep the active session only after its pending edits are durably flushed. */
export async function keepCurrentSession({ snapshot, flush = async () => {}, dismiss }) {
  if (!snapshot) return false;
  await flush({ reason: 'before-dismiss-recovery' });
  dismiss(snapshot);
  return true;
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
  let pendingRecoverySnapshot = null;
  let disposed = false;
  let currentMedia = null;
  const mediaRegistry = createBrowserMediaRegistry();
  let loadedDuration = 0;
  let projectOverride = null;
  let coordinator;
  let storageAdapter;
  let unbindLifecycle = () => {};
  const listeners = [];

  const readSnapshot = () => projectOverride ? parseProject(serializeProject(projectOverride)) : buildEditorProjectSnapshot({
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
      getProjectPath: () => currentProjectPath,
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
  const markLegacyDirty = event => {
    if (projectOverride && !globalThis.vanguardRestoringMedia) {
      const project = projectOverride;
      const name = element('projectName')?.value;
      if (typeof name === 'string') project.name = name;
      const aspect = element('aspect')?.value || '9:16';
      project.settings.aspect = aspect;
      Object.assign(project.settings, aspect === '16:9' ? { width: 1920, height: 1080 } : aspect === '1:1' ? { width: 1080, height: 1080 } : { width: 1080, height: 1920 });
      const fps = project.settings.frameRate.numerator / project.settings.frameRate.denominator;
      const availableSeconds = Math.max(Number(element('video')?.duration) || 0, loadedDuration);
      const availableFrames = Math.max(0, Math.ceil(availableSeconds * fps));
      const startFrame = Math.min(availableFrames, Math.max(0, Math.floor((Number(element('trimStart')?.value) || 0) / 10 * fps)));
      const endFrame = Math.min(availableFrames, Math.max(startFrame, Math.ceil((Number(element('trimEnd')?.value) || 0) / 10 * fps)));
      const tracks = project.sequences.flatMap(sequence => sequence.tracks);
      // The cuts belong to the timeline: only the trim handles may change them from here.
      const trimming = event?.target?.id === 'trimStart' || event?.target?.id === 'trimEnd';
      const videoClip = tracks.find(track => track.type === 'video')?.clips?.[0];
      const audioClip = tracks.find(track => track.type === 'audio')?.clips?.[0];
      if (videoClip) {
        if (trimming && endFrame > startFrame) {
          videoClip.sourceInFrame = startFrame;
          videoClip.sourceOutFrame = endFrame;
          videoClip.durationFrames = endFrame - startFrame;
        }
        const effects = videoClip.effects?.[0];
        if (effects) {
          effects.filter = documentRef.querySelector('[data-filter].selected')?.dataset.filter || 'none';
          effects.brightness = Number(element('brightness')?.value) || 100;
          effects.contrast = Number(element('contrast')?.value) || 100;
          effects.saturation = Number(element('saturation')?.value) || 100;
        }
      }
      if (trimming && audioClip?.source === 'embedded-video-audio' && endFrame > startFrame) {
        audioClip.sourceInFrame = startFrame;
        audioClip.sourceOutFrame = endFrame;
        audioClip.durationFrames = endFrame - startFrame;
      }
      const textTrack = tracks.find(track => track.type === 'text');
      const text = element('overlayText')?.value || '';
      if (textTrack && videoClip) {
        let textClip = textTrack.clips[0];
        if (!textClip && text.trim()) {
          textClip = { id: 'clip-text-' + project.id, timelineStartFrame: 0, durationFrames: Math.max(1, videoClip.durationFrames), content: text, style: {} };
          textTrack.clips.push(textClip);
        }
        if (textClip) {
          textClip.content = text;
          textClip.durationFrames = Math.max(1, videoClip.durationFrames);
          textClip.style = {
            ...(textClip.style || {}),
            fontSize: Number(element('fontSize')?.value) || 34,
            color: element('textColor')?.value || '#ffffff',
            position: element('textPosition')?.value || 'center',
            shadow: element('textShadow')?.checked ?? true,
          };
          if (!text.trim()) textTrack.clips = textTrack.clips.filter(clip => clip !== textClip);
        }
      }
      project.updatedAt = new Date().toISOString();
    }
    markDirty();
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
  ].forEach(([id, eventName]) => listen(element(id), eventName, markLegacyDirty));

  documentRef.querySelectorAll('[data-filter]').forEach(button => listen(button, 'click', () => {
    // The editor's own click handler updates the selected filter class first.
    queueMicrotask(markLegacyDirty);
  }));

  listen(element('saveProjectBtn'), 'click', () => {
    saveProjectAs().catch(error => onError(error, 'save-project'));
  });
  listen(element('openProjectBtn'), 'click', () => element('openProjectInput')?.click());
  const recentProjectsButton = element('recentProjectsBtn');
  if (recentProjectsButton && globalThis.Capacitor?.isNativePlatform?.() && typeof storageAdapter?.listProjects === 'function') {
    recentProjectsButton.hidden = false;
    listen(recentProjectsButton, 'click', () => showRecentProjects().catch(error => onError(error, 'list-projects')));
  }
  listen(element('closeRecentProjects'), 'click', () => element('recentProjectsModal')?.classList.add('hidden'));
  listen(element('saveRecoveryCopy'), 'click', () => {
    saveRecoveryCopy().catch(error => onError(error, 'save-recovery-copy'));
  });
  listen(element('keepCurrentSession'), 'click', async () => {
    try {
      await keepCurrentSession({
        snapshot: pendingRecoverySnapshot,
        flush: options => coordinator.flush(options),
        dismiss: dismissRecoverySnapshot,
      });
      pendingRecoverySnapshot = null;
      element('recoveryModal')?.classList.add('hidden');
      onStatus('Sesión actual conservada');
    } catch (error) { onError(error, 'keep-current-session'); }
  });
  listen(element('restoreRecovery'), 'click', async () => {
    if (!pendingRecoverySnapshot) return;
    try {
      await restoreRecoverySnapshot({
        snapshot: pendingRecoverySnapshot,
        parse: contents => parseProject(contents),
        apply: applyProject,
        dismiss: dismissRecoverySnapshot,
        flush: options => coordinator.flush(options),
      });
      pendingRecoverySnapshot = null;
      element('recoveryModal')?.classList.add('hidden');
      onStatus('Copia de recuperación restaurada');
    } catch (error) { onError(error, 'restore-recovery'); }
  });
  listen(element('openProjectInput'), 'change', event => {
    const file = event.target?.files?.[0];
    if (!file) return;
    openProjectFile(file).catch(error => onError(error, 'open-project')).finally(() => {
      event.target.value = '';
    });
  });

  listen(element('relinkMediaBtn'), 'click', () => {
    onStatus('Selecciona el archivo original para volver a vincularlo');
    element('videoInput')?.click();
  });
  listen(element('videoInput'), 'change', async event => {
    const file = event.target?.files?.[0];
    if (!file) return;
    const previous = currentMedia;
    try {
      const sha256 = await calculateMediaSha256(file);
      const expected = isValidSha256(previous?.expectedSha256) ? previous.expectedSha256.toLowerCase() : null;
      const matches = !expected || expected === sha256;
      if (expected && !matches && previous.needsRelink) {
        const confirmReplacement = windowRef?.confirm;
        const accepted = typeof confirmReplacement === 'function'
          ? confirmReplacement.call(windowRef, 'El archivo seleccionado no coincide con la huella SHA-256 del medio original. ¿Quieres usarlo como reemplazo?')
          : false;
        if (!accepted) {
          onStatus('El archivo no coincide · no se vinculó');
          event.target.value = '';
          return;
        }
      }
      loadedDuration = 0;
      currentMedia = {
        name: file.name, type: file.type, size: file.size, lastModified: file.lastModified,
        sha256, expectedSha256: sha256, needsRelink: false,
      };
      const relinkButton = element('relinkMediaBtn');
      if (relinkButton) relinkButton.hidden = true;
      onStatus(expected && matches ? 'Identidad del vídeo verificada · guardando' : expected ? 'Vídeo reemplazado · nueva identidad guardada' : 'Vídeo importado · huella SHA-256 guardada');
      let registeredMediaId = 'media-' + projectId;
      if (projectOverride) {
        let mediaRecord = projectOverride.media.find(item => String(item.mimeType || '').startsWith('video/'));
        if (!mediaRecord) {
          mediaRecord = {
            id: 'media-' + projectOverride.id,
            name: currentMedia.name,
            mimeType: currentMedia.type || 'video/*',
            size: currentMedia.size,
            lastModified: currentMedia.lastModified,
            source: { kind: 'external-file', path: null, sha256, needsRelink: false },
          };
          projectOverride.media.push(mediaRecord);
        } else {
          mediaRecord.name = currentMedia.name;
          mediaRecord.mimeType = currentMedia.type || 'video/*';
          mediaRecord.size = currentMedia.size;
          mediaRecord.lastModified = currentMedia.lastModified;
          mediaRecord.source = { ...mediaRecord.source, sha256, needsRelink: false };
        }
        registeredMediaId = mediaRecord.id;
        const fps = projectOverride.settings.frameRate.numerator / projectOverride.settings.frameRate.denominator;
        const durationFrames = Math.max(0, Math.ceil((Number(element('video')?.duration) || loadedDuration) * fps));
        const tracks = projectOverride.sequences[0]?.tracks || [];
        const videoTrack = tracks.find(track => track.type === 'video');
        const audioTrack = tracks.find(track => track.type === 'audio');
        if (videoTrack && durationFrames > 0 && !videoTrack.clips.length) {
          videoTrack.clips.push({
            id: 'clip-video-' + projectOverride.id, mediaId: mediaRecord.id,
            timelineStartFrame: 0, sourceInFrame: 0, sourceOutFrame: durationFrames,
            durationFrames, effects: [{ type: 'color-adjustment', filter: 'none', brightness: 100, contrast: 100, saturation: 100 }],
          });
        }
        if (audioTrack && durationFrames > 0 && !audioTrack.clips.length && !element('video')?.muted) {
          audioTrack.clips.push({
            id: 'clip-audio-' + projectOverride.id, mediaId: mediaRecord.id,
            timelineStartFrame: 0, sourceInFrame: 0, sourceOutFrame: durationFrames,
            durationFrames, source: 'embedded-video-audio',
          });
        }
      }
      mediaRegistry.register(registeredMediaId, file, {
        name: file.name, type: file.type || 'video/*', size: file.size,
        lastModified: file.lastModified, sha256,
      });
      markDirty();
      documentRef.dispatchEvent(new CustomEvent('vanguard:media-ready', { detail: { mediaId: registeredMediaId } }));
    } catch (error) {
      currentMedia = previous;
      onError(error, 'hash-media-file');
    } finally {
      event.target.value = '';
    }
  });
  listen(element('video'), 'loadedmetadata', markLegacyDirty);
  listen(element('muteBtn'), 'click', () => queueMicrotask(markLegacyDirty));
  listen(element('resetAdjust'), 'click', () => queueMicrotask(markLegacyDirty));
  listen(element('undoBtn'), 'click', () => queueMicrotask(markLegacyDirty));

  unbindLifecycle = bindAutosaveLifecycle({
    coordinator,
    documentRef,
    windowRef,
    onError,
  });

  const saveProjectAs = async () => {
    const project = readSnapshot();
    project.updatedAt = new Date().toISOString();
    if (globalThis.vanguardPackage) {
      const result = await globalThis.vanguardPackage.save(project);
      onStatus('Proyecto guardado');
      return result;
    }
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
      currentProjectPath = currentProjectPath || 'projects/' + safeName + '-' + projectId + '.vcut';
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
    mediaRegistry.clear({ force: true });
    projectOverride = parseProject(serializeProject(project));
    currentProjectPath = null;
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
    loadedDuration = Math.max(0, ...project.sequences.flatMap(sequence => sequence.tracks
      .filter(track => track.type === 'video')
      .flatMap(track => track.clips.map(clip => ((clip.sourceOutFrame ?? clip.durationFrames ?? 0) / fps)))));
    const start = (videoClip?.sourceInFrame || 0) / fps;
    const end = (videoClip?.sourceOutFrame || 0) / fps;
    setValue('trimStart', Math.round(start * 10));
    setValue('trimEnd', Math.round(end * 10));
    const videoMedia = project.media?.find(media => String(media.mimeType || '').startsWith('video/')) || null;
    currentMedia = videoMedia ? {
      name: videoMedia.name,
      type: videoMedia.mimeType,
      size: videoMedia.size,
      lastModified: videoMedia.lastModified,
      sha256: videoMedia.source?.sha256 || null,
      expectedSha256: videoMedia.source?.sha256 || null,
      needsRelink: true,
    } : null;
    const relinkButton = element('relinkMediaBtn');
    if (relinkButton) relinkButton.hidden = !currentMedia;
    projectRevision = Math.max(projectRevision, 0);
    const hasUnlinkedAudio = project.media?.some(media =>
      String(media.mimeType || '').startsWith('audio/') && !mediaRegistry.resolve(media.id)
    );
    onStatus(currentMedia && hasUnlinkedAudio
      ? 'Proyecto abierto · vuelve a vincular vídeo y audio'
      : currentMedia
        ? 'Proyecto abierto · vuelve a vincular el vídeo'
        : hasUnlinkedAudio
          ? 'Proyecto abierto · vuelve a importar los archivos de audio'
          : 'Proyecto abierto');
    markDirty();
    documentRef.dispatchEvent(new CustomEvent('vanguard:project-loaded', { detail: { project } }));
    return { mediaNeedsRelink: Boolean(project.media?.length), durationFrames };
  };

  const openProjectFile = async file => {
    if (!file) return null;
    if (await globalThis.vanguardPackage?.open(file, openProjectFile)) {
      onStatus('Proyecto abierto correctamente');
      return { mediaNeedsRelink: false };
    }
    const contents = await file.text();
    const project = parseProject(contents);
    // Save pending edits before replacing the session. A failed save keeps the current project open.
    await coordinator.flush({ reason: 'before-project-switch' });
    const result = applyProject(project);
    onStatus('Proyecto abierto correctamente');
    return result;
  };

  const showRecentProjects = async () => {
    const modal = element('recentProjectsModal');
    const list = element('recentProjectsList');
    if (!modal || !list || typeof storageAdapter.listProjects !== 'function') return;
    list.replaceChildren();
    const loading = documentRef.createElement('p');
    loading.textContent = 'Buscando proyectos…';
    list.append(loading);
    modal.classList.remove('hidden');
    const projects = await storageAdapter.listProjects();
    list.replaceChildren();
    if (!projects.length) {
      const empty = documentRef.createElement('p');
      empty.className = 'hint';
      empty.textContent = 'Todavía no hay proyectos guardados en este dispositivo.';
      list.append(empty);
      return;
    }
    for (const project of projects) {
      const button = documentRef.createElement('button');
      button.type = 'button';
      button.className = 'secondary full';
      button.style.textAlign = 'left';
      button.style.display = 'block';
      button.style.marginTop = '9px';
      const title = documentRef.createElement('strong');
      title.textContent = project.name;
      const detail = documentRef.createElement('small');
      detail.style.display = 'block';
      detail.style.color = 'var(--muted)';
      detail.style.marginTop = '5px';
      detail.textContent = project.updatedAt ? 'Modificado: ' + new Date(project.updatedAt).toLocaleString() : project.path;
      button.append(title, detail);
      button.addEventListener('click', async () => {
        button.disabled = true;
        try {
          const saved = await storageAdapter.readProject(project.path);
          const parsed = parseProject(saved.contents);
          await coordinator.flush({ reason: 'before-project-switch' });
          applyProject(parsed);
          currentProjectPath = saved.path;
          modal.classList.add('hidden');
          onStatus('Proyecto abierto · revisa los medios vinculados');
        } catch (error) {
          button.disabled = false;
          onError(error, 'open-recent-project');
        }
      });
      list.append(button);
    }
  };

  const dismissRecoverySnapshot = snapshot => {
    if (!snapshot) return;
    try {
      globalThis.localStorage?.setItem(
        'vanguard-cut:recovery-dismissed:' + projectId,
        snapshot.savedAt || new Date().toISOString(),
      );
    } catch { /* A disabled local store may cause the same candidate to be shown again. */ }
  };

  const saveRecoveryCopy = async () => {
    if (!pendingRecoverySnapshot) return { canceled: true };
    const project = parseProject(pendingRecoverySnapshot.contents);
    project.id = 'recovery-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
    project.name = (project.name || 'Proyecto') + ' (Recuperación)';
    project.updatedAt = new Date().toISOString();
    const contents = serializeProject(project);
    let path = null;
    const bridge = globalThis.vanguardDesktop?.autosave;
    if (bridge?.chooseProjectPath && bridge?.writeProjectAtomic) {
      path = await bridge.chooseProjectPath({ suggestedName: project.name + '.vcut' });
      if (!path) return { canceled: true };
      await bridge.writeProjectAtomic({ projectId: project.id, revision: 1, path, contents, savedAt: project.updatedAt });
    } else if (globalThis.Capacitor?.isNativePlatform?.() && storageAdapter?.writeProjectAtomic) {
      const safeName = project.name.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'Proyecto';
      path = 'projects/' + safeName + '-' + project.id + '.vcut';
      await storageAdapter.writeProjectAtomic({ projectId: project.id, revision: 1, path, contents, savedAt: project.updatedAt });
    } else {
      const blob = new Blob([contents], { type: 'application/vnd.vanguard-cut+json' });
      const url = URL.createObjectURL(blob);
      const anchor = documentRef.createElement('a');
      anchor.href = url;
      anchor.download = project.name.replace(/[\\/:*?"<>|]+/g, '_') + '.vcut';
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    dismissRecoverySnapshot(pendingRecoverySnapshot);
    pendingRecoverySnapshot = null;
    element('recoveryModal')?.classList.add('hidden');
    onStatus('Copia de recuperación guardada aparte · sesión actual conservada');
    return { canceled: false, path };
  };

  const showRecoveryCandidate = snapshot => {
    const modal = element('recoveryModal');
    const description = element('recoveryDescription');
    if (!modal || !description) return;
    try {
      const candidate = parseProject(snapshot.contents);
      pendingRecoverySnapshot = snapshot;
      const savedAt = snapshot.savedAt ? new Date(snapshot.savedAt).toLocaleString() : 'fecha no disponible';
      description.textContent = 'Proyecto: ' + candidate.name + ' · revisión ' + snapshot.revision + ' · ' + savedAt + '. La copia no se aplicará hasta que elijas restaurarla.';
      modal.classList.remove('hidden');
      onStatus('Copia de recuperación disponible');
    } catch (error) {
      onError(error, 'validate-recovery-preview');
    }
  };

  try {
    const snapshots = await storageAdapter.listRecoverySnapshots(projectId);
    let dismissedAt = null;
    try { dismissedAt = globalThis.localStorage?.getItem('vanguard-cut:recovery-dismissed:' + projectId) || null; } catch {}
    const candidate = snapshots.find(snapshot => {
      if (!dismissedAt || !snapshot.savedAt) return true;
      const savedTime = Date.parse(snapshot.savedAt);
      const dismissedTime = Date.parse(dismissedAt);
      return !Number.isFinite(savedTime) || !Number.isFinite(dismissedTime) || savedTime > dismissedTime;
    });
    if (candidate) showRecoveryCandidate(candidate);
    else onStatus('Guardado inteligente listo');
  } catch (error) {
    onError(error, 'inspect-recovery');
  }

  return Object.freeze({
    get projectId() { return projectId; },
    getProjectSnapshot: () => readSnapshot(),
    mediaRegistry,
    setProjectSnapshot(project) {
      projectOverride = parseProject(serializeProject(project));
      markDirty();
      return readSnapshot();
    },
    markDirty,
    saveProjectAs,
    openProjectFile,
    flush: options => coordinator.flush(options),
    dispose() {
      disposed = true;
      listeners.splice(0).forEach(remove => remove());
      unbindLifecycle();
      coordinator.dispose();
      mediaRegistry.dispose();
    },
  });
}

if (typeof document !== 'undefined') {
  const start = () => {
    connectLegacyEditorAutosave().then(api => {
      if (api) {
        globalThis.vanguardAutosave = api;
        document.dispatchEvent(new CustomEvent('vanguard:autosave-ready'));
      }
    }).catch(error => {
      const status = element('saveStatus');
      if (status) status.textContent = 'Guardado no disponible';
      console.error('[Vanguard-Cut] Autosave initialization failed:', error);
    });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
}
