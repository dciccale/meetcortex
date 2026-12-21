const { spawn } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const readline = require('node:readline')
const { ROOT } = require('./sessions')
const { transcribeOpenAI } = require('./openai')
const { cleanSegment } = require('./transcript')

const helper = path.resolve(__dirname, '../out/meeting-audio')
const model = path.join(ROOT, 'whisper-models/ggml-base.bin')
const bytesPerSecond = 32000

function wav(pcm) {
  const header = Buffer.alloc(44)
  header.write('RIFF')
  header.writeUInt32LE(pcm.length + 36, 4)
  header.write('WAVEfmt ', 8)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(16000, 24)
  header.writeUInt32LE(bytesPerSecond, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(pcm.length, 40)
  return Buffer.concat([header, pcm])
}

function transcribe(pcm, language) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      'whisper-cli',
      ['-m', model, '-l', language, '-nt', '-np', '-nf', '-bs', '1', '-otxt', '-f', '-'],
      { timeout: 45000, killSignal: 'SIGKILL' },
    )
    let text = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (data) => {
      text += data
    })
    child.stderr.resume()
    child.stdin.on('error', () => {})
    child.on('error', () => reject(Error('Install whisper-cpp to transcribe audio.')))
    child.on('close', (code) => {
      if (code !== 0) return reject(Error('Whisper failed. Check your model and language.'))
      resolve(text)
    })
    // Pad very short phrases for Whisper.
    child.stdin.end(wav(pcm.length < 35200 ? Buffer.concat([pcm, Buffer.alloc(35200 - pcm.length)]) : pcm))
  })
}

// Cut at a short silence when possible. Keep a little leading audio for consonants.
class Utterance {
  constructor(emit) {
    this.emit = emit
    this.reset()
  }
  reset() {
    this.blocks = []
    this.length = this.voice = this.silent = 0
  }
  push(block) {
    let power = 0
    for (let i = 0; i < block.length; i += 2) power += block.readInt16LE(i) ** 2
    const rms = Math.sqrt((power * 2) / block.length)
    this.blocks.push(block)
    this.length += block.length
    if (rms > 105) {
      this.voice += block.length
      this.silent = 0
    } else {
      this.silent += block.length
      while (!this.voice && this.length > 9600 && this.blocks.length > 1)
        this.length -= this.blocks.shift().length
    }
    if (this.length >= bytesPerSecond * 7 || (this.voice && this.silent >= 16000 && this.length > 64000))
      this.flush()
    return Math.min(1, rms / 3500)
  }
  flush() {
    if (this.voice > 3200) this.emit(Buffer.concat(this.blocks))
    this.reset()
  }
}

function capture({ source, language, transcriber = 'whisper', apiKey }, { onReady, onLevel, onText, onEnd }) {
  const cloud = transcriber === 'openai'
  if (cloud && !apiKey) throw Error('Enter an OpenAI API key in Settings → Recording.')
  if (!cloud && !fs.existsSync(model)) throw Error('Missing local Whisper model. See setup instructions.')
  const child = spawn(helper, [source], { detached: true })
  let ready = false,
    stopping = false,
    error,
    lastLevel = 0,
    pending = 0,
    transcriptionFailed = false
  let queue = Promise.resolve()
  const heard = new Set()
  const required = source === 'both' ? ['mic', 'system'] : [source]
  const stop = (reason) => {
    if (reason && !error) error = reason
    if (stopping) return
    stopping = true
    child.stdin.end()
    setTimeout(() => {
      if (child.exitCode === null) child.kill('SIGKILL')
    }, 2500).unref()
  }
  const channels = {}
  for (const name of required) {
    channels[name] = new Utterance((pcm) => {
      if (transcriptionFailed) return
      const start = Date.now() - pcm.length / 32
      if (++pending > 16) {
        stop(cloud ? 'OpenAI cannot keep up. Check your connection.' : 'Whisper cannot keep up.')
        return
      }
      queue = queue
        .then(async () => {
          if (transcriptionFailed) return
          const raw = cloud
            ? await transcribeOpenAI(wav(pcm), language, apiKey)
            : await transcribe(pcm, language)
          const text = cleanSegment(raw)
          if (text) onText(text, name, start)
        })
        .catch((e) => {
          transcriptionFailed = true
          stop(e.message)
        })
        .finally(() => pending--)
    })
  }
  const startup = setTimeout(() => stop('Audio did not start. Check macOS permissions and try again.'), 60000)
  let framesTimer
  child.on('error', () => stop('Could not launch the audio helper. Rebuild MeetCortex.'))
  child.stdin.on('error', () => {})
  child.stderr.resume()
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    if (line.startsWith('error ')) return stop(line.slice(6) + '. Check macOS audio permissions.')
    if (line === 'ready') {
      if (stopping) return
      clearTimeout(startup)
      ready = true
      onReady()
      framesTimer = setInterval(() => {
        const missing = required.find((key) => !heard.has(key))
        if (missing) stop('No ' + missing + ' input. Check macOS permissions or change the audio source.')
        heard.clear()
      }, 10000)
      return
    }
    const [name, data] = line.split(' ')
    if (!ready || !required.includes(name) || !data) return
    heard.add(name)
    const level = channels[name].push(Buffer.from(data, 'base64'))
    if (Date.now() - lastLevel >= 90) {
      onLevel(level)
      lastLevel = Date.now()
    }
  })
  child.once('close', async () => {
    clearTimeout(startup)
    clearInterval(framesTimer)
    if (!stopping) error ||= 'Audio stopped unexpectedly. Check microphone and system audio permissions.'
    for (const channel of Object.values(channels)) channel.flush()
    await queue
    onEnd(error)
  })
  return {
    stop: () => stop(),
    flush() {
      // Include speech already heard when the user asks for an answer mid-sentence.
      for (const channel of Object.values(channels)) channel.flush()
      return queue
    },
  }
}
module.exports = { helper, transcribe, wav, Utterance, capture }
