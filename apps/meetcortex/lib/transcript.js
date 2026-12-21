// Ignore Whisper sound labels without altering speech or its source offsets.
const soundLabels =
  /[\[(](?:blank_audio|music|typing|silence|inaudible|laughter|laughs|sighs|coughing|clicking|sniffing|bell dinging|grunts|crying)[\])]/gi

function hasSpeech(text) {
  return /[\p{L}\p{N}]/u.test(text.replace(soundLabels, ''))
}

function cleanSegment(text) {
  if (!hasSpeech(text)) return ''
  const words = text.trim().split(/\s+/)
  // Each audio segment lasts at most seven seconds. Keep ordinary repetitions,
  // but collapse a phrase repeated at least five times across 20 or more words.
  if (words.length < 20) return words.join(' ')
  const tokens = words.map((word) => word.toLowerCase().replace(/\p{P}+$/u, ''))
  const result = []
  for (let i = 0; i < words.length; ) {
    let keep = 1
    let next = i + 1
    for (let size = 1; size <= 12 && i + size * 5 <= words.length; size++) {
      let end = i + size
      while (end < words.length && tokens[end] === tokens[end - size]) end++
      if (end - i < Math.max(20, size * 5)) continue
      // A decoder can stop partway through its final repetition.
      keep = size
      next = end === words.length ? end : end - ((end - i) % size)
      break
    }
    result.push(...words.slice(i, i + keep))
    i = next
  }
  return result.join(' ')
}

module.exports = { hasSpeech, cleanSegment }
