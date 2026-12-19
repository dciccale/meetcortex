let current
meter($('bars'))
const act = (name) => window.meeting.act(name).catch(() => window.meeting.act('open'))
function tick() {
  if (!current) return
  const { mode, elapsed, started, offer } = current
  $('detail').textContent = current.notice
    ? 'Open MeetCortex'
    : offer
      ? 'Microphone in use'
      : clock(elapsed + (started ? Date.now() - started : 0)) + (mode === 'recording' ? '  ·  Whisper' : '')
}
function render(state) {
  current = state
  const { mode, offer, notice } = state
  $('toggle').hidden = Boolean(notice)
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
  $('end').disabled = mode === 'finishing'
  $('pill').classList.toggle('ask', Boolean(offer || notice))
  tick()
}
$('toggle').onclick = () => act(current.offer ? 'start' : 'pause')
$('end').onclick = () => act(current.offer || current.notice ? 'dismiss' : 'finish')
$('open').onclick = () => act('open')
window.meeting.onState(render)
window.meeting.act('state').then(render)
setInterval(tick, 500)
