const { spawn } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const readline = require('node:readline')
const store = require('./sessions')

const validId = (id) => typeof id === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)
const enabled = (settings) => settings.provider === 'codex' && settings.codexThreads === true
const queue = new Map()

function titleFor(meeting) {
  const [, date, time] = meeting.id.split('_')
  const stamp = date.replace(/(\d{4})(\d\d)(\d\d)/, '$1-$2-$3') + ' ' + time.slice(0, 2) + ':' + time.slice(2, 4)
  const title = (meeting.title || meeting.notes?.title || '').replace(/\s+/g, ' ').trim()
  return ['MeetCortex', title, stamp].filter(Boolean).join(' · ')
}

// One short-lived server per turn. Leave the persisted thread available to the desktop app.
async function run(id, settings, request, signal, timeout) {
  if (signal?.aborted) throw Error('Request cancelled.')
  const meeting = store.meta(id)
  let threadId = meeting.codexThreadId
  if (threadId != null && !validId(threadId)) throw Error('Invalid Codex thread ID.')
  const cwd = path.join(os.homedir(), 'Library', 'Application Support', 'MeetCortex', 'Codex Meetings')
  fs.mkdirSync(cwd, { recursive: true, mode: 0o700 })
  const disabled = ['apps', 'plugins', 'hooks', 'shell_tool', 'unified_exec', 'multi_agent', 'multi_agent_v2', 'memories']
  const child = spawn('codex', [
    'app-server', '--listen', 'stdio://',
    ...disabled.flatMap((feature) => ['--disable', feature]),
    '-c', 'project_doc_max_bytes=0', '-c', 'web_search="disabled"',
  ], { cwd, detached: true })
  child.stderr.resume()
  const lines = readline.createInterface({ input: child.stdout })
  let seq = 0, turnId, answer = '', failure
  const pending = new Map()
  const completed = Promise.withResolvers()
  const closed = Promise.withResolvers()
  const send = (payload) => child.stdin.write(JSON.stringify(payload) + '\n')
  function call(method, params) {
    if (failure) return Promise.reject(failure)
    const rpc = Promise.withResolvers()
    pending.set(++seq, { ...rpc, method })
    send({ id: seq, method, params })
    return rpc.promise
  }
  function stop(message) {
    failure ||= Error(message)
    for (const rpc of pending.values()) rpc.reject(failure)
    pending.clear()
    completed.resolve()
  }
  const cancel = () => stop('Request cancelled.')
  const timer = setTimeout(() => stop('Codex timed out. Your transcript is saved.'), timeout)
  signal?.addEventListener('abort', cancel, { once: true })
  child.on('error', () => stop('Could not start Codex. Check your installation.'))
  child.stdin.on('error', () => stop('Codex disconnected.'))
  child.on('close', () => {
    closed.resolve()
    stop('Codex closed before finishing. Check your CLI version and sign-in.')
  })
  lines.on('line', (line) => {
    let msg
    try {
      msg = JSON.parse(line)
    } catch {
      return stop('Could not read the Codex response.')
    }
    const { method, params, id, result, error } = msg
    if (method && id != null) {
      // Never approve or execute a tool request on behalf of meeting participants.
      send({ id, error: { code: -32601, message: 'Tools unavailable' } })
      return
    }
    if (pending.has(id)) {
      const rpc = pending.get(id)
      pending.delete(id)
      if (error) {
        const busy = /active writer|is closing/i.test(error.message)
        rpc.reject(Error(busy
          ? 'This meeting is open in another Codex session. Close it and retry.'
          : 'Codex could not open or update this thread. Check your CLI or turn off Codex threads.'))
      } else {
        // readline can deliver completion in the same chunk, before the await resumes.
        if (rpc.method === 'turn/start') {
          if (!result?.turn?.id) return rpc.reject(Error('Codex did not return a turn ID.'))
          turnId = result.turn.id
        }
        rpc.resolve(result)
      }
      return
    }
    if (!threadId || params?.threadId !== threadId) return
    if (method === 'thread/closed') closed.resolve()
    if (method === 'turn/started') turnId = params.turn?.id
    if (method === 'item/completed' && params.turnId === turnId && params.item?.type === 'agentMessage')
      answer = params.item.text
    if (method === 'turn/completed' && turnId && params.turn?.id === turnId) completed.resolve(params.turn.status)
  })

  try {
    await call('initialize', {
      clientInfo: { name: 'meetcortex', title: 'MeetCortex', version: '1.0.0' },
      capabilities: { experimentalApi: true },
    })
    send({ method: 'initialized' })
    // app-server merges config tables. An empty table would keep user MCP servers enabled.
    const { config } = await call('config/read', { includeLayers: false })
    const servers = Object.keys(config.mcp_servers || {}).map((name) => [name, { enabled: false }])
    const options = {
      cwd, model: settings.model, modelProvider: 'openai', sandbox: 'read-only', approvalPolicy: 'never',
      serviceTier: settings.fast ? 'priority' : 'default',
      config: { mcp_servers: Object.fromEntries(servers) },
    }
    const fresh = !threadId
    const { thread } = fresh
      ? await call('thread/start', { ...options, ephemeral: false, threadSource: 'user' })
      : await call('thread/resume', { ...options, threadId, excludeTurns: true })
    if (!validId(thread.id) || (!fresh && thread.id !== threadId) || thread.ephemeral)
      throw Error('Codex returned an unexpected thread.')
    threadId = thread.id
    await call('turn/start', {
      threadId,
      input: [{ type: 'text', text: request.message, text_elements: [] }],
      effort: settings.effort || null,
      additionalContext: {
        guidance: { kind: 'application', value: request.instructions },
        meeting: { kind: 'untrusted', name: 'meeting', value: JSON.stringify(request.data) },
      },
    })
    if (fresh) store.update(id, { codexThreadId: threadId })
    const status = await completed.promise
    if (failure) throw failure
    if (status !== 'completed' || !answer.trim()) throw Error('Codex did not complete this turn. Retry in the same meeting.')
    // Replace our timestamp-only placeholder with the recap title. Preserve user renames.
    if (fresh || thread.name === titleFor({ id })) {
      const recap = request.recap && answer.match(/^#\s+(.+)/)?.[1]
      const name = titleFor({ ...meeting, title: meeting.title || recap || '' })
      if (thread.name !== name) await call('thread/name/set', { threadId, name }).catch(() => {})
    }
    return answer.trim()
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', cancel)
    if (threadId && child.stdin.writable) {
      if (failure && turnId) send({ id: ++seq, method: 'turn/interrupt', params: { threadId, turnId } })
      send({ id: ++seq, method: 'thread/unsubscribe', params: { threadId } })
      await Promise.race([closed.promise, new Promise((resolve) => setTimeout(resolve, 1200).unref())])
    }
    child.stdin.end()
    const kill = setTimeout(() => child.kill('SIGKILL'), 2000)
    kill.unref()
    child.once('close', () => clearTimeout(kill))
  }
}

// Cancellation and a replacement request can overlap while Codex releases its writer lock.
function meetingTurn(id, settings, request, signal, timeout = 180000) {
  const previous = queue.get(id) || Promise.resolve()
  const job = previous.catch(() => {}).then(() => run(id, settings, request, signal, timeout))
  queue.set(id, job)
  return job.finally(() => {
    if (queue.get(id) === job) queue.delete(id)
  })
}

module.exports = { enabled, validId, meetingTurn }
