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
const spawn = child.spawn
let watcher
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
    proc.stdout.write(frames)
    proc.stdin.on('finish', () => {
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
  await shot(main, 'settings')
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
  await shot(main, 'transcript')
  await mini("$('toggle').click()")
  await until(() => js("state.mode==='recording'"))
  await mini("$('end').click()")
  await until(() => js("state.mode==='idle' && !state.thinking"), 190000)
  const data = await js('state')
  assert.ok(data.meeting.notes?.actions.length, data.error || 'Missing actions')
  assert.equal(data.meeting.segments.length, 2)
  if (bubble.isVisible()) {
    assert.equal(await mini('current.notice'), 'Notes ready')
    await mini("$('end').click()")
    await until(() => !bubble.isVisible())
  }
  main.show()
  main.webContents.invalidate()
  assert.equal(await js("!$('notes').hidden && $('result').innerText.includes(state.meeting.notes.summary)"), true)
  await shot(main, 'notes')
  await js("document.querySelector('.task input').click(); $('new').click()")
  await until(() => js('!state.selected'))
  await js("$('list').firstChild.click()")
  await until(() => js('state.meeting?.done.includes(0)'))
  await js("$('remove').click(); $('confirm').click()")
  await until(() => js('!state.items.length'))
  assert.deepEqual(errors, [])
  console.log(
    'Passed: detection, prompt, context, pause, transcription, resume, finish, Codex notes, task persistence, deletion',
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
