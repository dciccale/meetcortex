const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-test-'))
process.env.MEETCORTEX_HOME = home
test.after(() => fs.rmSync(home, { recursive: true, force: true }))
const store = require('../lib/sessions')
const { identify, detector } = require('../lib/detection')
const { prompt, parseNotes, analyze } = require('../lib/notes')
const { Utterance, wav } = require('../lib/whisper')

test('ask first, use Sol medium Fast and preserve old preferences', () => {
  fs.writeFileSync(path.join(home, 'settings.json'), '{"language":"en","captureId":"2"}')
  const s = store.settings()
  assert.equal(s.language, 'en')
  assert.equal(s.detection, 'ask')
  assert.equal(s.model, 'gpt-6.2-sol')
  assert.equal(s.effort, 'medium')
  assert.equal(s.fast, true)
  store.saveSettings({ ...s, source: 'mic', autoNotes: false })
  assert.equal(store.settings().captureId, '2')
  assert.throws(() => store.saveSettings({ ...s, source: 'bad' }))
})
test('recognizes conferencing and browser helpers, never itself', () => {
  assert.equal(identify(['com.google.Chrome.helper', 'us.zoom.xos']), 'Zoom')
  assert.equal(identify(['com.google.Chrome.helper']), 'Chrome')
  assert.equal(identify(['com.dciccale.meetcortex', 'com.apple.Music']), '')
})
test('ignore transients, allow short mutes and emit one call end', () => {
  const events = []
  const check = detector((name) => events.push(name))
  const teams = ['com.microsoft.teams2']
  check(teams, 0)
  check([], 200)
  check(teams, 500)
  check(teams, 3500)
  check([], 4000)
  check(teams, 12000)
  check([], 16000)
  check([], 45999)
  assert.deepEqual(events, ['Teams'])
  check([], 46000)
  check([], 60000)
  assert.deepEqual(events, ['Teams', ''])
})
test('local session IDs cannot traverse folders or follow symlinks', () => {
  const id = store.create()
  assert.throws(() => store.remove('../'))
  const fake = 'session_20000101_010101'
  fs.symlinkSync(home, path.join(home, 'meeting-sessions', fake))
  assert.throws(() => store.remove(fake))
  assert.equal(store.list().length, 1)
  store.remove(id)
  assert.equal(store.current(), null)
})
test('legacy notes remain readable but are excluded from Codex input', () => {
  const id = store.create()
  const file = (name) => path.join(store.folder(id), name)
  fs.writeFileSync(file('segment_counter'), '1')
  fs.writeFileSync(file('segment_1.txt'), 'Meeting transcript')
  fs.writeFileSync(file('claude_response_1.txt'), 'old answer')
  fs.writeFileSync(file('system_prompt.txt'), 'old instructions')
  const meeting = store.load(id)
  assert.deepEqual(meeting.legacy, ['old answer'])
  assert.doesNotMatch(prompt(store.noteInput(meeting)), /old answer|old instructions/)
})
test('meetings have independent context and ordered timestamps', () => {
  const a = store.create({ context: 'Roadmap' })
  const b = store.create()
  assert.notEqual(a, b)
  store.append(a, 'later', 'mic', 4400)
  store.append(a, 'first', 'system', 200)
  store.edit(a, { personal: 'ask about dates' })
  assert.equal(store.load(b).context, '')
  const data = store.noteInput(store.load(a), true)
  assert.equal(data.context, 'Roadmap')
  assert.equal(data.personal, 'ask about dates')
  assert.match(data.transcript, /first\nmic \| later/)
  assert.match(prompt(data), /ongoing/)
})
test('completed tasks and edited follow-up survive reopening and export', () => {
  const id = store.create()
  const notes = {
    title: 'Plan',
    summary: 'Summary',
    decisions: [],
    actions: [{ task: 'Send', owner: 'T', due: '', quote: 'send' }],
    questions: [],
    followUp: 'Hello',
  }
  store.saveNotes(id, notes, false)
  store.edit(id, { done: [0], followUp: 'Updated' })
  assert.match(fs.readFileSync(path.join(store.folder(id), 'notes.md'), 'utf8'), /\[x\] Send[^]*Updated/)
  assert.equal(store.load(id).notes.followUp, 'Updated')
  store.saveNotes(id, notes, false)
  assert.deepEqual(store.load(id).done, [0])
  assert.deepEqual(parseNotes(JSON.stringify(notes)), notes)
  assert.throws(() => parseNotes('{"summary":"no"}'))
  assert.throws(() => analyze({ transcript: ' ' }))
})
test('ignore silence, cut on a gap, flush the last phrase exactly once', () => {
  const out = []
  const pipeline = new Utterance((pcm) => out.push(pcm))
  const speech = Buffer.alloc(3200, 5)
  const quiet = Buffer.alloc(3200)
  for (let i = 0; i < 160; i++) pipeline.push(quiet)
  assert.equal(out.length, 0)
  for (let i = 0; i < 20; i++) pipeline.push(speech)
  for (let i = 0; i < 6; i++) pipeline.push(quiet)
  assert.equal(out.length, 1)
  for (let i = 0; i < 4; i++) pipeline.push(speech)
  pipeline.flush()
  pipeline.flush()
  assert.equal(out.length, 2)
  const encoded = wav(out[0])
  assert.equal(encoded.readUInt32LE(24), 16000)
  assert.equal(encoded.readUInt32LE(40), out[0].length)
})

