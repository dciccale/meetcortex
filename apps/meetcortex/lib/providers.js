const { spawn } = require('node:child_process')
const os = require('node:os')
const readline = require('node:readline')

const providers = ['codex', 'claude']
const efforts = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent', 'minimal', 'none']
const validModel = (id) => typeof id === 'string' && /^[a-zA-Z0-9_][\w.:/@+-]{0,159}(?:\[1m\])?$/.test(id)
const claudeFlags = [
  '-p',
  '--safe-mode',
  '--restricted',
  '--tools',
  '',
  '--strict-mcp-config',
  '--no-session-persistence',
]

function catalog(provider, rows) {
  const models = []
  const seen = new Set()
  for (const row of rows) {
    const claude = provider === 'claude'
    const id = claude ? row.value : row.model
    const key = claude ? row.resolvedModel || id : id
    if (!validModel(id) || row.hidden || id === 'default' || seen.has(key) || seen.has(id)) continue
    seen.add(key)
    seen.add(id)
    const levels = claude
      ? (row.supportsEffort && row.supportedEffortLevels) || []
      : (row.supportedReasoningEfforts || []).map((item) => item.reasoningEffort)
    models.push({
      id,
      name: row.displayName || id,
      efforts: levels.filter((level) => efforts.includes(level)),
      defaultEffort: row.defaultReasoningEffort || '',
      fast: claude
        ? row.supportsFastMode === true
        : Boolean(
            row.additionalSpeedTiers?.includes('fast') || row.serviceTiers?.some((t) => t.id === 'priority'),
          ),
    })
  }
  return models
}

// Read capabilities only. No user prompt, conversation or meeting data is involved.
function discover(provider) {
  if (!providers.includes(provider)) throw Error('Unknown AI provider.')
  const claude = provider === 'claude'
  const args = claude
    ? [...claudeFlags, '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose']
    : ['app-server', '--listen', 'stdio://', '--disable', 'plugins', '--disable', 'apps']
  return new Promise((resolve, reject) => {
    const child = spawn(provider, args, { cwd: os.tmpdir(), detached: true })
    const reader = readline.createInterface({ input: child.stdout })
    const timer = setTimeout(() => fail('Model discovery timed out. Try refreshing.'), 15000)
    let done = false
    let closed = false
    function finish(models, error) {
      if (done) return
      done = true
      clearTimeout(timer)
      reader.close()
      if (closed) return reject(Error(error))
      child.stdin.end()
      const stop = setTimeout(() => {
        if (child.pid) {
          try {
            process.kill(-child.pid, 'SIGKILL')
          } catch {}
        }
      }, 1000)
      child.once('close', () => clearTimeout(stop))
      if (error) reject(Error(error))
      else resolve(models)
    }
    function fail(message = 'Could not list models. Check CLI sign-in and version, then refresh.') {
      finish(null, message)
    }
    const send = (payload) => child.stdin.write(JSON.stringify(payload) + '\n')
    child.stderr.resume()
    child.stdin.on('error', () => {})
    child.on('error', () => fail('Could not start ' + provider + '. Check its installation and PATH.'))
    child.on('close', () => {
      closed = true
      fail()
    })
    const rows = []
    let page = 2
    reader.on('line', (line) => {
      if (done) return
      try {
        const msg = JSON.parse(line)
        if (claude) {
          if (msg.type !== 'control_response' || msg.response?.request_id !== 'models') return
          rows.push(...msg.response.response.models)
        } else {
          if (msg.id !== 1 && msg.id !== page) return
          if (msg.error) return fail()
          if (msg.id === 1) {
            send({ method: 'initialized' })
            send({ method: 'model/list', id: page, params: {} })
            return
          }
          rows.push(...msg.result.data)
          if (msg.result.nextCursor) {
            send({ method: 'model/list', id: ++page, params: { cursor: msg.result.nextCursor } })
            return
          }
        }
        const models = catalog(provider, rows)
        if (!models.length) return fail()
        finish(models)
      } catch {
        fail()
      }
    })
    send(
      claude
        ? { type: 'control_request', request_id: 'models', request: { subtype: 'initialize' } }
        : {
            method: 'initialize',
            id: 1,
            params: {
              clientInfo: { name: 'meetcortex', title: 'MeetCortex', version: '1.0.0' },
              capabilities: { experimentalApi: true },
            },
          },
    )
  })
}

const pending = new Map()
function listModels(provider) {
  if (!pending.has(provider))
    pending.set(
      provider,
      discover(provider).finally(() => pending.delete(provider)),
    )
  return pending.get(provider)
}

module.exports = { providers, efforts, validModel, claudeFlags, catalog, listModels }
