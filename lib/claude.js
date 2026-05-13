const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

let claudeProcess = null;

const DEFAULT_MODEL = process.env.MEET_CLAUDE_MODEL || 'sonnet';
const DEFAULT_EFFORT = process.env.MEET_CLAUDE_EFFORT || 'low';
const USE_BARE = process.env.MEET_CLAUDE_BARE !== '0';
const DISABLE_TOOLS = process.env.MEET_CLAUDE_DISABLE_TOOLS !== '0';
const RESPONSE_HINT = process.env.MEET_CLAUDE_RESPONSE_HINT ||
  'IMPORTANTE: respondé en modo respuesta rapida. Devolvé solo 2 o 3 sugerencias cortas. Agregá ALERTA, NOTA o REDIRIGIR solo si hace falta. Evitá explicaciones largas, recapitulaciones y tacticas extensas.';

function buildRuntimeArgs() {
  const args = [];

  if (USE_BARE) {
    args.push('--bare');
  }

  if (DEFAULT_MODEL) {
    args.push('--model', DEFAULT_MODEL);
  }

  if (DEFAULT_EFFORT) {
    args.push('--effort', DEFAULT_EFFORT);
  }

  if (DISABLE_TOOLS) {
    args.push('--tools', '');
  }

  args.push('--max-turns', '1');
  args.push('--output-format', 'stream-json', '--verbose', '--include-partial-messages');

  return args;
}

function buildFreshPrompt(fullLog) {
  return `Transcripción de la reunión hasta ahora:\n\n${fullLog}\n\n${RESPONSE_HINT}`;
}

function buildResumePrompt(segmentNumber, segmentText) {
  return `Nuevo segmento de transcripción (#${segmentNumber}):\n\n${segmentText}\n\n${RESPONSE_HINT}`;
}

