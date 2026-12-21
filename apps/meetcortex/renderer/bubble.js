let current
const assistant = setupAssistant(true)
meter($('bars'))
const act = (name) => window.meeting.act(name).catch(() => window.meeting.act('open'))
function tick() {
  if (!current) return
  const { mode, elapsed, started, offer, transcriber } = current
  const service = transcriber === 'openai' ? 'OpenAI' : 'Whisper'
  $('detail').textContent = current.notice
    ? 'Open MeetCortex'
    : offer
      ? 'Start with ' + service
      : clock(elapsed + (started ? Date.now() - started : 0)) + (mode === 'recording' ? '  ·  ' + service : '')
}
function render(state) {
  current = state
  const { mode, offer, notice } = state
  $('toggle').hidden = Boolean(notice)
  const available = !!state.assistant && ['recording', 'paused'].includes(mode)
  const expanded = available && state.assistant.expanded
  const pins = state.reminders?.filter((r) => !r.done).length || 0
  $('askLive').hidden = $('quickReply').hidden = !available
  $('askLive').textContent = expanded ? 'Hide' : pins ? 'Ask · ' + pins : 'Ask'
  $('quickReply').disabled = !!state.assistant?.pending && state.assistant.pending !== 'auto'
  $('assistant').hidden = !expanded
  assistant.render(state)
  const paused = mode === 'paused'
  $('label').textContent =
    notice ||
    offer ||
    {
      recording: 'Transcribing',
      paused: 'Paused',
      starting: 'Connecting…',
      finishing: 'Finishing…',
      pausing: 'Pausing…',
    }[mode]
  $('toggle').replaceChildren(offer ? 'Start' : icon(paused ? 'play' : 'pause'))
  $('toggle').title = offer ? 'Start transcription' : paused ? 'Resume' : 'Pause'
  $('toggle').disabled = !offer && !['recording', 'paused'].includes(mode)
  $('end').replaceChildren(icon(offer || notice ? 'x' : 'stop'))
  $('end').title = offer || notice ? 'Dismiss' : 'Finish meeting'
  $('toggle').setAttribute('aria-label', $('toggle').title)
  $('end').setAttribute('aria-label', $('end').title)
  $('end').disabled = mode === 'finishing'
  $('pill').classList.toggle('ask', Boolean(offer || notice))
  tick()
}
$('toggle').onclick = () => act(current.offer ? 'start' : 'pause')
$('end').onclick = () => act(current.offer || current.notice ? 'dismiss' : 'finish')
$('askLive').onclick = async () => {
  const opening = !current.assistant.expanded
  await assistant.send('expand', { value: opening })
  if (opening) {
    assistant.showLatest()
    assistant.focus()
  }
}
$('quickReply').onclick = () => assistant.ask('reply')
document.onkeydown = (e) => {
  if (e.key === 'Escape' && current.assistant?.expanded) assistant.send('expand', { value: false })
}
$('open').onclick = () => act('open')
window.meeting.onState(render)
window.meeting.act('state').then(render)
setInterval(tick, 500)
