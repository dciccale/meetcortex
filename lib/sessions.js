const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('crypto');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const SESSIONS_DIR = path.join(PROJECT_ROOT, 'meeting-sessions');
const GLOBAL_SYSTEM_PROMPT = path.join(PROJECT_ROOT, 'system_prompt.txt');

function ensureSessionsDir() {
  if (!fs.existsSync(SESSIONS_DIR)) {
    fs.mkdirSync(SESSIONS_DIR, { recursive: true });
  }
}

function getCurrentSessionId() {
  const link = path.join(SESSIONS_DIR, '.current');
  try {
    const target = fs.readlinkSync(link);
    return path.basename(target);
  } catch {
    return null;
  }
}

function setCurrentSession(sessionId) {
  const link = path.join(SESSIONS_DIR, '.current');
  const target = path.join(SESSIONS_DIR, sessionId);
  try { fs.unlinkSync(link); } catch {}
  fs.symlinkSync(target, link);
}

function listSessions() {
  ensureSessionsDir();
  const entries = fs.readdirSync(SESSIONS_DIR).filter(e => e.startsWith('session_'));
  entries.sort().reverse();
  const currentId = getCurrentSessionId();

  return entries.map(id => {
    const dir = path.join(SESSIONS_DIR, id);
    const segCount = readSegmentCounter(dir);
    // Parse date from session_YYYYMMDD_HHMMSS
    const match = id.match(/session_(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})/);
    let label = id;
    if (match) {
      const [, y, mo, d, h, mi] = match;
      label = `${y}-${mo}-${d} ${h}:${mi}`;
    }
    return {
      id,
      path: dir,
      label,
      segmentCount: segCount,
      isCurrent: id === currentId,
    };
  });
}

function createSession() {
  ensureSessionsDir();
  const now = new Date();
  const pad = (n, len = 2) => String(n).padStart(len, '0');
  const timestamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const sessionId = `session_${timestamp}`;
  const dir = path.join(SESSIONS_DIR, sessionId);
  fs.mkdirSync(dir, { recursive: true });

  fs.writeFileSync(path.join(dir, 'segment_counter'), '0');

  const header = `# Meeting Session - ${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}\n\n---\n\n`;
  fs.writeFileSync(path.join(dir, 'full_log.md'), header);

  setCurrentSession(sessionId);
  return sessionId;
}

function readSegmentCounter(dir) {
  try {
    return parseInt(fs.readFileSync(path.join(dir, 'segment_counter'), 'utf8').trim(), 10) || 0;
  } catch {
    return 0;
  }
}

function incrementSegmentCounter(dir) {
  const count = readSegmentCounter(dir) + 1;
  fs.writeFileSync(path.join(dir, 'segment_counter'), String(count));
  return count;
}

function loadSession(sessionId) {
  const dir = path.join(SESSIONS_DIR, sessionId);
  if (!fs.existsSync(dir)) return null;

  const segCount = readSegmentCounter(dir);
  const messages = [];

  for (let i = 1; i <= segCount; i++) {
    const segFile = path.join(dir, `segment_${i}.txt`);
    const claudeFile = path.join(dir, `claude_response_${i}.txt`);

    if (fs.existsSync(segFile)) {
      const text = fs.readFileSync(segFile, 'utf8').trim();
      // Try to get time from full_log.md or use file mtime
      let time = '';
      try {
        const stat = fs.statSync(segFile);
        const d = stat.mtime;
        time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
      } catch {}
      if (text) {
        messages.push({ type: 'segment', number: i, text, time });
      }
    }

    if (fs.existsSync(claudeFile)) {
      const text = fs.readFileSync(claudeFile, 'utf8').trim();
      if (text) {
        messages.push({ type: 'claude', number: i, text });
      }
    }
  }

  const claudeSessionIdFile = path.join(dir, 'claude_session_id');
  let claudeSessionId = null;
  if (fs.existsSync(claudeSessionIdFile)) {
    claudeSessionId = fs.readFileSync(claudeSessionIdFile, 'utf8').trim();
  }

  return {
    id: sessionId,
    path: dir,
    segmentCount: segCount,
    claudeSessionId,
    isCurrent: getCurrentSessionId() === sessionId,
    messages,
  };
}

function deleteSession(sessionId) {
  const dir = path.join(SESSIONS_DIR, sessionId);
  if (fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true });
  }
  if (getCurrentSessionId() === sessionId) {
    try { fs.unlinkSync(path.join(SESSIONS_DIR, '.current')); } catch {}
  }
}

function getSystemPrompt(sessionId) {
  // Per-session override first, then global
  if (sessionId) {
    const perSession = path.join(SESSIONS_DIR, sessionId, 'system_prompt.txt');
    if (fs.existsSync(perSession)) {
      return fs.readFileSync(perSession, 'utf8');
    }
  }
  if (fs.existsSync(GLOBAL_SYSTEM_PROMPT)) {
    return fs.readFileSync(GLOBAL_SYSTEM_PROMPT, 'utf8');
  }
  return '';
}

function saveSystemPrompt(sessionId, text) {
  if (sessionId) {
    const perSession = path.join(SESSIONS_DIR, sessionId, 'system_prompt.txt');
    fs.writeFileSync(perSession, text);
  } else {
    fs.writeFileSync(GLOBAL_SYSTEM_PROMPT, text);
  }
}

function getSessionDir(sessionId) {
  return path.join(SESSIONS_DIR, sessionId);
}

module.exports = {
  listSessions,
  createSession,
  loadSession,
  deleteSession,
  getSystemPrompt,
  saveSystemPrompt,
  getSessionDir,
  readSegmentCounter,
  incrementSegmentCounter,
  setCurrentSession,
  SESSIONS_DIR,
  PROJECT_ROOT,
};
