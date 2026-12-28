/** Adapter for the isolated Electron preload bridge. */
export function createDesktopAutosaveStorage({ bridge = globalThis.vanguardDesktop?.autosave } = {}) {
  if (!bridge || typeof bridge.writeRecoveryAtomic !== 'function' ||
      typeof bridge.writeProjectAtomic !== 'function' ||
      typeof bridge.listRecoverySnapshots !== 'function') {
    throw new TypeError('Vanguard-Cut desktop preload bridge is unavailable.');
  }
  return Object.freeze({
    writeRecoveryAtomic: record => bridge.writeRecoveryAtomic(record),
    writeProjectAtomic: record => bridge.writeProjectAtomic(record),
    listRecoverySnapshots: projectId => bridge.listRecoverySnapshots(projectId),
    chooseProjectPath: options => bridge.chooseProjectPath(options),
  });
}

/** Select the platform storage adapter without granting renderer filesystem access. */
export function createPlatformAutosaveStorage({
  desktopBridge = globalThis.vanguardDesktop?.autosave,
  capacitorFilesystem = globalThis.Capacitor?.Plugins?.Filesystem,
} = {}) {
  if (desktopBridge) {
    return import('./desktop-autosave-storage.mjs').then(({ createDesktopAutosaveStorage }) =>
      createDesktopAutosaveStorage({ bridge: desktopBridge }));
  }
  if (capacitorFilesystem) {
    return import('./capacitor-autosave-storage.mjs').then(({ createCapacitorAutosaveStorage }) =>
      createCapacitorAutosaveStorage({ filesystem: capacitorFilesystem }));
  }
  throw new Error('No supported native autosave storage adapter is available.');
}