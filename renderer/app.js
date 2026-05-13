// State
let currentSessionId = null;
let currentSession = null;
let appState = 'idle'; // idle | recording | analyzing

// DOM elements
const sessionList = document.getElementById('session-list');
const chatMessages = document.getElementById('chat-messages');
const liveTranscript = document.getElementById('live-transcript');
const liveText = document.getElementById('live-text');
const btnRecord = document.getElementById('btn-record');
const statusText = document.getElementById('status-text');
const chatArea = document.getElementById('chat-area');

// --- Session Management ---

async function refreshSessionList() {
  const sessions = await window.meetCortexAPI.listSessions();
  sessionList.innerHTML = '';

  if (sessions.length === 0) {
    sessionList.innerHTML = '<div style="padding: 12px; color: var(--text-muted); font-size: 12px;">No sessions yet</div>';
    return;
  }

  sessions.forEach(s => {
    const item = document.createElement('div');
    item.className = 'session-item' + (s.id === currentSessionId ? ' active' : '');
    item.innerHTML = `
      <div>
        <div class="session-label">${s.label}</div>
        <div class="session-meta">${s.segmentCount} segment${s.segmentCount !== 1 ? 's' : ''}</div>
      </div>
      <div class="session-actions">
        <button class="session-cog" title="System Prompt">&#9881;</button>
        <button class="session-delete" title="Delete session">&times;</button>
      </div>
    `;

    item.addEventListener('click', (e) => {
      if (e.target.closest('.session-actions')) return;
      selectSession(s.id);
    });

    item.querySelector('.session-cog').addEventListener('click', (e) => {
      e.stopPropagation();
      openSystemPrompt(s.id);
    });

    item.querySelector('.session-delete').addEventListener('click', (e) => {
      e.stopPropagation();
      confirmDeleteSession(s.id);
    });

    sessionList.appendChild(item);
  });
}

async function selectSession(id) {
  if (appState !== 'idle') return;

  currentSessionId = id;
  currentSession = await window.meetCortexAPI.loadSession(id);
  renderChat();
  refreshSessionList();
  setState('idle');
}

function renderChat() {
  chatMessages.innerHTML = '';

  if (!currentSession || currentSession.messages.length === 0) {
    chatMessages.innerHTML = `
      <div class="empty-state">
        <h3>Ready to record</h3>
        <p>Press the record button or hit Space to start</p>
      </div>
    `;
    return;
  }

  currentSession.messages.forEach(msg => {
    appendMessage(msg);
  });

  scrollToBottom();
}

function appendMessage(msg) {
  const div = document.createElement('div');
  div.className = `message ${msg.type === 'segment' ? 'segment' : 'claude'}`;

  const header = msg.type === 'segment'
    ? `Segment #${msg.number}${msg.time ? ' - ' + msg.time : ''}`
    : `Claude Analysis #${msg.number}`;

  div.innerHTML = `
    <div class="message-header">${header}</div>
    <div class="message-body">${msg.type === 'claude' ? renderMarkdown(msg.text) : escapeHtml(msg.text)}</div>
  `;

  chatMessages.appendChild(div);
  return div;
}

function scrollToBottom() {
  chatArea.scrollTop = chatArea.scrollHeight;
}

// --- State Machine ---

function setState(state) {
  appState = state;

  btnRecord.classList.remove('recording', 'analyzing');
  btnRecord.disabled = false;

  switch (state) {
    case 'idle':
      statusText.textContent = currentSessionId ? 'Ready: press Record or Space' : 'Select or create a session';
      btnRecord.disabled = !currentSessionId;
      break;

    case 'recording':
      statusText.textContent = 'Recording... press Stop or Space';
      btnRecord.classList.add('recording');
      liveTranscript.classList.remove('hidden');
      liveText.textContent = '';
      break;

    case 'analyzing':
      statusText.textContent = 'Analyzing with Claude...';
      btnRecord.classList.add('analyzing');
      btnRecord.disabled = true;
      liveTranscript.classList.add('hidden');
      break;
  }
}