test('provider changes preserve legacy Codex settings and keep Claude choices separate', () => {
  const original = store.settings()
  assert.equal(original.provider, 'codex')
  const claude = { model: 'opus', effort: 'max', fast: true }
  store.saveSettings({ ...original, provider: 'claude', claude })
  const saved = store.settings()
  assert.deepEqual(saved.claude, claude)
  assert.equal(saved.model, original.model)
  assert.equal(saved.provider, 'claude')
  assert.throws(() => store.saveSettings({ ...saved, provider: 'unknown' }))
  assert.throws(() => store.saveSettings({ ...saved, claude: { ...claude, model: '--help' } }))
  store.saveSettings({ ...saved, provider: 'codex' })
  assert.deepEqual(store.settings().claude, claude)
})

test('clean short audio segments without erasing ordinary repetition or surrounding speech', () => {
  const { cleanSegment } = require('../lib/transcript')
  assert.equal(cleanSegment('[BLANK_AUDIO] (sighs) [typing]'), '')
  assert.equal(cleanSegment('I was just like, I was just like, oh no!'), 'I was just like, I was just like, oh no!')
  assert.equal(cleanSegment('Well, ' + 'I was just like, '.repeat(45) + 'I'), 'Well, I was just like,')
  assert.equal(cleanSegment('So ' + 'very '.repeat(24) + 'good.'), 'So very good.')
  assert.equal(cleanSegment('I know.\nI know. And then?'), 'I know. I know. And then?')
})

test('old settings default to Whisper and never store a submitted transcription key', () => {
  const file = path.join(home, 'settings.json')
  fs.writeFileSync(file, '{"language":"en"}')
  assert.equal(store.settings().transcriber, 'whisper')
  assert.throws(() => store.saveSettings({ ...store.settings(), transcriber: 'unknown' }))
  store.saveSettings({ ...store.settings(), transcriber: 'openai', apiKey: 'fixture-only' })
  assert.equal(store.settings().transcriber, 'openai')
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /apiKey|fixture-only/)
})

test('OpenAI key storage fails closed and never overwrites a working key on encryption failure', async () => {
  const { transcriptionKey } = require('../lib/openai')
  const storage = {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async () => Buffer.from('protected'),
    decryptStringAsync: async () => ({ result: 'fixture-only' }),
  }
  const key = transcriptionKey(home, storage)
  await assert.rejects(key.read(), /Enter an OpenAI API key/)
  await assert.rejects(key.save('bad key'), /without spaces/)
  await key.save('fixture-only')
  assert.equal(await key.read(), 'fixture-only')
  storage.isAsyncEncryptionAvailable = async () => false
  await assert.rejects(key.save('replacement'), /Keychain/)
  const file = path.join(home, 'openai-transcription.enc')
  assert.equal(fs.readFileSync(file, 'utf8'), 'protected')
  assert.equal(fs.statSync(file).mode & 0o777, 0o600)
  storage.decryptStringAsync = async () => { throw Error('private data') }
  await assert.rejects(key.read(), /Could not unlock/)
  key.remove()
  assert.equal(key.exists(), false)
})

test('OpenAI sends a WAV clip and optional language hint with no meeting text', async (t) => {
  const { transcribeOpenAI } = require('../lib/openai')
  const audio = wav(Buffer.alloc(32000))
  const send = t.mock.method(global, 'fetch', async () => Response.json({ text: 'Testing.' }))
  for (const language of ['auto', 'en']) {
    assert.equal(await transcribeOpenAI(audio, language, 'fixture-only'), 'Testing.')
    const [url, options] = send.mock.calls.at(-1).arguments
    assert.equal(url, 'https://api.openai.com/v1/audio/transcriptions')
    assert.equal(options.method, 'POST')
    assert.equal(options.redirect, 'error')
    assert.equal(options.headers.Authorization, 'Bearer fixture-only')
    const form = options.body
    assert.deepEqual([...form.keys()], language === 'auto' ? ['model', 'file'] : ['model', 'file', 'languages[]'])
    assert.equal(form.get('model'), 'gpt-transcribe')
    assert.equal(form.get('languages[]'), language === 'auto' ? null : language)
    assert.equal(form.get('file').type, 'audio/wav')
    assert.deepEqual(Buffer.from(await form.get('file').arrayBuffer()), audio)
  }
})

test('OpenAI errors never expose API keys, audio or response content', async (t) => {
  const { transcribeOpenAI } = require('../lib/openai')
  const { capture } = require('../lib/whisper')
  assert.throws(() => capture({ transcriber: 'openai' }, {}), /API key/)
  const send = t.mock.method(global, 'fetch', async () => { throw Error('private data') })
  const run = () => transcribeOpenAI(Buffer.alloc(0), 'auto', 'fixture-only')
  await assert.rejects(run, /Could not reach OpenAI/)
  for (const status of [200, 401, 403, 429, 500]) {
    send.mock.mockImplementation(async () => new Response('private data', { status }))
    await assert.rejects(run, (error) => {
      assert.doesNotMatch(error.message, /private data|fixture-only/)
      assert.match(error.message, /OpenAI/)
      return true
    })
  }
})
