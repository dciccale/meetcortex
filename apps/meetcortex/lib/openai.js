const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')

// Only the main process can read the key. Store ciphertext outside the checkout.
function transcriptionKey(directory, safeStorage) {
  const file = path.join(directory, 'openai-transcription.enc')
  const exists = () => fs.existsSync(file)
  async function save(value) {
    const key = value.trim()
    if (!/^[\x21-\x7e]+$/.test(key)) throw Error('Enter a single OpenAI API key without spaces.')
    const temp = file + '.' + randomUUID()
    try {
      if (!(await safeStorage.isAsyncEncryptionAvailable())) throw Error()
      const encrypted = await safeStorage.encryptStringAsync(key)
      fs.writeFileSync(temp, encrypted, { mode: 0o600 })
      fs.renameSync(temp, file)
    } catch {
      fs.rmSync(temp, { force: true })
      throw Error('Could not protect the OpenAI API key. Check macOS Keychain access.')
    }
  }
  async function read() {
    if (!exists()) throw Error('Enter an OpenAI API key in Settings → Recording.')
    try {
      const { result } = await safeStorage.decryptStringAsync(fs.readFileSync(file))
      if (!result) throw Error()
      return result
    } catch {
      throw Error('Could not unlock the OpenAI API key. Check Keychain access or replace the key.')
    }
  }
  return { exists, save, read, remove: () => fs.rmSync(file, { force: true }) }
}

async function transcribeOpenAI(audio, language, key) {
  const form = new FormData()
  form.set('model', 'gpt-transcribe')
  form.set('file', new Blob([audio], { type: 'audio/wav' }), 'speech.wav')
  if (language !== 'auto') form.append('languages[]', language)
  let response
  try {
    response = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key },
      body: form,
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
    })
  } catch {
    throw Error('Could not reach OpenAI. Check your connection or select local Whisper.')
  }
  // Response bodies and network diagnostics can contain sensitive request details.
  if ([401, 403].includes(response.status))
    throw Error('OpenAI denied access. Check your API key and transcription permissions.')
  if (response.status === 429) throw Error('OpenAI limit reached. Check your API usage and billing.')
  if (!response.ok) throw Error('OpenAI transcription failed (HTTP ' + response.status + ').')
  const data = await response.json().catch(() => null)
  if (typeof data?.text !== 'string') throw Error('OpenAI returned an unreadable transcript.')
  return data.text
}

module.exports = { transcriptionKey, transcribeOpenAI }
