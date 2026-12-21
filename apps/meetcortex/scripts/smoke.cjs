// Opt-in Electron integration test. Generates one fictional meeting and calls Codex.
const { app, BrowserWindow } = require('electron')
const { strict: assert } = require('node:assert')
const fs = require('node:fs')
const path = require('node:path')
const child = require('node:child_process')
const { EventEmitter } = require('node:events')
const { PassThrough } = require('node:stream')
const { setTimeout: delay } = require('node:timers/promises')
const root = path.resolve(__dirname, '../out')
const home = fs.mkdtempSync(path.join(root, 'smoke-'))
process.env.MEETCORTEX_HOME = home
app.setPath('userData', home)
fs.symlinkSync(path.resolve(__dirname, '../../../whisper-models'), path.join(home, 'whisper-models'))
const store = require('../lib/sessions')
const threads = process.env.MEETCORTEX_TEST_THREADS === '1'
store.saveSettings({ ...store.settings(), language: 'en', source: 'system' })
const aiff = path.join(home, 'sample.aiff')
child.execFileSync('say', [
  '-v',
  'Samantha',
  '-o',
  aiff,
  'We decided to use green for the product demo. Sam will send the updated mockup on Friday.',
])
const frames = child.execFileSync(path.join(root, 'meeting-audio'), [aiff, 'fixture'])
child.execFileSync('say', [
  '-v',
  'Samantha',
  '-o',
  aiff,
  'How could we test whether the green design works for customers?',
])
const questionFrames = child
  .execFileSync(path.join(root, 'meeting-audio'), [aiff, 'fixture'])
  .toString()
  .replace(/^ready\n/, '')
