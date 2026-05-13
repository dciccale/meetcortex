const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('meetCortexAPI', {
  // Sessions
  listSessions: () => ipcRenderer.invoke('sessions:list'),
  createSession: () => ipcRenderer.invoke('sessions:create'),
  loadSession: (id) => ipcRenderer.invoke('sessions:load', id),
  deleteSession: (id) => ipcRenderer.invoke('sessions:delete', id),

  // System prompt
  getSystemPrompt: (sessionId) => ipcRenderer.invoke('prompt:get', sessionId),
  saveSystemPrompt: (sessionId, text) => ipcRenderer.invoke('prompt:save', sessionId, text),

  // Recording
  startRecording: () => ipcRenderer.invoke('whisper:start'),
  stopRecording: () => ipcRenderer.invoke('whisper:stop'),

  // Claude
  askClaude: () => ipcRenderer.invoke('claude:ask'),

  // Events from main process
  onTranscriptUpdate: (callback) => {
    ipcRenderer.on('whisper:transcript-update', (_, text) => callback(text));
  },
  onWhisperStopped: (callback) => {
    ipcRenderer.on('whisper:stopped', (_, data) => callback(data));
  },
  onClaudeChunk: (callback) => {
    ipcRenderer.on('claude:chunk', (_, text) => callback(text));
  },
  onClaudeDone: (callback) => {
    ipcRenderer.on('claude:done', (_, data) => callback(data));
  },
  onClaudeError: (callback) => {
    ipcRenderer.on('claude:error', (_, msg) => callback(msg));
  },

  // Settings
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (settings) => ipcRenderer.invoke('settings:save', settings),
});
