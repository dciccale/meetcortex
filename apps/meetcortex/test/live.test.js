const test = require('node:test')
const assert = require('node:assert/strict')
const { setImmediate: tick } = require('node:timers/promises')
const { assist, contextFor, parseAnswer, prompt, isQuestion, isReminder } = require('../lib/assist')
const { LiveSession } = require('../lib/live')

function meeting() {
  return {
    id: 'sample',
    title: 'Marketing',
    context: 'Review paid acquisition',
    personal: 'Ask about tracking',
    segments: [{ text: 'Spend doubled. Orders grew 10%.', number: 1, source: 'system', offset: 3000 }],
    reminders: [],
    exchanges: [],
  }
}

function session(answer, source = 'both') {
  const data = meeting()
  const store = {
    load: () => structuredClone(data),
    update: (_, value) => Object.assign(data, structuredClone(value)),
    settings: () => ({ provider: 'codex' }),
  }
  const live = new LiveSession({ id: data.id, source, store, answer, refresh() {}, flush() {} })
  return { live, data }
}

const result = { answer: 'Check attribution before spending more.', reminder: '', evidence: [] }

test('live requests use the current brief, personal notes, speech, reminders and recent chat only', () => {
  const data = meeting()
  data.notes = { summary: 'Exclude generated notes' }
  data.legacy = ['Exclude old Claude content']
  data.exchanges = Array.from({ length: 10 }, (_, i) => ({
    kind: 'ask',
    question: 'Option ' + i,
    answer: 'Test ' + i,
  }))
  data.reminders = [
    { done: true, text: 'Already asked' },
    { done: false, text: 'Check the window' },
  ]
  const input = contextFor(data, 'ask', 'How about that last one?')
  assert.equal(input.recent.length, 8)
  const text = prompt(input)
  for (const included of [
    data.title,
    data.context,
    data.personal,
    data.segments[0].text,
    'Test 9',
    'Check the window',
    'How about that last one?',
  ])
    assert.ok(text.includes(included))
  assert.doesNotMatch(text, /Exclude|Test 0|Already asked/)
  assert.match(prompt(contextFor(data, 'ideas', '')), /exactly three/)
  assert.match(prompt(contextFor(data, 'challenge', '')), /counterpoint/)
})

test('live shortcuts require a quote from recent speech even when the brief suggests a different topic', () => {
  const data = meeting()
  data.segments.push(
    ...Array.from({ length: 11 }, (_, i) => ({ number: i + 2, text: 'Moving on.' })),
    { number: 13, source: 'system', offset: 75000, text: '[Music] Their team contacted me right away.' },
    ...Array.from({ length: 15 }, (_, i) => ({ number: i + 14, text: '[BLANK_AUDIO] (sighs)' })),
  )
  for (const kind of ['question', 'challenge', 'reply', 'ideas']) {
    const input = contextFor(data, kind, '')
    assert.equal(input.partial, false)
    assert.equal(input.transcript.at(-1).number, 13)
    assert.deepEqual(input.recentSpeech, data.segments.slice(1, 13).map((s) => s.number))
    for (const evidence of [
      [],
      [{ segment: 1, quote: 'Spend doubled.' }],
      [{ segment: 13, quote: 'Paid acquisition' }],
      [{ segment: 13, quote: '[Music]' }],
      [{ segment: 14, quote: '[BLANK_AUDIO]' }],
    ]) {
      assert.throws(() => parseAnswer({ ...result, evidence }, input, data.segments), /recent speech/)
    }
    const quote = 'Their team contacted me right away.'
    const response = { ...result, answer: 'What did they say?', evidence: [{ segment: 13, quote }] }
    assert.deepEqual(parseAnswer(response, input, data.segments).evidence, [
      { quote, source: 'system', offset: 75000 },
    ])
  }
})

test('no speech prevents shortcut requests but allows explicit questions about the brief', async () => {
  const data = meeting()
  data.segments = [{ number: 1, text: '[typing] [BLANK_AUDIO] (sighs)' }]
  await assert.rejects(assist(data, 'question', ''), /No speech yet/)
  for (const text of ['make a question', 'What should I ask next?', 'Dame una pregunta'])
    await assert.rejects(assist(data, 'ask', text), /No speech yet/)
  assert.equal(contextFor(data, 'ask', 'Suggest a question about my brief').kind, 'ask')
  const input = contextFor(data, 'ask', 'What is in my brief?')
  assert.equal(parseAnswer({ ...result, answer: data.context }, input, data.segments).answer, data.context)
})

