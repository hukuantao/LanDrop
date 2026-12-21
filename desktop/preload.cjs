const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('landropDesktop', {
  isDesktop: true,
  quit: () => ipcRenderer.send('landrop:quit'),
  showWindow: () => ipcRenderer.send('landrop:show'),
  getVersion: () => ipcRenderer.invoke('landrop:get-version'),
  getUpdateState: () => ipcRenderer.invoke('landrop:get-update-state'),
  checkForUpdates: () => ipcRenderer.invoke('landrop:check-update'),
  installUpdate: () => ipcRenderer.invoke('landrop:install-update'),
  onUpdateState: (cb) => {
    const listener = (_event, state) => cb(state);
    ipcRenderer.on('landrop:update-state', listener);
    return () => ipcRenderer.removeListener('landrop:update-state', listener);
  },
});
