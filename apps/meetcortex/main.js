const {
  app,
  BrowserWindow,
  ipcMain,
  screen,
  Menu,
  Tray,
  nativeImage,
  systemPreferences,
  powerMonitor,
  clipboard,
  safeStorage,
  shell,
} = require('electron')
const { spawn } = require('node:child_process')
const path = require('node:path')
const os = require('node:os')
const fs = require('node:fs')
const readline = require('node:readline')
if (app.isPackaged) process.env.MEETCORTEX_HOME = require('./local.json').home
const store = require('./lib/sessions')
const audio = require('./lib/whisper')
const { transcriptionKey } = require('./lib/openai')
const openAIKey = transcriptionKey(app.getPath('userData'), safeStorage)
const { listModels } = require('./lib/providers')
const { analyze } = require('./lib/notes')
const { LiveSession } = require('./lib/live')
const codex = require('./lib/codex-thread')
const { detector } = require('./lib/detection')

const nvm = path.join(os.homedir(), '.nvm/versions/node')
const bins = fs.existsSync(nvm)
  ? fs
      .readdirSync(nvm)
      .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
      .map((v) => path.join(nvm, v, 'bin'))
      .filter((bin) => ['codex', 'claude'].some((cli) => fs.existsSync(path.join(bin, cli))))
  : []
process.env.PATH = [
  process.env.PATH,
  ...bins,
  '/opt/homebrew/bin',
  '/usr/local/bin',
  path.join(os.homedir(), '.local/bin'),
].join(':')

let main,
  bubble,
  tray,
  monitor,
  quitting = false,
  quitAfter = false
let mode = 'idle',
  active = null,
  selected = null,
  call = '',
  offer = '',
  linked = false
let previewTimer,
  noticeTimer,
  notice = ''
let status = '',
  monitorError = '',
  started = 0,
  elapsed = 0,
  recording,
  live,
  pauseRequested = false
let draft = { title: '', context: '', personal: '' }
const jobs = new Map()
const errors = new Map()
const prefs = () => ({
  ...store.settings(),
  hasTranscriptionKey: openAIKey.exists(),
  packaged: app.isPackaged,
  login: app.isPackaged && app.getLoginItemSettings().openAtLogin,
})
const state = () => ({
  mode,
  active,
  selected,
  call,
  offer,
  status,
  monitorError,
  elapsed,
  started,
  draft,
  settings: prefs(),
  items: store.list(),
  assistant: live?.state(),
  meeting: selected ? store.load(selected) : null,
  thinking: jobs.has(selected),
  error: errors.get(selected) || '',
})
function send(win, event, value) {
  if (win && !win.isDestroyed()) win.webContents.send(event, value)
}
function show() {
  main.show()
  main.focus()
}
function run(action) {
  return Promise.resolve()
    .then(action)
    .catch((e) => {
      status = e.message
      show()
      refresh()
    })
}
function notify(text) {
  notice = text
  clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => {
    notice = ''
    refresh()
  }, 14000)
}
function miniState() {
  const settings = store.settings()
  return {
    mode,
    started,
    elapsed,
    offer,
    notice: active || offer ? '' : notice,
    assistant: live?.state(),
    exchanges: live?.exchanges.slice(-1),
    reminders: live?.reminders,
    provider: settings.provider,
    transcriber: settings.transcriber,
    codexThreads: codex.enabled(settings),
  }
}
function refresh() {
  send(main, 'state', state())
  const height = live?.expanded ? 510 : 76
  const bounds = bubble.getBounds()
  if (bounds.height !== height) {
    const area = screen.getDisplayMatching(bounds).workArea
    const y = Math.max(area.y, Math.min(bounds.y, area.y + area.height - height))
    bubble.setBounds({ ...bounds, y, height })
  }
  send(bubble, 'state', miniState())
  if ((active || offer || notice) && !bubble.isVisible()) bubble.showInactive()
  if (!active && !offer && !notice) bubble.hide()
  const paused = mode === 'paused'
  tray.setTitle(active ? (paused ? ' Ⅱ' : ' ●') : '')
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open MeetCortex', click: show },
      {
        label:
          (offer ? 'Transcribe ' + offer : 'Start meeting') +
          (store.settings().transcriber === 'openai' ? ' with OpenAI' : ''),
        enabled: !active,
        click: () => run(() => start()),
      },
      {
        label: paused ? 'Resume' : 'Pause',
        enabled: paused || mode === 'recording',
        click: () => run(togglePause),
      },
      { label: 'Finish meeting', enabled: Boolean(active) && mode !== 'finishing', click: finish },
      { type: 'separator' },
      { label: 'Quit MeetCortex', click: () => app.quit() },
    ]),
  )
}