const quiet = 'system ' + Buffer.alloc(3200).toString('base64') + '\n'
const spawn = child.spawn
let watcher, stream
child.spawn = (cmd, args, options) => {
  if (!cmd.endsWith('/meeting-audio')) return spawn(cmd, args, options)
  const proc = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    kill() {},
  })
  if (args[0] === 'watch') watcher = proc.stdout
  else {
    assert.equal(args[0], 'system')
    stream = proc.stdout
    proc.stdout.write(frames)
    const silence = setInterval(() => proc.stdout.write(quiet), 100)
    proc.stdin.on('finish', () => {
      clearInterval(silence)
      proc.stdout.end()
      setImmediate(() => proc.emit('close', 0))
    })
  }
  return proc
}
const errors = []
app.on('web-contents-created', (_, contents) => {
  contents.on('console-message', (details) => {
    if (details.level === 'error') errors.push(details.message)
  })
})
require('../main')
async function until(fn, timeout = 10000) {
  const end = Date.now() + timeout
  while (!(await fn())) {
    if (errors.length || Date.now() > end) throw Error(errors.join('\n') || 'Timed out waiting for ' + fn)
    await delay(120)
  }
}
async function smoke() {
  await app.whenReady()
  await until(
    () =>
      BrowserWindow.getAllWindows().length === 2 &&
      BrowserWindow.getAllWindows().every((w) => !w.webContents.isLoading()),
  )
  const windows = BrowserWindow.getAllWindows()
  const main = windows.find((w) => w.webContents.getURL().endsWith('index.html'))
  const bubble = windows.find((w) => w !== main)
  main.webContents.setBackgroundThrottling(false)
  const js = (exp) => main.webContents.executeJavaScript(exp)
  const mini = (exp) => bubble.webContents.executeJavaScript(exp)
  async function shot(win, name) {
    await delay(250)
    const image = await win.webContents.capturePage()
    fs.writeFileSync(path.join(root, name + '.png'), image.resize({ width: win.getBounds().width }).toPNG())
  }
  await until(() => js('Boolean(state)'))
  await shot(main, 'home')
  await js("$('preferences').click()")
  await until(() => js("!$('model').disabled && !!$('model').value"), 20000)
  if (threads) await js("$('codexThreads').click()")
  await shot(main, 'settings')
  // Exercise encrypted storage and the cloud capture path with synthetic audio only.
  const originalFetch = global.fetch
  let uploads = 0
  global.fetch = async (url, options) => {
    assert.equal(url, 'https://api.openai.com/v1/audio/transcriptions')
    assert.equal(options.headers.Authorization, 'Bearer synthetic-key')
    assert.equal(options.body.get('file').type, 'audio/wav')
    uploads++
    return Response.json({ text: 'Example cloud transcript.' })
  }
  await js("$('captureTab').click()")
  await js("$('transcriber').value='openai'; $('transcriber').dispatchEvent(new Event('change'))")
  await shot(main, 'openai-settings')
  await js("$('save').click()")
  await until(() => js("$('settingsError').textContent.includes('API key')"))
  assert.equal(store.settings().transcriber, 'whisper')
  await js("$('apiKey').value='synthetic-key'; document.querySelector('[data-setting=autoNotes]').checked=false")
  await js("$('save').click()")
  await until(() => js("!$('settings').open || !$('save').disabled"))
  assert.equal(store.settings().transcriber, 'openai', await js("$('settingsError').textContent"))
  assert.ok(await js("state.settings.hasTranscriptionKey && !JSON.stringify(state).includes('synthetic-key')"))
  assert.ok(!fs.readFileSync(path.join(home, 'openai-transcription.enc')).includes('synthetic-key'))
  await js("$('start').click()")
  await until(() => js("state.mode==='recording' || !!state.status"))
  assert.equal(await js('state.status'), '')
  await until(() => js("state.meeting?.segments[0]?.text==='Example cloud transcript.'"))
  await js("$('stop').click()")
  await until(() => js("state.mode==='idle'"))
  assert.ok(uploads > 0)
  await js("$('remove').click(); $('confirm').click()")
  await until(() => js('!state.items.length'))
  await js("$('preferences').click(); $('captureTab').click()")
  assert.equal(await js("$('apiKey').value"), '')
  await js("$('transcriber').value='whisper'; $('transcriber').dispatchEvent(new Event('change'))")
  await js("$('forgetKey').checked=true; document.querySelector('[data-setting=autoNotes]').checked=true")
  await js("$('save').click()")
  await until(() => js("!$('settings').open"))
  assert.equal(store.settings().transcriber, 'whisper')
  assert.equal(fs.existsSync(path.join(home, 'openai-transcription.enc')), false)
  global.fetch = originalFetch
  assert.equal(store.settings().source, 'system')
  assert.equal(store.settings().model, 'gpt-6.2-sol')
  await js(
    "$('settings').close(); $('brief').value='Focus on design'; $('brief').dispatchEvent(new Event('input'))",
  )
  watcher.write('apps us.zoom.xos\n')
  await delay(2700)
  watcher.write('apps us.zoom.xos\n')
  await until(() => bubble.isVisible())
  await shot(bubble, 'offer')
  await mini("$('toggle').click()")
  await until(() => js("state.mode==='recording'"))
  await shot(bubble, 'recording')
  await mini("$('toggle').click()")
  await until(() => js("state.mode==='paused'"))
  assert.match(await js('state.meeting.segments[0].text'), /Friday/i)
  assert.equal(await js('state.meeting.context'), 'Focus on design')
  await js("document.querySelector('[data-tab=transcript]').click()")
  await shot(main, 'transcript')
  await js("$('liveTab').click()")
  await mini("$('askLive').click()")
  await until(() => mini("!$('assistant').hidden"))
  await mini(
    "$('question').value='Remind me to ask about the deadline for the mockup'; $('sendQuestion').click()",
  )
  await until(() => js('state.meeting.reminders.length === 1 && !state.assistant.pending'), 60000)
  assert.equal(await js('state.meeting.exchanges.length'), 1, await js('state.assistant.error'))
  const threadId = await js('state.meeting.codexThreadId')
  if (threads) {
    console.log('Fictional meeting thread', threadId)
    assert.ok(threadId)
    assert.equal(await js("$('openCodex').hidden"), false)
  } else assert.equal(threadId, undefined)
  assert.match(await js('state.meeting.reminders[0].text'), /mockup|Friday/i)
  await shot(bubble, 'live-bubble')
  await shot(main, 'live-main')
  await js("$('question').value='Who did we say will send it?'; $('sendQuestion').click()")
  await until(() => js('state.meeting.exchanges.length === 2 || state.assistant.error'), 60000)
  assert.match(await js('state.meeting.exchanges.at(-1).answer'), /Sam/i)
  await mini("document.querySelector('.pin wa-button').click()")
  await until(() => js('state.meeting.reminders[0].done'))
  await mini("$('askLive').click()")
  await until(() => mini("$('assistant').hidden"))
  await mini("$('toggle').click()")
  await until(() => js("state.mode==='recording'"))
  await js("$('autoReply').click()")
  await until(() => js('state.assistant.auto'))
  await until(() => js('state.meeting.segments.length >= 2'))
  stream.write(questionFrames)
  await until(() => js("state.meeting.exchanges.at(-1)?.kind==='auto' || state.assistant.error"), 30000)
  assert.equal(await js('state.assistant.error'), '')
  assert.equal(await js('state.mode'), 'recording')
  await until(() => mini("!$('assistant').hidden"))
  await shot(bubble, 'auto-reply')
  await mini("$('quickReply').click()")
  await until(() => js("state.meeting.exchanges.at(-1)?.kind==='reply' || state.assistant.error"), 60000)
  assert.equal(await js('state.assistant.error'), '')
  assert.ok(await mini("$('shortcuts').scrollWidth <= $('shortcuts').clientWidth"))
  await mini("document.querySelector('[data-action=question]').click()")
  await until(() => js("state.meeting.exchanges.at(-1)?.kind==='question' || state.assistant.error"), 60000)
  assert.equal(await js('state.assistant.error'), '')
  const suggestion = await js('state.meeting.exchanges.at(-1)')
  assert.match(suggestion.answer, /\?$/)
  assert.ok(suggestion.evidence.length)
  await mini("$('end').click()")
  await until(() => js("state.mode==='idle' && !state.thinking"), 190000)
  const data = await js('state')
  assert.equal(data.meeting.codexThreadId, threadId)
  assert.ok(data.meeting.notes?.actions.length, data.error || 'Missing actions')
  assert.ok(data.meeting.segments.length >= 3)
  assert.equal(data.meeting.exchanges.length, 5)
  assert.equal(data.meeting.reminders[0].done, true)
  if (bubble.isVisible()) {
    assert.equal(await mini('current.notice'), 'Notes ready')
    await mini("$('end').click()")
    await until(() => !bubble.isVisible())
  }
  main.show()
  main.webContents.invalidate()
  assert.equal(
    await js("!$('notes').hidden && $('result').innerText.includes(state.meeting.notes.summary)"),
    true,
  )
  await shot(main, 'notes')
  await js("document.querySelector('.task').click(); $('new').click()")
  await until(() => js('!state.selected'))
  await js("$('list').firstChild.click()")
  await until(() => js('state.meeting?.done.includes(0)'))
  await js("$('remove').click(); $('confirm').click()")
  await until(() => js('!state.items.length'))
  assert.deepEqual(errors, [])
  console.log(
    'Passed: detection, prompt, context, pause, transcription, live reminder, contextual follow-up, resume, automatic reply, manual reply, finish, Codex notes, task persistence, deletion',
  )
}
smoke().then(
  () => app.exit(0),
  (e) => {
    console.error(e)
    app.exit(1)
  },
)
app.on('quit', () => fs.rmSync(home, { force: true, recursive: true }))