function ask({ sessionDir, segmentNumber, segmentText, fullLog, systemPrompt, claudeSessionId }) {
  return new Promise((resolve, reject) => {
    if (claudeProcess) {
      reject(new Error('Claude is already processing'));
      return;
    }

    const sessionIdFile = path.join(sessionDir, 'claude_session_id');
    const responseFile = path.join(sessionDir, `claude_response_${segmentNumber}.txt`);
    const logFile = path.join(sessionDir, 'full_log.md');

    let args;
    let isFirst = !claudeSessionId;

    if (isFirst) {
      // First ask, create a new session
      const sid = crypto.randomUUID();
      fs.writeFileSync(sessionIdFile, sid);

      args = ['-p', '--session-id', sid];
      args.push(...buildRuntimeArgs());

      if (systemPrompt) {
        args.push('--system-prompt', systemPrompt);
      }

      args.push(buildFreshPrompt(fullLog));
    } else {
      // Subsequent asks, resume the existing session
      args = ['-p', '--resume', claudeSessionId];
      args.push(...buildRuntimeArgs());
      args.push(buildResumePrompt(segmentNumber, segmentText));
    }

    let fullResponse = '';
    let onChunk = null;

    claudeProcess = spawn('claude', args, {
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    claudeProcess.stdout.on('data', (data) => {
      const text = data.toString();
      fullResponse += text;
      if (onChunk) onChunk(text);
    });

    claudeProcess.stderr.on('data', (data) => {
      // Ignore stderr noise
    });

    claudeProcess.on('error', (err) => {
      claudeProcess = null;
      reject(err);
    });

    claudeProcess.on('close', (code) => {
      claudeProcess = null;

      // Save response
      fs.writeFileSync(responseFile, fullResponse);

      // Append to full_log.md
      const logEntry = `### Claude's Analysis (Segment #${segmentNumber})\n\n${fullResponse}\n\n---\n\n`;
      fs.appendFileSync(logFile, logEntry);

      // Read back the session ID if it was just created
      let finalSessionId = claudeSessionId;
      if (isFirst) {
        try {
          finalSessionId = fs.readFileSync(sessionIdFile, 'utf8').trim();
        } catch {}
      }

      resolve({ response: fullResponse, claudeSessionId: finalSessionId });
    });

    // Return control immediately with a way to subscribe to chunks
    resolve.__onChunk = (cb) => { onChunk = cb; };
  });
}

function isProcessing() {
  return claudeProcess !== null;
}

// Spawn claude with given args, wire up streaming callbacks
// Returns: void. Calls onDone/onError when finished.
// If retryAsFresh is provided, it's called when --resume fails (session not found).
function _spawnClaude({ args, sessionDir, segmentNumber, sessionIdFile, responseFile, logFile, isFirst, claudeSessionId, onChunk, onDone, onError, onResumeFailed }) {
  let fullResponse = '';
  let stderrOutput = '';
  const startedAt = Date.now();
  let firstChunkAt = null;

  function emitChunk(text) {
    if (!text) return;
    if (firstChunkAt === null) {
      firstChunkAt = Date.now();
      console.log('[claude] first chunk after ms:', firstChunkAt - startedAt);
    }
    fullResponse += text;
    onChunk(text);
  }

  console.log('[claude] spawning with args:', JSON.stringify(args.map(a => a.length > 200 ? a.slice(0, 200) + '...' : a)));
  console.log('[claude] runtime config:', JSON.stringify({
    model: DEFAULT_MODEL,
    effort: DEFAULT_EFFORT,
    bare: USE_BARE,
    disableTools: DISABLE_TOOLS,
  }));

  claudeProcess = spawn('claude', args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env },
  });

  // Buffer for incomplete JSON lines because the stream can split mid-line.
  let lineBuf = '';

  claudeProcess.stdout.on('data', (data) => {
    lineBuf += data.toString();
    const lines = lineBuf.split('\n');
    // Keep the last (possibly incomplete) line in the buffer
    lineBuf = lines.pop() || '';

    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const obj = JSON.parse(line);

        // stream-json format: {"type":"stream_event","event":{"delta":{"type":"text_delta","text":"..."}}}
        if (obj.type === 'stream_event' && obj.event?.delta?.type === 'text_delta' && obj.event.delta.text) {
          emitChunk(obj.event.delta.text);
        }
        // Also handle result event (final message with full text)
        else if (obj.type === 'result' || obj.result) {
          if (obj.result && !fullResponse) {
            emitChunk(obj.result);
          }
        }
      } catch {
        // Not JSON, treat as plain text as a fallback for unexpected output.
        emitChunk(line);
      }
    }
  });

  claudeProcess.stderr.on('data', (data) => {
    stderrOutput += data.toString();
    console.log('[claude stderr]', data.toString());
  });

  claudeProcess.on('error', (err) => {
    console.error('[claude] spawn error:', err.message);
    claudeProcess = null;
    onError(err);
  });

  claudeProcess.on('close', (code) => {
    console.log('[claude] exited with code:', code, 'response length:', fullResponse.length, 'total ms:', Date.now() - startedAt);
    if (stderrOutput) console.log('[claude] stderr was:', stderrOutput);
    claudeProcess = null;

    // If resume failed (session not found), retry as a fresh session
    if (code !== 0 && !fullResponse && stderrOutput.includes('No conversation found') && onResumeFailed) {
      console.log('[claude] resume failed, retrying as fresh session with full log...');
      onResumeFailed();
      return;
    }

    if (code !== 0 && !fullResponse) {
      onError(new Error(`Claude exited with code ${code}: ${stderrOutput || 'no output'}`));
      return;
    }

    fs.writeFileSync(responseFile, fullResponse);

    const logEntry = `### Claude's Analysis (Segment #${segmentNumber})\n\n${fullResponse}\n\n---\n\n`;
    fs.appendFileSync(logFile, logEntry);

    let finalSessionId = claudeSessionId;
    if (isFirst) {
      try {
        finalSessionId = fs.readFileSync(sessionIdFile, 'utf8').trim();
      } catch {}
    }

    onDone({ response: fullResponse, claudeSessionId: finalSessionId });
  });
}

function askStreaming({ sessionDir, segmentNumber, segmentText, fullLog, systemPrompt, claudeSessionId, onChunk, onDone, onError }) {
  if (claudeProcess) {
    onError(new Error('Claude is already processing'));
    return;
  }

  const sessionIdFile = path.join(sessionDir, 'claude_session_id');
  const responseFile = path.join(sessionDir, `claude_response_${segmentNumber}.txt`);
  const logFile = path.join(sessionDir, 'full_log.md');

  function startFresh() {
    const sid = crypto.randomUUID();
    fs.writeFileSync(sessionIdFile, sid);
    const args = ['-p', '--session-id', sid];
    args.push(...buildRuntimeArgs());
    if (systemPrompt) {
      args.push('--system-prompt', systemPrompt);
    }
    args.push(buildFreshPrompt(fullLog));
    _spawnClaude({ args, sessionDir, segmentNumber, sessionIdFile, responseFile, logFile, isFirst: true, claudeSessionId: null, onChunk, onDone, onError, onResumeFailed: null });
  }

  if (!claudeSessionId) {
    // First ask, create a new session.
    startFresh();
  } else {
    // Try to resume existing session
    const args = ['-p', '--resume', claudeSessionId];
    args.push(...buildRuntimeArgs());
    args.push(buildResumePrompt(segmentNumber, segmentText));
    _spawnClaude({ args, sessionDir, segmentNumber, sessionIdFile, responseFile, logFile, isFirst: false, claudeSessionId, onChunk, onDone, onError, onResumeFailed: startFresh });
  }
}

module.exports = { ask, askStreaming, isProcessing };
