const { app, BrowserWindow, Menu, ipcMain, dialog } = require('electron');
const path = require('node:path');
const { createDesktopAutosaveStorage } = require('./autosave-storage.cjs');
const { transcribe } = require('./transcribe.cjs');

function assertTrustedSender(event) {
  if (event.senderFrame !== event.sender.mainFrame || !event.senderFrame.url.startsWith('file://')) {
    throw new Error('Untrusted renderer frame.');
  }
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1280, height: 800, minWidth: 900, minHeight: 600,
    backgroundColor: '#0e1117', title: 'Vanguard-Cut',
    icon: path.join(__dirname, '..', 'resources', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  Menu.setApplicationMenu(null);

  const storage = createDesktopAutosaveStorage({ userDataPath: app.getPath('userData') });
  let closeApproved = false;
  let closeRequested = false;

  ipcMain.handle('vanguard:transcribe', (_event, request) => transcribe(request, { userDataPath: app.getPath('userData') }));

  ipcMain.handle('vanguard:choose-project-path', async event => {
    assertTrustedSender(event);
    const result = await dialog.showSaveDialog(win, {
      title: 'Guardar proyecto Vanguard-Cut',
      defaultPath: 'Proyecto.vcut',
      filters: [{ name: 'Vanguard-Cut Project', extensions: ['vcut'] }]
    });
    return result.canceled ? null : result.filePath;
  });

  ipcMain.handle('vanguard:write-recovery', async (event, record) => {
    assertTrustedSender(event);
    return storage.writeRecoveryAtomic(record);
  });
  ipcMain.handle('vanguard:write-project', async (event, record) => {
    assertTrustedSender(event);
    return storage.writeProjectAtomic(record);
  });
  ipcMain.handle('vanguard:list-recovery', async (event, projectId) => {
    assertTrustedSender(event);
    return storage.listRecoverySnapshots(projectId);
  });

  ipcMain.on('vanguard:flush-complete', event => {
    try { assertTrustedSender(event); } catch { return; }
    if (event.sender.id !== win.webContents.id || !closeRequested) return;
    closeApproved = true;
    win.destroy();
  });

  win.on('close', event => {
    if (closeApproved) return;
    event.preventDefault();
    if (closeRequested) return;
    closeRequested = true;
    win.webContents.send('vanguard:flush-before-close');
    setTimeout(() => {
      if (win.isDestroyed()) return;
      // A failed or unresponsive renderer must not trap the user indefinitely.
      closeApproved = true;
      win.destroy();
    }, 5000).unref();
  });

  win.on('closed', () => {
    ipcMain.removeHandler('vanguard:choose-project-path');
    ipcMain.removeHandler('vanguard:write-recovery');
    ipcMain.removeHandler('vanguard:write-project');
    ipcMain.removeHandler('vanguard:list-recovery');
    ipcMain.removeAllListeners('vanguard:flush-complete');
  });

  win.loadFile(path.join(__dirname, '..', 'www', 'index.html'));
  return win;
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
