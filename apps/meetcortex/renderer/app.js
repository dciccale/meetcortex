let state,
  tab = 'notes',
  toastTimer,
  lastNotes
const api = window.meeting
const assistant = setupAssistant(false)
const preferences = setupPreferences()
function toast(message) {
  $('toast').hidden = false
  $('toast').textContent = message
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => {
    $('toast').hidden = true
  }, 3600)
}
async function act(name, data) {
  try {
    return await api.act(name, data)
  } catch (error) {
    toast(error.message.split('Error: ').pop())
  }
}
function node(tag, text = '', cls = '') {
  const element = document.createElement(tag)
  element.className = cls
  element.textContent = text
  return element
}
function dateFor(id) {
  if (!id) return new Date()
  const [, y, m, d, h, minute, s] = id.match(/^session_(\d{4})(\d\d)(\d\d)_(\d\d)(\d\d)(\d\d)/)
  return new Date(+y, +m - 1, +d, +h, +minute, +s)
}
function dateLabel(id, short) {
  return dateFor(id).toLocaleString(
    'en-GB',
    short
      ? { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }
      : { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' },
  )
}
function drawWave() {
  for (let i = 0; i < 111; i++) {
    const x = (i - 55) / 55
    const amplitude =
      0.6 * Math.exp(-65 * (x + 0.38) ** 2) +
      Math.exp(-38 * (x - 0.01) ** 2) +
      0.5 * Math.exp(-60 * (x - 0.4) ** 2)
    const bar = node('span')
    bar.style.height =
      4 + 86 * amplitude * (0.65 + 0.32 * Math.cos(i * 2.4) + 0.13 * Math.sin(i * 0.52)) + 'px'
    bar.style.opacity = 0.15 + (1 - Math.abs(x)) ** 1.4 * 0.85
    $('wave').append(bar)
  }
}
function list() {
  const query = ($('search').value || '').toLowerCase().trim()
  const items = state.items.filter((item) =>
    (item.title + ' ' + dateLabel(item.id)).toLowerCase().includes(query),
  )
  $('list').replaceChildren()
  if (!items.length)
    $('list').append(node('p', query ? 'No matching meetings.' : 'Your meetings will appear here.'))
  for (const item of items) {
    const button = node('wa-button')
    button.classList.toggle('chosen', item.id === state.selected)
    button.disabled = Boolean(state.active)
    button.append(
      node('strong', item.title),
      node(
        'small',
        dateLabel(item.id, true) +
          (item.id === state.active
            ? state.mode === 'paused'
              ? ' · Paused'
              : ' · Live'
            : item.duration > 0
              ? ' · ' + clock(item.duration)
              : ''),
      ),
    )
    button.onclick = () => act('select', item.id)
    $('list').append(button)
  }
}
function clockTick() {
  if (!state?.active) return
  const label = {
    recording: 'Transcribing',
    paused: 'Paused',
    starting: 'Connecting…',
    finishing: 'Finishing…',
    pausing: 'Pausing…',
  }
  $('time').textContent =
    label[state.mode] + '  ·  ' + clock(state.elapsed + (state.started ? Date.now() - state.started : 0))
}
function transcript() {
  const rows = state.meeting?.segments || []
  const section = $('transcript')
  section.replaceChildren()
  if (!rows.length)
    section.append(node('p', state.active ? 'Listening for speech…' : 'No transcript captured.'))
  for (const s of rows.toReversed()) {
    const item = node('div', '', 'utterance')
    item.append(
      node(
        'small',
        s.source ? (s.source === 'mic' ? 'Mic' : 'Mac') + '   ' + clock(s.offset) : 'Part ' + s.number,
      ),
      node('div', s.text),
    )
    section.append(item)
  }
}
function notes() {
  const meeting = state.meeting
  if (!meeting) return
  const { notes, legacy, done } = meeting
  $('generate').replaceChildren(
    icon(state.thinking ? 'x' : 'stars'),
    state.thinking ? 'Cancel' : notes ? 'Refresh notes' : 'Generate notes',
  )
  $('generate').disabled = !state.thinking && !meeting.segments.length
  $('noteError').textContent = state.error
  $('notesTitle').textContent = state.thinking
    ? 'Writing notes…'
    : meeting.live
      ? 'Live notes'
      : 'Meeting notes'
  const result = $('result')
  const signature = JSON.stringify([
    state.selected,
    notes,
    done,
    legacy,
    state.thinking,
    state.active,
    state.settings.autoNotes,
    state.settings.provider,
  ])
  if (
    lastNotes === signature ||
    (result.contains(document.activeElement) && document.activeElement.tagName === 'WA-TEXTAREA')
  )
    return
  lastNotes = signature
  result.replaceChildren()
  if (!notes && !state.thinking && !legacy.length) {
    result.append(
      node(
        'p',
        state.active && state.settings.autoNotes
          ? providerLabel(state.settings.provider) +
              ' will write notes when you finish. Generate a preview any time.'
          : 'Generate a summary, decisions, action items and a follow-up draft with ' +
              providerLabel(state.settings.provider) +
              '.',
      ),
    )
  }
  if (notes) {
    result.append(node('div', notes.summary, 'summary'))
    function bullets(title, values) {
      if (!values.length) return
      const ul = node('ul')
      for (const value of values) ul.append(node('li', value))
      result.append(node('h3', title), ul)
    }
    bullets('Decisions', notes.decisions)
    if (notes.actions.length) result.append(node('h3', 'Next steps'))
    notes.actions.forEach((action, i) => {
      const box = node('wa-checkbox', '', 'task')
      box.checked = done.includes(i)
      box.onchange = () => {
        meeting.done = [...result.querySelectorAll('wa-checkbox')].flatMap((b, n) => (b.checked ? [n] : []))
        act('edit', { id: meeting.id, fields: { done: meeting.done } })
      }
      const body = node('div', action.task)
      const who = [action.owner, action.due].filter(Boolean).join(' · ')
      if (who) body.append(node('small', who))
      box.append(body)
      result.append(box)
      if (action.quote) {
        const details = node('details')
        details.append(node('summary', 'Source'), node('blockquote', action.quote))
        result.append(details)
      }
    })
    bullets(meeting.live ? 'Ask next' : 'Open questions', notes.questions)
    if (notes.followUp) {
      const head = node('div', '', 'row')
      const copy = node('wa-button', 'Copy draft')
      const draft = node('wa-textarea')
      draft.value = notes.followUp
      draft.maxLength = 20000
      draft.oninput = () => act('edit', { id: meeting.id, fields: { followUp: draft.value || '' } })
      draft.rows = 5
      draft.setAttribute('aria-label', 'Follow-up draft')
      copy.onclick = () => copyText(draft.value || '')
      head.append(node('h3', 'Follow-up draft'), copy)
      result.append(head, draft)
    }
  }
  for (const old of legacy) {
    const details = node('details')
    details.append(node('summary', 'Previous meeting analysis'), node('div', old, 'summary'))
    result.append(details)
  }
}
function panels() {
  const isNew = !state.selected
  $('hero').hidden = !isNew
  $('begin').hidden = !isNew
  $('tabs').hidden = isNew
  const pins = state.meeting?.reminders.filter((r) => !r.done).length || 0
  $('liveTab').hidden = !state.active && !state.meeting?.exchanges.length && !state.meeting?.reminders.length
  $('liveTab').textContent = (state.active ? 'Live' : 'Assistant') + (pins ? ' · ' + pins : '')
  $('assistant').hidden = isNew || tab !== 'live'
  const latest = state.meeting?.segments.at(-1)
  $('heard').hidden = tab !== 'live' || !state.active
  $('heard').textContent = latest
    ? (latest.source === 'mic' ? 'Mic' : 'Mac') + ' · ' + clock(latest.offset) + '   ' + latest.text
    : 'Waiting for speech…'
  $('context').hidden = !isNew && tab !== 'context'
  $('personal').hidden = isNew || tab !== 'notes'
  $('notes').hidden = isNew || tab !== 'notes'
  $('transcript').hidden = isNew || tab !== 'transcript'
  $('copy').hidden = tab === 'live' || tab === 'context' || (tab === 'notes' && !state.meeting?.notes)
  document
    .querySelectorAll('[data-tab]')
    .forEach((button) => button.classList.toggle('active', button.dataset.tab === tab))
}
function render(next) {
  const changed = !state || state.selected !== next.selected
  const finished = state?.active && !next.active
  state = next
  const { settings, meeting, active, selected, status, offer, mode } = state
  if (changed || finished) {
    tab = active ? 'live' : 'notes'
    document.querySelector('.scroll').scrollTop = 0
  }
  document.body.classList.toggle('fresh', !selected)
  const fields = meeting || state.draft
  for (const [id, key] of Object.entries({ title: 'title', brief: 'context', jot: 'personal' })) {
    if (changed || document.activeElement !== $(id)) $(id).value = fields[key]
  }
  $('title').placeholder = meeting ? meeting.notes?.title || 'Untitled meeting' : 'New meeting'
  $('date').textContent = dateLabel(selected)
  $('new').disabled = Boolean(active)
  $('remove').hidden = !selected || Boolean(active) || state.thinking
  $('recordbar').hidden = !active
  $('volume').hidden = mode !== 'recording'
  $('pause').replaceChildren(
    icon(mode === 'paused' ? 'play' : 'pause'),
    mode === 'paused' ? 'Resume' : 'Pause',
  )
  $('pause').disabled = !['recording', 'paused'].includes(mode)
  $('stop').disabled = mode === 'finishing'
  const cloud = settings.transcriber === 'openai'
  $('source').replaceChildren(
    icon('sound'),
    { both: 'Mic + Mac audio', mic: 'Microphone', system: 'Mac audio' }[settings.source] +
      '  ·  ' +
      settings.language.toUpperCase() + (cloud ? ' · OpenAI' : ''),
    icon('down'),
  )
  $('source').hidden = Boolean(selected && !active)
  $('openCodex').hidden = $('keepThread').hidden = !meeting?.codexThreadId
  $('openCodex').disabled = !!(state.thinking || state.assistant?.pending)
  $('privacy').textContent =
    (cloud ? 'Audio sent to OpenAI' : 'Local transcription') + '  ·  ' +
    (settings.previews
      ? 'Live ' + providerLabel(settings.provider) + ' notes every 5 min'
      : settings.autoNotes
        ? providerLabel(settings.provider) + ' notes on finish'
        : 'Manual ' + providerLabel(settings.provider) + ' notes')
  $('detect').textContent = state.monitorError
    ? 'Detection unavailable'
    : { off: 'Detection off', ask: 'Detection on', auto: 'Auto-start on' }[settings.detection]
  $('detect').classList.toggle('off', Boolean(state.monitorError) || settings.detection === 'off')
  const banner = $('banner')
  banner.hidden = !(status || offer || state.monitorError)
  banner.replaceChildren(
    node('span', status || (offer ? offer + ' is using the microphone.' : state.monitorError)),
  )
  if (offer && !status) {
    const button = node('wa-button', cloud ? 'Transcribe with OpenAI' : 'Transcribe')
    button.onclick = () => act('start')
    banner.append(button)
  }
  if (status || offer) {
    const close = node('wa-button')
    close.append(icon('x'))
    close.onclick = () => act(status ? 'clear' : 'dismiss')
    banner.append(close)
  }
  list()
  panels()
  assistant.render(state)
  clockTick()
  notes()
  transcript()
}
async function copyText(text) {
  await api.act('copy', { text })
  toast('Copied to clipboard')
}
$('copy').onclick = async () => {
  if (tab === 'notes') {
    await api.act('copy', 'notes')
    toast('Notes copied')
  } else copyText(state.meeting.segments.map((s) => s.text).join('\n'))
}
$('preferences').onclick = () => preferences()
$('openCodex').onclick = () => act('openCodex')
$('source').onclick = () => preferences(true)
$('search').oninput = list
$('remove').onclick = () => $('delete').showModal()
$('confirm').onclick = () => {
  $('delete').close()
  act('delete')
}
document
  .querySelectorAll('.close')
  .forEach((button) => (button.onclick = () => button.closest('dialog').close()))
document.querySelectorAll('[data-tab]').forEach(
  (button) =>
    (button.onclick = () => {
      tab = button.dataset.tab
      panels()
      if (tab === 'transcript') $('transcript').scrollTop = 0
      if (tab === 'live') {
        assistant.showLatest()
        if (state.active) assistant.focus()
      }
      transcript()
    }),
)
for (const [id, key] of Object.entries({ title: 'title', brief: 'context', jot: 'personal' })) {
  $(id).oninput = () => act('edit', { id: state.selected, fields: { [key]: $(id).value || '' } })
}
$('new').onclick = () => {
  act('select', null)
  $('title').focus()
}
$('start').onclick = () => act('start')
$('stop').onclick = () => act('finish')
$('pause').onclick = () => act('pause')
$('generate').onclick = () => act(state.thinking ? 'cancel' : 'notes')
document.onkeydown = (event) => {
  if (!event.metaKey || document.querySelector('dialog[open]')) return
  if (event.key === 'n') $('new').click()
  if (event.key === ',') preferences()
  if (event.key === 'Enter' && !state.selected) act('start')
}
drawWave()
meter($('volume'))
api.onState(render)
act('state').then((data) => {
  if (data) render(data)
})
setInterval(clockTick, 500)