async function generate(id, live) {
  if (!id) throw Error('Select a meeting first.')
  notice = ''
  const previous = jobs.get(id)
  if (previous) {
    if (live) return
    previous.abort()
  }
  const controller = new AbortController()
  jobs.set(id, controller)
  errors.delete(id)
  refresh()
  try {
    const input = store.noteInput(store.load(id), live)
    const notes = await analyze(input, store.settings(), controller.signal)
    if (!controller.signal.aborted) store.saveNotes(id, notes, live)
  } catch (e) {
    if (!controller.signal.aborted) errors.set(id, e.message)
  } finally {
    if (jobs.get(id) === controller) jobs.delete(id)
    if (!live && !controller.signal.aborted && selected === id && !active && !main.isFocused()) {
      notify(errors.has(id) ? 'Notes need attention' : 'Notes ready')
    }
    refresh()
  }
}
function finishSession(reason) {
  const id = active
  if (!id) return
  clearInterval(previewTimer)
  live?.cancel()
  live = null
  store.update(id, { duration: elapsed })
  active = null
  mode = 'idle'
  linked = false
  status = reason || ''
  const meeting = store.load(id)
  const hasText = meeting.segments.length > 0
  if (
    !hasText &&
    !meeting.notes &&
    !meeting.exchanges.length &&
    !meeting.reminders.length &&
    !meeting.personal &&
    !meeting.duration &&
    reason
  ) {
    draft = { title: meeting.title, context: meeting.context, personal: '' }
    selected = null
    store.remove(id)
  }
  if (!reason && !hasText) status = 'No speech detected. Check your input and language.'
  if (quitAfter) {
    app.quit()
    return
  }
  if (hasText && store.settings().autoNotes) generate(id, false)
  if (reason || !hasText) show()
  refresh()
}
async function start(resume = false) {
  if (resume ? mode !== 'paused' : mode !== 'idle') return
  const options = store.settings()
  if (!resume) {
    active = selected = store.create(draft)
    draft = { title: '', context: '', personal: '' }
    elapsed = 0
    const sessionId = active
    live = new LiveSession({
      id: active,
      source: options.source,
      store,
      refresh,
      flush: () => recording?.flush(),
    })
    previewTimer = setInterval(() => {
      if (mode !== 'recording' || !store.settings().previews || jobs.has(sessionId)) return
      const { count, notesAt } = store.load(sessionId)
      if (count && count !== notesAt) generate(sessionId, true)
    }, 300000)
    linked = Boolean(call)
  }
  offer = status = notice = ''
  pauseRequested = false
  mode = 'starting'
  refresh()
  const id = active
  try {
    if (options.transcriber === 'openai') {
      options.apiKey = await openAIKey.read()
      if (id !== active || mode !== 'starting') return
    }
    if (options.source !== 'system') {
      const allowed = await systemPreferences.askForMediaAccess('microphone')
      if (id !== active || mode !== 'starting') return
      if (!allowed)
        throw Error('Allow microphone access in System Settings → Privacy & Security, then retry.')
    }
    recording = audio.capture(options, {
      onReady() {
        mode = 'recording'
        started = Date.now()
        refresh()
      },
      onText(text, source, timestamp) {
        const offset = Math.max(0, elapsed + timestamp - started)
        store.append(id, text, source, offset)
        if (mode === 'recording' && active === id) live.onSpeech(text, source)
        refresh()
      },
      onLevel(level) {
        send(main, 'level', level)
        send(bubble, 'level', level)
      },
      onEnd(reason) {
        recording = null
        if (started) elapsed += Date.now() - started
        started = 0
        if (pauseRequested && !reason) {
          store.update(id, { duration: elapsed })
          mode = 'paused'
          refresh()
        } else finishSession(reason)
      },
    })
  } catch (e) {
    if (id === active) finishSession(e.message)
  }
}
function togglePause() {
  if (mode === 'paused') return start(true)
  if (mode !== 'recording') return
  pauseRequested = true
  live.cancel(true)
  mode = 'pausing'
  recording.stop()
  refresh()
}
function finish() {
  if (!active) return
  pauseRequested = false
  live.cancel()
  mode = 'finishing'
  if (recording) {
    recording.stop()
    refresh()
  } else finishSession()
}

