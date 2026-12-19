const store = require('./sessions')
const { analyze } = require('./notes')
const { capture } = require('./whisper')
const fs = require('node:fs')
const path = require('node:path')

async function main() {
  const [command, ...context] = process.argv.slice(2)
  if (command === 'start') {
    console.log(store.create({ context: context.join(' ') }))
    return
  }
  if (!['rec', 'ask', 'status', 'log'].includes(command)) {
    console.log('Usage: npm run cli -- start [context] | rec | ask | status | log')
    return
  }
  const id = store.current()
  if (!id) throw Error('Start a meeting with ./meetcortex.sh start')
  const meeting = store.load(id)
  const options = store.settings()
  switch (command) {
    case 'rec': {
      const source = process.env.MEET_SOURCE || options.source
      if (!['both', 'mic', 'system'].includes(source)) throw Error('Use MEET_SOURCE=both, mic or system.')
      let started
      const { stop } = capture(
        { source, language: process.env.LANGUAGE || options.language },
        {
          onReady() {
            started = Date.now()
            console.log('Transcribing. Press Ctrl+C to finish.')
          },
          onText(text, name, timestamp) {
            store.append(id, text, name, meeting.duration + Math.max(0, timestamp - started))
            console.log(name, text)
          },
          onLevel() {},
          onEnd(error) {
            if (started) store.update(id, { duration: meeting.duration + Date.now() - started })
            if (error) {
              console.error(error)
              process.exitCode = 1
            }
          },
        },
      )
      process.on('SIGINT', () => stop())
      break
    }
    case 'ask': {
      const notes = await analyze(store.noteInput(meeting, false), options)
      store.saveNotes(id, notes, false)
      console.log(store.markdown(notes))
      break
    }
    case 'status':
      console.log(id, meeting.count, 'segments')
      break
    case 'log':
      console.log(fs.readFileSync(path.join(store.folder(id), 'full_log.md'), 'utf8'))
      if (meeting.notes) console.log(store.markdown(meeting.notes, meeting.done))
  }
}
main().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
