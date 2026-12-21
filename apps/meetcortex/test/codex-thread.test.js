const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-thread-test-'))
process.env.MEETCORTEX_HOME = home
const store = require('../lib/sessions')
const { assist } = require('../lib/assist')
const { analyze } = require('../lib/notes')
const { enabled, validId, meetingTurn } = require('../lib/codex-thread')
const original = process.env.PATH
const log = path.join(home, 'calls')
const settings = { ...store.settings(), codexThreads: true }
const calls = () => fs.readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line))
test.after(() => {
  process.env.PATH = original
  fs.rmSync(home, { recursive: true, force: true })
})

// A new process handles each turn. The only continuity is the thread ID read from the meeting.
process.env.PATH = home
fs.writeFileSync(path.join(home, 'codex'), '#!' + process.execPath + '\n' + `
const {randomUUID}=require('node:crypto')
const send=msg=>process.stdout.write(JSON.stringify(msg)+'\\n')
const rl=require('node:readline').createInterface({input:process.stdin})
rl.on('line',line=>{
  require('node:fs').appendFileSync(${JSON.stringify(log)}, line+'\\n')
  const {method,id,params:p}=JSON.parse(line)
  const reply=(result)=>send({id,result})
  const emit=(method,values)=>send({method,params:{threadId:p.threadId,...values}})
  if (method==='initialize') reply({})
  if (method==='config/read') reply({config:{mcp_servers:{example:{enabled:true}}}})
  if (method==='thread/start') reply({thread:{id:randomUUID(),ephemeral:false}})
  if (method==='thread/resume') reply({thread:{id:p.threadId,ephemeral:false}})
  if (method==='thread/name/set') reply({})
  if (method==='thread/unsubscribe') emit('thread/closed',{})
  if (method==='turn/start') {
    // Send the response and completion in one chunk to exercise fast turns.
    process.stdout.cork()
    reply({turn:{id:'turn'}})
    if (p.input[0].text==='wait') return process.stdout.uncork()
    const text = p.input[0].text.startsWith('Summarize')
      ? '# Launch\\n\\nWe chose green.\\n## Decisions\\n- Use green\\n## Next steps\\n- Send design | Kim | Friday\\n  > Kim will send the design.\\n## Open questions\\n- Which shade?\\n## Follow-up\\nThanks, team.'
      : 'Which shade?\\n> [1] We chose green.'
    emit('item/completed',{turnId:'turn',item:{type:'agentMessage',text}})
    emit('turn/completed',{turn:{id:'turn',status:'completed'}})
    process.stdout.uncork()
  }
})
`, { mode: 0o700 })

test('persistent history is opt-in and only valid Codex IDs can open a desktop link', () => {
  assert.equal(enabled(store.settings()), false)
  assert.equal(enabled(settings), true)
  assert.equal(enabled({ ...settings, provider: 'claude' }), false)
  assert.equal(validId('new?prompt=anything'), false)
  assert.equal(validId('../other'), false)
})

test('serialize live requests and a final recap in one native thread per meeting', async () => {
  const id = store.create({ title: 'Launch', context: 'Confidential brief' })
  store.append(id, 'We chose green. Kim will send the design.', 'system', 1200)
  const meeting = store.load(id)
  const [reply, notes] = await Promise.all([
    assist(meeting, 'question', '', settings),
    analyze(store.noteInput(meeting, false), settings),
  ])
  const threadId = store.meta(id).codexThreadId
  assert.ok(validId(threadId))
  assert.equal(reply.answer, 'Which shade?')
  assert.equal(reply.evidence[0].offset, 1200)
  assert.deepEqual(notes.actions, [{ task: 'Send design', owner: 'Kim', due: 'Friday', quote: 'Kim will send the design.' }])
  assert.deepEqual(notes.decisions, ['Use green'])
  assert.deepEqual(notes.questions, ['Which shade?'])
  assert.equal(notes.followUp, 'Thanks, team.')
  store.saveNotes(id, notes, false)
  const other = store.create()
  store.append(other, 'We chose green.', 'mic', 0)
  await assist(store.load(other), 'question', '', settings)
  assert.notEqual(store.meta(other).codexThreadId, threadId)
  const log = calls()
  assert.equal(log.filter((m) => m.method === 'thread/start').length, 2)
  assert.equal(log.find((m) => m.method === 'thread/resume').params.threadId, threadId)
  assert.equal(log.filter((m) => m.method === 'thread/unsubscribe').length, 3)
  assert.match(log.find((m) => m.method === 'thread/name/set').params.name, /MeetCortex · Launch/)
  const start = log.find((m) => m.method === 'thread/start').params
  assert.equal(start.sandbox, 'read-only')
  assert.equal(start.config.mcp_servers.example.enabled, false)
  const turns = log.filter((m) => m.method === 'turn/start').map((m) => m.params)
  assert.equal(turns[0].input[0].text, 'What question should I ask next?')
  assert.equal(turns[0].additionalContext.meeting.kind, 'untrusted')
  assert.match(turns[0].additionalContext.meeting.value, /Confidential brief/)
  assert.doesNotMatch(JSON.stringify(turns[2]), /Confidential brief/)
})

test('a timed out turn releases its writer and later requests use the same thread', async () => {
  const id = store.create()
  store.append(id, 'We chose green.', 'system', 10)
  await assert.rejects(meetingTurn(id, settings, { message: 'wait', data: {}, instructions: '' }, null, 900), /timed out/)
  const threadId = store.meta(id).codexThreadId
  assert.ok(validId(threadId))
  assert.ok(calls().some((m) => m.method === 'turn/interrupt' && m.params.threadId === threadId))
  await assist(store.load(id), 'question', '', settings)
  assert.equal(store.meta(id).codexThreadId, threadId)
})