function updateMonitor() {
  monitor?.kill()
  monitor = null
  monitorError = call = offer = ''
  linked = false
  if (store.settings().detection === 'off') return
  const child = (monitor = spawn(audio.helper, ['watch'], { stdio: ['ignore', 'pipe', 'ignore'] }))
  const check = detector((name) => {
    call = name
    if (!name) {
      offer = ''
      if (linked && store.settings().autoFinish) finish()
      linked = false
    } else if (active) linked = true
    else if (store.settings().detection === 'auto') run(() => start())
    else offer = name
    refresh()
  })
  const unavailable = () => {
    if (monitor !== child) return
    monitorError = 'Call detection is unavailable. You can still start manually.'
    refresh()
  }
  child.on('error', unavailable)
  child.on('close', unavailable)
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    if (monitor !== child) return
    if (line.startsWith('apps ')) check(line.slice(5).split(','))
    else unavailable()
  })
}

function setupIPC() {
  ipcMain.handle('action', async (event, name, data) => {
    const fromBubble = event.sender === bubble.webContents
    if (fromBubble && name === 'state') return miniState()
    if (event.sender !== main.webContents && !fromBubble) return
    switch (name) {
      case 'open':
        notice = ''
        show()
        refresh()
        return
      case 'dismiss':
        offer = notice = ''
        refresh()
        return
      case 'start':
        return start()
      case 'pause':
        return togglePause()
      case 'finish':
        return finish()
    }
    if (name === 'live') {
      if (!live || data?.id !== active || !['recording', 'paused'].includes(mode))
        throw Error('No active meeting.')
      switch (data.action) {
        case 'expand':
          live.expanded = Boolean(data.value)
          break
        case 'auto':
          live.setAuto(data.value === true)
          break
        case 'mark':
          return live.mark(data.item, data.done)
        case 'cancel':
          live.cancel()
          break
        case 'ask':
          if (fromBubble) live.expanded = true
          live.ask(data)
          return
        default:
          throw Error('Unknown assistant action.')
      }
      refresh()
      return
    }
    if (fromBubble) return
    switch (name) {
      case 'state':
        return state()
      case 'openCodex': {
        const id = selected && store.meta(selected).codexThreadId
        if (!codex.validId(id)) throw Error('This meeting has no Codex thread.')
        if (jobs.has(selected) || live?.job) throw Error('Wait for the current response to finish.')
        try {
          await shell.openExternal('codex://threads/' + id)
        } catch {
          throw Error('Could not open the desktop app. Resume this thread with codex resume ' + id)
        }
        return
      }
      case 'select':
        if (active) throw Error('Finish the current meeting first.')
        if (data) store.folder(data)
        notice = ''
        selected = data
        status = ''
        break
      case 'edit':
        if (data.id) {
          store.edit(data.id, data.fields)
        } else {
          for (const key of Object.keys(draft)) {
            if (typeof data.fields[key] === 'string') draft[key] = data.fields[key].slice(0, 20000)
          }
        }
        return
      case 'delete':
        if (active === selected || jobs.has(selected)) throw Error('Wait for this meeting to finish.')
        notice = ''
        store.remove(selected)
        errors.delete(selected)
        selected = null
        status = ''
        break
      case 'notes':
        return generate(selected, Boolean(active))
      case 'cancel':
        jobs.get(selected)?.abort()
        return
      case 'copy':
        clipboard.writeText(
          data === 'notes'
            ? store.markdown(store.load(selected).notes, store.load(selected).done)
            : String(data.text),
        )
        return
      case 'models':
        return listModels(data)
      case 'settings': {
        const old = prefs()
        const { apiKey, forgetKey, ...settings } = data
        if (active && (old.transcriber !== settings.transcriber || apiKey || forgetKey))
          throw Error('Finish this meeting before changing transcription services or keys.')
        if (settings.transcriber === 'openai') {
          if (apiKey) await openAIKey.save(apiKey)
          else if (!openAIKey.exists()) throw Error('Enter an OpenAI API key in Recording.')
        }
        store.saveSettings(settings)
        if (settings.transcriber === 'whisper' && forgetKey) openAIKey.remove()
        if (live && old.provider !== data.provider) {
          live.auto = false
          live.cancel()
        }
        if (app.isPackaged && old.login !== data.login)
          app.setLoginItemSettings({ openAtLogin: Boolean(data.login), openAsHidden: true })
        if (old.detection !== data.detection) updateMonitor()
        break
      }
      case 'clear':
        status = ''
        break
      default:
        throw Error('Unknown command.')
    }
    refresh()
  })
}

