const apps = [
  [/^us\.zoom|^zoom\.us/i, 'Zoom'],
  [/^com\.microsoft\.teams/i, 'Teams'],
  [/^com\.apple\.(facetime|avconferenced)/i, 'FaceTime'],
  [/^com\.tinyspeck\.slack/i, 'Slack'],
  [/^com\.hnc\.discord/i, 'Discord'],
  [/^com\.cisco\./i, 'Webex'],
  [/^net\.whatsapp/i, 'WhatsApp'],
  [/^com\.google\.chrome/i, 'Chrome'],
  [/^com\.apple\.(safari|webkit)/i, 'Safari'],
  [/^org\.mozilla\.firefox/i, 'Firefox'],
  [/^com\.microsoft\.edgemac/i, 'Edge'],
  [/^company\.thebrowser/i, 'Arc'],
  [/^com\.brave\.browser/i, 'Brave'],
  [/^com\.openai\.atlas/i, 'Atlas'],
]
function identify(ids) {
  return apps.find(([pattern]) => ids.some((id) => pattern.test(id)))?.[1] || ''
}

// A short interruption (mute or changing microphones) should not split the meeting.
function detector(change) {
  let current = '',
    candidate = '',
    since = 0
  return (ids, now = Date.now()) => {
    const next = identify(ids)
    if (candidate !== next) {
      candidate = next
      since = now
    }
    if (next === current || now - since < (next ? 2500 : 30000)) return
    current = next
    change(next)
  }
}
module.exports = { detector, identify }
