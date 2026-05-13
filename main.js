const { app, BrowserWindow, ipcMain } = require('electron');
const os = require('os');
const path = require('path');
const fs = require('fs');
const { execSync } = require('child_process');

// Fix PATH for GUI apps on macOS because they inherit a minimal PATH.
// Get the full PATH from the user's shell
try {
  const shellPath = execSync('/bin/zsh -ilc "echo $PATH"', { encoding: 'utf8', timeout: 5000 }).trim();
  if (shellPath) process.env.PATH = shellPath;
} catch {
  // Fallback: manually add common paths
  const homeDir = os.homedir();
  const extraPaths = [
    path.join(homeDir, '.local', 'bin'),
    path.join(homeDir, 'bin'),
    '/opt/homebrew/bin',
    '/opt/homebrew/sbin',
    '/usr/local/bin',
  ];
  process.env.PATH = extraPaths.join(':') + ':' + (process.env.PATH || '');
}

const sessions = require('./lib/sessions');
const whisper = require('./lib/whisper');
const claude = require('./lib/claude');

let mainWindow;
let currentSessionId = null;
let currentSegmentFile = null;

// Settings file for capture device, language, etc.
const SETTINGS_FILE = path.join(__dirname, 'settings.json');

function getSettings() {
  try {
    return JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
  } catch {
    return { captureId: '0', language: 'es' };
  }
}

function saveSettings(settings) {
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2));
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 800,
    minHeight: 600,
    title: 'MeetCortex',
    titleBarStyle: 'hiddenInset',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());

// --- IPC Handlers ---

// Sessions
ipcMain.handle('sessions:list', () => sessions.listSessions());
ipcMain.handle('sessions:create', () => {
  const id = sessions.createSession();
  currentSessionId = id;
  return id;
});
ipcMain.handle('sessions:load', (_, id) => {
  currentSessionId = id;
  sessions.setCurrentSession(id);
  return sessions.loadSession(id);
});
ipcMain.handle('sessions:delete', (_, id) => {
  sessions.deleteSession(id);
  if (currentSessionId === id) currentSessionId = null;
});

// System prompt
ipcMain.handle('prompt:get', (_, sessionId) => sessions.getSystemPrompt(sessionId));
ipcMain.handle('prompt:save', (_, sessionId, text) => sessions.saveSystemPrompt(sessionId, text));

// Settings
ipcMain.handle('settings:get', () => getSettings());
ipcMain.handle('settings:save', (_, settings) => saveSettings(settings));

// Whisper recording
ipcMain.handle('whisper:start', async () => {
  if (!currentSessionId) throw new Error('No active session');

  const sessionDir = sessions.getSessionDir(currentSessionId);
  const segNum = sessions.incrementSegmentCounter(sessionDir);
  currentSegmentFile = path.join(sessionDir, `segment_${segNum}.txt`);

  const settings = getSettings();

  await whisper.start(currentSegmentFile, {
    captureId: settings.captureId,
    language: settings.language,
  });

  // Start file watcher to send live updates
  whisper.watchFile(currentSegmentFile, (content) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('whisper:transcript-update', content);
    }
  });

  return { segmentNumber: segNum };
});

ipcMain.handle('whisper:stop', async () => {
  await whisper.stop();

  if (!currentSegmentFile) return { text: '', wordCount: 0 };

  const cleaned = whisper.cleanTranscript(currentSegmentFile);
  const wordCount = cleaned ? cleaned.split(/\s+/).length : 0;

  // Append to full_log.md
  if (cleaned) {
    const sessionDir = sessions.getSessionDir(currentSessionId);
    const segNum = sessions.readSegmentCounter(sessionDir);
    const now = new Date();
    const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;
    const logEntry = `## Segment #${segNum} - ${time}\n\n${cleaned}\n\n`;
    fs.appendFileSync(path.join(sessionDir, 'full_log.md'), logEntry);
  }

  const result = { text: cleaned, wordCount };

  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('whisper:stopped', result);
  }

  currentSegmentFile = null;
  return result;
});

// Claude
ipcMain.handle('claude:ask', async () => {
  if (!currentSessionId) throw new Error('No active session');

  const sessionDir = sessions.getSessionDir(currentSessionId);
  const segNum = sessions.readSegmentCounter(sessionDir);

  const segFile = path.join(sessionDir, `segment_${segNum}.txt`);
  const segText = fs.existsSync(segFile) ? fs.readFileSync(segFile, 'utf8').trim() : '';
  const fullLog = fs.readFileSync(path.join(sessionDir, 'full_log.md'), 'utf8');

  const systemPrompt = sessions.getSystemPrompt(currentSessionId);

  const sessionIdFile = path.join(sessionDir, 'claude_session_id');
  let claudeSessionId = null;
  if (fs.existsSync(sessionIdFile)) {
    claudeSessionId = fs.readFileSync(sessionIdFile, 'utf8').trim();
  }

  return new Promise((resolve, reject) => {
    claude.askStreaming({
      sessionDir,
      segmentNumber: segNum,
      segmentText: segText,
      fullLog,
      systemPrompt,
      claudeSessionId,
      onChunk: (text) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('claude:chunk', text);
        }
      },
      onDone: (data) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('claude:done', data);
        }
        resolve(data);
      },
      onError: (err) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('claude:error', err.message);
        }
        reject(err);
      },
    });
  });
});
