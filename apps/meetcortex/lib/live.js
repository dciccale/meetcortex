const { randomUUID } = require('node:crypto')
const { assist, isQuestion, isReminder } = require('./assist')

// Each instance belongs to one recording. Live requests never share the notes job.
class LiveSession {
  constructor({ id, source, store, refresh, flush, answer = assist }) {
    this.id = id
    this.source = source
    this.store = store
    this.refresh = refresh
    this.flush = flush
    this.answer = answer
    this.exchanges = []
    this.reminders = []
    this.auto = false
    this.nextAuto = 0
    this.lastQuestion = ''
    this.job = null
    this.error = ''
    this.failed = null
    this.expanded = false
  }

  state() {
    return {
      id: this.id,
      auto: this.auto,
      pending: this.job?.kind || '',
      error: this.error,
      failed: this.failed,
      expanded: this.expanded,
    }
  }

  persist() {
    this.store.update(this.id, { exchanges: this.exchanges, reminders: this.reminders })
  }

  mark(id, done) {
    const item = this.reminders.find((r) => r.id === id)
    if (!item || typeof done !== 'boolean') return
    item.done = done
    this.persist()
    this.refresh()
  }

  cancel(onlyAuto = false) {
    if (onlyAuto && this.job?.kind !== 'auto') return
    this.job?.controller.abort()
    this.job = null
  }

  setAuto(enabled) {
    this.auto = enabled
    this.nextAuto = 0
    this.lastQuestion = ''
    this.cancel(true)
  }

  onSpeech(text, source) {
    if (!this.auto) return
    if (source === 'mic' && this.source !== 'mic') {
      this.cancel(true)
      return
    }
    const key = text.trim().toLowerCase()
    if (this.job || !isQuestion(text) || Date.now() < this.nextAuto || key === this.lastQuestion) return
    this.lastQuestion = key
    this.nextAuto = Date.now() + 20000
    this.start('auto', text)
  }

  ask({ kind, question = '' }) {
    if (!['ask', 'remind', 'reply', 'challenge', 'ideas'].includes(kind) || typeof question !== 'string')
      throw Error('Invalid live request.')
    const text = question.trim().slice(0, 4000)
    if ((kind === 'ask' || kind === 'remind') && !text) throw Error('Type a question or reminder first.')
    if (this.job && this.job.kind !== 'auto') throw Error('Wait for the current answer or cancel it.')
    if (kind === 'ask' && isReminder(text)) kind = 'remind'
    this.cancel()
    if (this.auto) this.nextAuto = Date.now() + 20000
    this.start(kind, text)
  }

  async start(kind, question) {
    const controller = new AbortController()
    const { signal } = controller
    this.job = { kind, controller }
    this.error = ''
    this.failed = null
    const automatic = kind === 'auto'
    const id = randomUUID()
    const settings = this.store.settings()
    const pin = kind === 'remind' ? { id, text: question, done: false } : null
    try {
      if (pin) {
        this.reminders.push(pin)
        this.persist()
      }
      this.refresh()
      if (!automatic) await this.flush()
      if (signal.aborted) return
      const meeting = this.store.load(this.id)
      if (!meeting.segments.length && !question && !meeting.context && !meeting.personal) {
        throw Error('No speech yet. Wait for a transcript or type your question.')
      }
      const result = await this.answer(meeting, kind, question, settings, signal)
      if (signal.aborted || !result.answer) return
      if (result.reminder) {
        if (pin) pin.text = result.reminder
        else this.reminders.push({ id, text: result.reminder, done: false })
      }
      this.exchanges.push({
        id,
        kind,
        question,
        answer: result.answer,
        evidence: result.evidence,
        provider: settings.provider,
      })
      this.persist()
      if (automatic) this.expanded = true
    } catch (error) {
      if (signal.aborted) return
      this.error = pin ? 'Reminder pinned as typed. ' + error.message : error.message
      if (automatic) {
        this.auto = false
        this.error = 'Auto replies paused. ' + this.error
        this.expanded = true
      } else if (!pin) this.failed = { kind, question }
    } finally {
      if (!signal.aborted) {
        this.job = null
        this.refresh()
      }
    }
  }
}

module.exports = { LiveSession }