// --- Recording ---

async function startRecording() {
  if (appState !== 'idle' || !currentSessionId) return;

  try {
    setState('recording');
    const result = await window.meetCortexAPI.startRecording();
    // Recording started successfully
  } catch (err) {
    alert('Failed to start recording: ' + err.message);
    setState('idle');
  }
}

async function stopRecording() {
  if (appState !== 'recording') return;

  statusText.textContent = 'Stopping...';
  const result = await window.meetCortexAPI.stopRecording();

  if (!result.text || result.wordCount === 0) {
    liveTranscript.classList.add('hidden');
    setState('idle');
    return;
  }

  // Add segment to chat
  const segNum = currentSession ? currentSession.messages.filter(m => m.type === 'segment').length + 1 : 1;
  const now = new Date();
  const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

  appendMessage({ type: 'segment', number: segNum, text: result.text, time });
  scrollToBottom();

  // Auto-trigger Claude
  triggerClaude(segNum);
}

async function triggerClaude(segNum) {
  setState('analyzing');

  // Create placeholder for streaming response
  const placeholder = document.createElement('div');
  placeholder.className = 'message claude';
  placeholder.innerHTML = `
    <div class="message-header">Claude Analysis #${segNum}</div>
    <div class="message-body"></div>
  `;
  chatMessages.appendChild(placeholder);
  const body = placeholder.querySelector('.message-body');
  scrollToBottom();

  try {
    await window.meetCortexAPI.askClaude();
  } catch (err) {
    body.innerHTML = `<em>Error: ${escapeHtml(err.message)}</em>`;
    setState('idle');
  }
}

// --- Event Listeners from Main Process ---

window.meetCortexAPI.onTranscriptUpdate((text) => {
  liveText.textContent = text;
  scrollToBottom();
});

window.meetCortexAPI.onWhisperStopped((data) => {
  // Handled in stopRecording
});

let streamingBody = null;
let streamingText = '';

window.meetCortexAPI.onClaudeChunk((text) => {
  streamingText += text;
  // Find the last claude message body
  const bodies = chatMessages.querySelectorAll('.message.claude .message-body');
  if (bodies.length > 0) {
    const lastBody = bodies[bodies.length - 1];
    lastBody.innerHTML = renderMarkdown(streamingText);
    scrollToBottom();
  }
});

window.meetCortexAPI.onClaudeDone((data) => {
  streamingText = '';
  // Reload session data to stay in sync
  if (currentSessionId) {
    window.meetCortexAPI.loadSession(currentSessionId).then(session => {
      currentSession = session;
    });
  }
  setState('idle');
});

window.meetCortexAPI.onClaudeError((msg) => {
  streamingText = '';
  const bodies = chatMessages.querySelectorAll('.message.claude .message-body');
  if (bodies.length > 0) {
    const lastBody = bodies[bodies.length - 1];
    lastBody.innerHTML = `<em>Error: ${escapeHtml(msg)}</em>`;
  }
  setState('idle');
});

// --- Button Handlers ---

document.getElementById('btn-new-session').addEventListener('click', async () => {
  if (appState !== 'idle') return;
  const id = await window.meetCortexAPI.createSession();
  currentSessionId = id;
  currentSession = await window.meetCortexAPI.loadSession(id);
  renderChat();
  refreshSessionList();
  setState('idle');
});

btnRecord.addEventListener('click', () => {
  if (appState === 'idle') startRecording();
  else if (appState === 'recording') stopRecording();
});

// Spacebar shortcut
document.addEventListener('keydown', (e) => {
  // Don't trigger if typing in an input/textarea
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
  if (e.code === 'Space') {
    e.preventDefault();
    if (appState === 'idle') startRecording();
    else if (appState === 'recording') stopRecording();
  }
});

// --- System Prompt Modal ---

const modalPrompt = document.getElementById('modal-prompt');
const promptTextarea = document.getElementById('prompt-textarea');
let promptTargetSessionId = null;