test('an automatic suggestion without a matching quote is quietly skipped', () => {
  const data = meeting()
  const input = contextFor(data, 'auto', 'Anything else?')
  assert.equal(parseAnswer(result, input, data.segments).answer, '')
})

test('retain relevant old speech and validate quotes against their exact segments', () => {
  const data = meeting()
  data.segments.push(...Array.from({ length: 100 }, (_, i) => ({ number: i + 2, text: 'x'.repeat(1000) })))
  const input = contextFor(data, 'ask', 'Where did orders grow?')
  assert.equal(input.partial, true)
  assert.equal(input.transcript.at(-1).number, 101)
  assert.equal(input.transcript[0].number, 1)
  const response = parseAnswer(
    {
      ...result,
      evidence: [
        { segment: 1, quote: 'Orders grew 10%.' },
        { segment: 2, quote: 'Orders grew 10%.' },
        { segment: 1, quote: 'made up' },
      ],
    },
    input,
    data.segments,
  )
  assert.deepEqual(response.evidence, [{ source: 'system', offset: 3000, quote: 'Orders grew 10%.' }])
  assert.throws(() => parseAnswer({}, input, data.segments))
})

test('pin immediately, keep the same reminder when the answer comes back, respect Asked', async () => {
  const { live, data } = session(async () => ({ ...result, reminder: 'Has the attribution window changed?' }))
  live.ask({ kind: 'ask', question: 'Remind me to ask about that attribution campaign' })
  assert.match(data.reminders[0].text, /campaign/)
  live.mark(data.reminders[0].id, true)
  await tick()
  assert.equal(data.reminders.length, 1)
  assert.equal(data.reminders[0].text, 'Has the attribution window changed?')
  assert.equal(data.reminders[0].done, true)
  assert.equal(data.exchanges.length, 1)
  assert.ok(isReminder('Recuérdame preguntar por el presupuesto'))
})

test('a provider failure preserves a typed reminder and a later request can succeed', async () => {
  const { live, data } = session(async () => {
    throw Error('offline')
  })
  live.ask({ kind: 'ask', question: 'Remind me to ask about that campaign' })
  await tick()
  assert.equal(data.reminders.length, 1)
  assert.match(live.error, /offline/)
  live.answer = async () => result
  live.ask({ kind: 'ideas' })
  await tick()
  assert.equal(data.exchanges[0].kind, 'ideas')
  assert.equal(live.error, '')
})

test('automatic replies are opt-in, use the right channel and rate limit nearby questions', async () => {
  assert.equal(isQuestion('¿Qué opinas?'), true)
  assert.equal(isQuestion('What should we do'), true)
  const { live, data } = session(async () => result)
  live.onSpeech('How is that possible?', 'system')
  assert.equal(live.job, null)
  live.setAuto(true)
  live.onSpeech('Should we change it?', 'mic')
  live.onSpeech('We can increase spend.', 'system')
  assert.equal(live.job, null)
  live.onSpeech('What should we change?', 'system')
  await tick()
  assert.equal(data.exchanges[0].kind, 'auto')
  assert.equal(live.expanded, true)
  live.onSpeech('What about paid social?', 'system')
  await tick()
  assert.equal(data.exchanges.length, 1)
  const mic = session(async () => result, 'mic')
  mic.live.setAuto(true)
  mic.live.onSpeech('Where are we?', 'mic')
  await tick()
  assert.equal(mic.data.exchanges.length, 1)
})

test('manual requests preempt automatic ones, flush current speech and discard late results', async () => {
  const pending = Promise.withResolvers()
  const { live, data } = session((meeting, kind) =>
    kind === 'auto' ? pending.promise : Promise.resolve({ ...result, answer: meeting.segments.at(-1).text }),
  )
  live.setAuto(true)
  live.onSpeech('What should we change?', 'system')
  live.flush = async () => data.segments.push({ number: 2, source: 'mic', text: 'Latest words' })
  live.ask({ kind: 'reply' })
  await tick()
  pending.resolve(result)
  await tick()
  assert.deepEqual(
    data.exchanges.map((x) => x.answer),
    ['Latest words'],
  )
  live.ask({ kind: 'ask', question: 'Clarify that' })
  live.cancel()
  await tick()
  assert.equal(data.exchanges.length, 1)
  assert.equal(live.job, null)
})

test('enabling auto replies listens immediately after a manual request', async () => {
  const { live, data } = session(async () => result)
  live.ask({ kind: 'reply' })
  await tick()
  live.setAuto(true)
  live.onSpeech('How could we test that?', 'system')
  await tick()
  assert.deepEqual(
    data.exchanges.map((x) => x.kind),
    ['reply', 'auto'],
  )
})
