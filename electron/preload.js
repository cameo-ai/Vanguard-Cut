const { contextBridge, ipcRenderer } = require('electron');

const autosave = Object.freeze({
  chooseProjectPath: options => ipcRenderer.invoke('vanguard:choose-project-path', options),
  writeRecoveryAtomic: record => ipcRenderer.invoke('vanguard:write-recovery', record),
  writeProjectAtomic: record => ipcRenderer.invoke('vanguard:write-project', record),
  listRecoverySnapshots: projectId => ipcRenderer.invoke('vanguard:list-recovery', projectId),
  onFlushBeforeClose: callback => {
    if (typeof callback !== 'function') throw new TypeError('callback must be a function');
    const listener = () => callback();
    ipcRenderer.on('vanguard:flush-before-close', listener);
    return () => ipcRenderer.removeListener('vanguard:flush-before-close', listener);
  },
  confirmFlushComplete: () => ipcRenderer.send('vanguard:flush-complete')
});

contextBridge.exposeInMainWorld('vanguardDesktop', Object.freeze({
  autosave,
  transcribe: request => ipcRenderer.invoke('vanguard:transcribe', request)
}));
