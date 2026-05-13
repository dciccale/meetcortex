const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const MODEL_PATH = path.join(PROJECT_ROOT, 'whisper-models', 'ggml-base.bin');

let whisperProcess = null;
let fileWatcher = null;
let lastContent = '';

function start(segmentFile, { captureId = '0', language = 'es' } = {}) {
  return new Promise((resolve, reject) => {
    if (whisperProcess) {
      reject(new Error('Already recording'));
      return;
    }

    // Create empty file so watcher has something
    fs.writeFileSync(segmentFile, '');
    lastContent = '';

    const args = [
      '--model', MODEL_PATH,
      '--capture', String(captureId),
      '--language', language,
      '--keep-context',
      '--file', segmentFile,
      '--step', '3000',
      '--length', '10000',
    ];

    whisperProcess = spawn('whisper-stream', args, {
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let started = false;

    whisperProcess.on('error', (err) => {
      whisperProcess = null;
      if (!started) reject(err);
    });

    whisperProcess.on('close', (code) => {
      whisperProcess = null;
    });

    // Consider it started once the process is spawned
    setTimeout(() => {
      if (whisperProcess) {
        started = true;
        resolve();
      }
    }, 500);
  });
}

function watchFile(segmentFile, onUpdate) {
  lastContent = '';
  fileWatcher = setInterval(() => {
    try {
      const content = fs.readFileSync(segmentFile, 'utf8');
      if (content !== lastContent) {
        lastContent = content;
        onUpdate(content);
      }
    } catch {}
  }, 500);
}

function stopWatching() {
  if (fileWatcher) {
    clearInterval(fileWatcher);
    fileWatcher = null;
  }
}

function stop() {
  return new Promise((resolve) => {
    stopWatching();

    if (!whisperProcess) {
      resolve();
      return;
    }

    const proc = whisperProcess;

    const killTimer = setTimeout(() => {
      try { proc.kill('SIGKILL'); } catch {}
    }, 3000);

    proc.on('close', () => {
      clearTimeout(killTimer);
      whisperProcess = null;
      resolve();
    });

    try {
      proc.kill('SIGINT');
    } catch {
      clearTimeout(killTimer);
      whisperProcess = null;
      resolve();
    }
  });
}

function cleanTranscript(segmentFile) {
  try {
    let content = fs.readFileSync(segmentFile, 'utf8');
    // Remove empty lines and timestamp lines (starting with [)
    content = content
      .split('\n')
      .filter(line => line.trim() !== '' && !line.trim().startsWith('['))
      .join('\n')
      .replace(/ {2,}/g, ' ')
      .trim();
    fs.writeFileSync(segmentFile, content);
    return content;
  } catch {
    return '';
  }
}

function isRecording() {
  return whisperProcess !== null;
}

module.exports = { start, watchFile, stopWatching, stop, cleanTranscript, isRecording };
