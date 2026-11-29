/* eslint-disable @typescript-eslint/no-require-imports */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  backup: () => ipcRenderer.invoke('desktop:backup'),
  restore: () => ipcRenderer.invoke('desktop:restore'),
  backupNow: () => ipcRenderer.invoke('desktop:backup-now'),
  setKiosk: (enabled) => ipcRenderer.invoke('desktop:set-kiosk', enabled),
  setAutostart: (enabled) =>
    ipcRenderer.invoke('desktop:set-autostart', enabled),
  importLicense: () => ipcRenderer.invoke('desktop:import-license'),
  installUpdate: () => ipcRenderer.invoke('desktop:install-update'),
  status: () => ipcRenderer.invoke('desktop:status'),
});
