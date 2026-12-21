const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')

const { providers, efforts, validModel } = require('./providers')

const ROOT = process.env.MEETCORTEX_HOME || path.resolve(__dirname, '../../..')
const dir = path.join(ROOT, 'meeting-sessions')
const settingsFile = path.join(ROOT, 'settings.json')
const idPattern = /^session_\d{8}_\d{6}(?:_[a-f0-9]+)?$/
const defaults = {
  transcriber: 'whisper',
  language: 'es',
  source: 'both',
  detection: 'ask',
  autoFinish: true,
  autoNotes: true,
  previews: false,
  provider: 'codex',
  codexThreads: false,
  claude: { model: 'sonnet', effort: '', fast: false },
  model: 'gpt-6.2-sol',
  effort: 'medium',
  fast: true,
}
function read(file, fallback = '') {
  try {
    return fs.readFileSync(file, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return fallback
    throw error
  }
}
function atomic(file, value) {
  const temp = file + '.' + randomUUID()
  fs.writeFileSync(temp, value, { mode: 0o600 })
  fs.renameSync(temp, file)
}
function validate(settings) {
  if (
    !['whisper', 'openai'].includes(settings.transcriber) ||
    !['ask', 'auto', 'off'].includes(settings.detection) ||
    !['mic', 'both', 'system'].includes(settings.source) ||
    !providers.includes(settings.provider) ||
    ![settings, settings.claude].every(
      (profile) =>
        profile &&
        validModel(profile.model) &&
        (profile.effort === '' || efforts.includes(profile.effort)) &&
        typeof profile.fast === 'boolean',
    ) ||
    !/^[a-z]{2,3}$|^auto$/.test(settings.language) ||
    ![settings.previews, settings.autoNotes, settings.autoFinish, settings.codexThreads].every(
      (x) => typeof x === 'boolean',
    )
  ) {
    throw Error('Check the model, language and recording preferences.')
  }
  return settings
}
function settings() {
  return validate({ ...defaults, claude: { ...defaults.claude }, ...JSON.parse(read(settingsFile, '{}')) })
}
function saveSettings(value) {
  const next = settings()
  for (const key of Object.keys(defaults)) next[key] = value[key]
  atomic(settingsFile, JSON.stringify(validate(next), null, 2))
}
function folder(id) {
  if (typeof id !== 'string' || !idPattern.test(id)) throw Error('Invalid meeting ID.')
  const target = path.join(dir, id)
  if (!fs.lstatSync(target).isDirectory()) throw Error('Invalid meeting directory.')
  return target
}
function current() {
  try {
    return path.basename(fs.readlinkSync(path.join(dir, '.current')))
  } catch {
    return null
  }
}
function select(id) {
  const target = folder(id)
  const temp = path.join(dir, '.current-' + randomUUID())
  fs.symlinkSync(target, temp)
  fs.renameSync(temp, path.join(dir, '.current'))
}
function create(fields = {}) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const now = new Date()
  const date = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString()
  const base = 'session_' + date.slice(0, 19).replace(/[-:]/g, '').replace('T', '_')
  const id = fs.existsSync(path.join(dir, base)) ? base + '_' + randomUUID().slice(0, 6) : base
  const root = path.join(dir, id)
  fs.mkdirSync(root, { mode: 0o700 })
  atomic(path.join(root, 'segment_counter'), '0')
  atomic(path.join(root, 'full_log.md'), '# Meeting · ' + date.slice(0, 16).replace('T', ' ') + '\n\n')
  edit(id, fields)
  select(id)
  return id
}
function meta(id) {
  const root = folder(id)
  return {
    id,
    title: '',
    context: '',
    personal: '',
    done: [],
    exchanges: [],
    reminders: [],
    notes: null,
    duration: 0,
    ...JSON.parse(read(path.join(root, 'meeting.json'), '{}')),
    count: Number(read(path.join(root, 'segment_counter'))) || 0,
  }
}
function update(id, fields) {
  const { count, ...data } = { ...meta(id), ...fields }
  atomic(path.join(folder(id), 'meeting.json'), JSON.stringify(data, null, 2))
}
function edit(id, values) {
  const fields = {}
  for (const key of ['title', 'context', 'personal']) {
    if (typeof values[key] === 'string') fields[key] = values[key].slice(0, key === 'title' ? 120 : 20000)
  }
  if (Array.isArray(values.done)) fields.done = values.done.filter(Number.isInteger)
  if (typeof values.followUp === 'string') {
    const { notes } = meta(id)
    if (notes) fields.notes = { ...notes, followUp: values.followUp.slice(0, 20000) }
  }
  update(id, fields)
  if (fields.done || fields.notes) {
    const { notes, done } = meta(id)
    if (notes) atomic(path.join(folder(id), 'notes.md'), markdown(notes, done))
  }
}
function list() {
  if (!fs.existsSync(dir)) return []
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && idPattern.test(d.name))
    .map((d) => {
      const { id, title, notes, count, duration } = meta(d.name)
      return { id, title: title || notes?.title || 'Untitled meeting', count, duration }
    })
    .sort((a, b) => b.id.localeCompare(a.id))
}
function load(id) {
  const data = meta(id)
  const root = folder(id)
  const segments = [],
    legacy = []
  for (let i = 1; i <= data.count; i++) {
    const file = path.join(root, 'segment_' + i + '.txt')
    const text = read(file).trim()
    if (text)
      segments.push({ number: i, text, ...JSON.parse(read(path.join(root, 'segment_' + i + '.json'), '{}')) })
    const old = read(path.join(root, 'claude_response_' + i + '.txt')).trim()
    if (old) legacy.push(old)
  }
  if (segments.every((s) => Number.isFinite(s.offset))) segments.sort((a, b) => a.offset - b.offset)
  return { ...data, segments, legacy }
}
function append(id, text, source, offset) {
  const root = folder(id)
  const number = meta(id).count + 1
  const base = path.join(root, 'segment_' + number)
  atomic(base + '.txt', text)
  atomic(base + '.json', JSON.stringify({ source, offset }))
  atomic(path.join(root, 'segment_counter'), String(number))
  fs.appendFileSync(
    path.join(root, 'full_log.md'),
    '## ' + source + ' · ' + Math.floor(offset / 1000) + 's\n\n' + text + '\n\n',
  )
}
function remove(id) {
  const root = folder(id)
  if (current() === id) fs.unlinkSync(path.join(dir, '.current'))
  fs.rmSync(root, { recursive: true })
}
function noteInput(meeting, live) {
  const { context, personal, title, segments } = meeting
  const transcript = segments.map((s) => (s.source || 'Audio') + ' | ' + s.text).join('\n')
  return { id: meeting.id, context: [title, context].filter(Boolean).join('\n'), personal, transcript, live }
}
function markdown(notes, done = []) {
  const lines = ['# ' + notes.title, notes.summary]
  for (const [heading, rows] of [
    ['Decisions', notes.decisions],
    [
      'Next steps',
      notes.actions.map(
        (a, i) => (done.includes(i) ? '[x] ' : '[ ] ') + [a.task, a.owner, a.due].filter(Boolean).join(' · '),
      ),
    ],
    ['Open questions', notes.questions],
  ]) {
    if (rows.length) lines.push('## ' + heading + '\n' + rows.map((row) => '- ' + row).join('\n'))
  }
  if (notes.followUp) lines.push('## Follow-up\n' + notes.followUp)
  return lines.join('\n\n')
}
function saveNotes(id, notes, live) {
  const previous = meta(id)
  const complete = previous.done.map((i) => previous.notes?.actions[i]?.task)
  const done = notes.actions.flatMap((a, i) => (complete.includes(a.task) ? [i] : []))
  update(id, { notes, done, live, notesAt: previous.count })
  atomic(path.join(folder(id), 'notes.md'), markdown(notes, done))
}
module.exports = {
  ROOT,
  settings,
  saveSettings,
  create,
  select,
  folder,
  load,
  list,
  current,
  edit,
  update,
  meta,
  append,
  remove,
  noteInput,
  markdown,
  saveNotes,
}