function windowFor(file, options) {
  const win = new BrowserWindow({
    ...options,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event) => event.preventDefault())
  win.loadFile(path.join(__dirname, 'renderer', file + '.html'))
  return win
}
function boot() {
  main = windowFor('index', {
    width: 1110,
    height: 760,
    minWidth: 850,
    minHeight: 610,
    titleBarStyle: 'hiddenInset',
    backgroundColor: '#fdfdfb',
  })
  const area = screen.getPrimaryDisplay().workArea
  bubble = windowFor('bubble', {
    width: 398,
    height: 76,
    x: area.x + area.width - 417,
    y: area.y + 14,
    alwaysOnTop: true,
    resizable: false,
    frame: false,
    transparent: true,
    hasShadow: false,
    skipTaskbar: true,
    minimizable: false,
    fullscreenable: false,
  })
  bubble.setAlwaysOnTop(true, 'floating')
  bubble.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  bubble.setContentProtection(true)
  bubble.on('close', (e) => {
    if (!quitting) e.preventDefault()
  })
  const icon = nativeImage.createFromPath(path.join(__dirname, 'renderer/tray.png'))
  icon.setTemplateImage(true)
  tray = new Tray(icon.resize({ width: 18, height: 18 }))
  tray.setToolTip('MeetCortex')
  setupIPC()
  main.on('close', (e) => {
    if (!quitting) {
      e.preventDefault()
      main.hide()
    }
  })
  main.once('ready-to-show', () => {
    if (!app.isPackaged || !app.getLoginItemSettings().wasOpenedAtLogin) show()
  })
  app.on('activate', show)
  app.on('second-instance', show)
  powerMonitor.on('suspend', finish)
  updateMonitor()
  refresh()
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('before-quit', (e) => {
    if (active) {
      e.preventDefault()
      quitAfter = true
      finish()
      return
    }
    quitting = true
    monitor?.kill()
    monitor = null
    for (const job of jobs.values()) job.abort()
  })
  app.whenReady().then(boot)
}