async function openSystemPrompt(sessionId) {
  promptTargetSessionId = sessionId;
  const text = await window.meetCortexAPI.getSystemPrompt(sessionId);
  promptTextarea.value = text;
  modalPrompt.classList.remove('hidden');
}

document.getElementById('btn-prompt-cancel').addEventListener('click', () => {
  modalPrompt.classList.add('hidden');
  promptTargetSessionId = null;
});

document.getElementById('btn-prompt-save').addEventListener('click', async () => {
  if (promptTargetSessionId) {
    await window.meetCortexAPI.saveSystemPrompt(promptTargetSessionId, promptTextarea.value);
  }
  modalPrompt.classList.add('hidden');
  promptTargetSessionId = null;
});

// --- Settings Modal ---

const modalSettings = document.getElementById('modal-settings');

document.getElementById('btn-settings').addEventListener('click', async () => {
  const settings = await window.meetCortexAPI.getSettings();
  document.getElementById('setting-capture-id').value = settings.captureId || '0';
  document.getElementById('setting-language').value = settings.language || 'es';
  modalSettings.classList.remove('hidden');
});

document.getElementById('btn-settings-cancel').addEventListener('click', () => {
  modalSettings.classList.add('hidden');
});

document.getElementById('btn-settings-save').addEventListener('click', async () => {
  await window.meetCortexAPI.saveSettings({
    captureId: document.getElementById('setting-capture-id').value,
    language: document.getElementById('setting-language').value,
  });
  modalSettings.classList.add('hidden');
});

// --- Delete Confirmation ---

const modalDelete = document.getElementById('modal-delete');
let deleteTargetId = null;

function confirmDeleteSession(id) {
  deleteTargetId = id;
  modalDelete.classList.remove('hidden');
}

document.getElementById('btn-delete-cancel').addEventListener('click', () => {
  modalDelete.classList.add('hidden');
  deleteTargetId = null;
});

document.getElementById('btn-delete-confirm').addEventListener('click', async () => {
  if (deleteTargetId) {
    await window.meetCortexAPI.deleteSession(deleteTargetId);
    if (deleteTargetId === currentSessionId) {
      currentSessionId = null;
      currentSession = null;
      chatMessages.innerHTML = '';
      setState('idle');
    }
    deleteTargetId = null;
  }
  modalDelete.classList.add('hidden');
  refreshSessionList();
});

// Close modals on backdrop click
[modalPrompt, modalSettings, modalDelete].forEach(modal => {
  modal.addEventListener('click', (e) => {
    if (e.target === modal) modal.classList.add('hidden');
  });
});

// Escape to close modals
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    [modalPrompt, modalSettings, modalDelete].forEach(m => m.classList.add('hidden'));
  }
});

// --- Markdown Rendering (minimal) ---

function renderMarkdown(text) {
  if (!text) return '';
  let html = escapeHtml(text);

  // Headers
  html = html.replace(/^### (.+)$/gm, '<h3>$1</h3>');
  html = html.replace(/^## (.+)$/gm, '<h2>$1</h2>');
  html = html.replace(/^# (.+)$/gm, '<h1>$1</h1>');

  // Bold
  html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');

  // Italic
  html = html.replace(/\*(.+?)\*/g, '<em>$1</em>');

  // Bullet lists
  html = html.replace(/^- (.+)$/gm, '<li>$1</li>');
  html = html.replace(/(<li>.*<\/li>\n?)+/g, '<ul>$&</ul>');

  // Numbered lists
  html = html.replace(/^\d+\. (.+)$/gm, '<li>$1</li>');

  // Line breaks (preserve double newlines as paragraphs)
  html = html.replace(/\n\n/g, '<br><br>');
  html = html.replace(/\n/g, '<br>');

  return html;
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

// --- Init ---

async function init() {
  await refreshSessionList();

  // Try to load the current session
  const sessions = await window.meetCortexAPI.listSessions();
  const current = sessions.find(s => s.isCurrent);
  if (current) {
    await selectSession(current.id);
  }
}

init();
