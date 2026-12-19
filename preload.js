const { contextBridge, ipcRenderer } = require('electron')
contextBridge.exposeInMainWorld('meeting', {
  act: (name, data) => ipcRenderer.invoke('action', name, data),
  onState: (callback) => ipcRenderer.on('state', (_, data) => callback(data)),
  onLevel: (callback) => ipcRenderer.on('level', (_, data) => callback(data)),
})
