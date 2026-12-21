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
  getContextMenuState: () => ipcRenderer.invoke('landrop:get-context-menu'),
  setContextMenu: (enabled) => ipcRenderer.invoke('landrop:set-context-menu', !!enabled),
  onSendResult: (cb) => {
    const listener = (_event, result) => cb(result);
    ipcRenderer.on('landrop:send-result', listener);
    return () => ipcRenderer.removeListener('landrop:send-result', listener);
  },
});
