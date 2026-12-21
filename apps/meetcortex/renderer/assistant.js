// The same controls work in the main window and the small floating window.
function setupAssistant(compact) {
  const panel = $('assistant')
  panel.innerHTML = `
    <div class="assist-head">
      <strong><i id="spark"></i>Live assistant</strong>
      <wa-switch id="autoReply" size="s" title="Suggest replies to detected questions during this meeting">Auto replies</wa-switch>
    </div>
    <div id="reminders"></div>
    <div id="responses" role="log" aria-live="polite"></div>
    <div id="assistStatus" role="status"></div>
    <div id="composer">
      <div id="shortcuts">
        <wa-button id="reply" data-action="reply">Help me reply</wa-button>
        <wa-button data-action="question" title="Suggest a question to ask next">Ask next</wa-button>
        <wa-button data-action="challenge">Challenge it</wa-button>
        <wa-button data-action="ideas">3 ideas</wa-button>
      </div>
      <div id="questionBox">
        <wa-textarea id="question" rows="1" resize="auto" maxlength="4000" aria-label="Ask MeetCortex" placeholder="Ask a question or type “Remind me…”"></wa-textarea>
        <wa-button id="sendQuestion" title="Send question (Return)" aria-label="Send question"></wa-button>
      </div>
      <div id="sharing"></div>
    </div>`
  $('spark').replaceWith(icon('stars'))
  $('sendQuestion').append(icon('send'))
  const input = $('question')
  const history = $('responses')
  const titles = {
    reply: 'Possible reply',
    question: 'Question to ask',
    auto: 'Suggested reply',
    challenge: 'Counterpoint',
    ideas: 'Three ideas',
    remind: 'Reminder',
    ask: 'You',
  }
  let session, lastId, lastLog, lastPins, lastStatus
  const el = (tag, text, cls = '') => {
    const node = document.createElement(tag)
    node.textContent = text
    node.className = cls
    return node
  }
  async function send(action, fields = {}) {
    try {
      await window.meeting.act('live', { id: session?.id, action, ...fields })
      return true
    } catch (error) {
      $('assistStatus').textContent = error.message.split('Error: ').pop()
      return false
    }
  }
  function ask(kind, question = '') {
    return send('ask', { kind, question })
  }
  async function submit() {
    const value = input.value
    if (!value?.trim() || $('sendQuestion').disabled) return
    if ((await ask('ask', value)) && input.value === value) input.value = ''
  }
  for (const button of panel.querySelectorAll('[data-action]'))
    button.onclick = () => ask(button.dataset.action)
  $('sendQuestion').onclick = submit
  input.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault()
      submit()
    }
  }
  $('autoReply').onchange = () => send('auto', { value: $('autoReply').checked })

  function renderPins(pins) {
    const key = JSON.stringify([pins, !!session])
    if (lastPins === key) return
    lastPins = key
    const list = $('reminders')
    list.replaceChildren()
    for (const pin of pins) {
      const row = el('div', '', 'pin')
      const body = el('div', '')
      body.append(el('strong', pin.done ? 'Asked' : 'Remember to ask'), el('div', pin.text))
      row.append(body)
      if (session) {
        const button = el('wa-button', pin.done ? 'Undo' : 'Asked')
        button.onclick = () => send('mark', { item: pin.id, done: !pin.done })
        row.append(button)
      }
      row.classList.toggle('done', pin.done)
      list.append(row)
    }
    const newestOpen = Array.from(list.querySelectorAll('.pin:not(.done)')).at(-1)
    if (newestOpen)
      list.scrollTop += newestOpen.getBoundingClientRect().top - list.getBoundingClientRect().top
  }

  function renderLog(turns) {
    const key = JSON.stringify(turns)
    if (lastLog === key) return
    lastLog = key
    history.replaceChildren()
    if (!turns.length) {
      const empty = el('div', '', 'assist-empty')
      empty.append(
        el('strong', 'What would help right now?'),
        el('div', 'Ask about the conversation, get a reply or pin a question to ask before you finish.'),
      )
      history.append(empty)
    }
    for (const turn of turns) {
      const entry = el('div', '', 'exchange')
      const heading = el('div', '', 'exchange-heading')
      const title = turn.kind === 'ask' ? turn.question : titles[turn.kind]
      heading.append(el('strong', title))
      if (turn.evidence.length) {
        const why = el('wa-button', 'Sources · ' + turn.evidence.length)
        why.setAttribute('aria-expanded', 'false')
        const quotes = el('div', '', 'quotes')
        quotes.hidden = true
        for (const ref of turn.evidence) {
          const quote = el('div', '')
          quote.append(
            el('strong', (ref.source === 'mic' ? 'Mic' : 'Mac') + ' · ' + clock(ref.offset)),
            document.createTextNode(' “' + ref.quote + '”'),
          )
          quotes.append(quote)
        }
        why.onclick = () => {
          quotes.hidden = !quotes.hidden
          why.setAttribute('aria-expanded', String(!quotes.hidden))
          if (!quotes.hidden) quotes.scrollIntoView({ block: 'nearest' })
        }
        heading.append(why)
        entry.append(quotes)
      }
      entry.prepend(heading, el('div', turn.answer, 'answer'))
      history.append(entry)
    }
    requestAnimationFrame(showLatest)
  }

  function showLatest() {
    const newest = history.lastElementChild
    if (newest) history.scrollTop += newest.getBoundingClientRect().top - history.getBoundingClientRect().top
  }

  function render(state) {
    session = state.assistant
    const meeting = compact ? state : state.meeting
    const id = session?.id || meeting?.id
    if (lastId !== id) {
      input.value = ''
      lastId = id
      lastPins = lastStatus = lastLog = null
    }
    const active = !!session && ['recording', 'paused'].includes(state.mode)
    const turns = meeting?.exchanges || []
    const pins = meeting?.reminders || []
    const busy = session?.pending
    const blocking = busy && busy !== 'auto'
    $('composer').hidden = !active
    $('autoReply').hidden = !active
    $('autoReply').checked = !!session?.auto
    $('sharing').textContent =
      'Sends meeting context to ' +
      ((state.settings?.provider || state.provider) === 'claude' ? 'Claude Code' : 'Codex') +
      (session?.auto ? ' on questions and requests.' : ' when you ask.') +
      (state.codexThreads || (state.settings?.provider === 'codex' && state.settings.codexThreads)
        ? ' Saved in Codex history.'
        : '')
    for (const button of $('composer').querySelectorAll('wa-button')) button.disabled = !!blocking
    renderPins(
      compact ? pins.filter((p) => !p.done) : [...pins].sort((a, b) => Number(a.done) - Number(b.done)),
    )
    renderLog(turns)
    const key = JSON.stringify([busy, session?.error, session?.failed])
    if (lastStatus !== key) {
      lastStatus = key
      const status = $('assistStatus')
      status.replaceChildren()
      if (busy) {
        const cancel = el('wa-button', 'Cancel')
        cancel.onclick = () => send('cancel')
        status.append(
          el('span', busy === 'auto' ? 'Considering a question…' : 'Reading the conversation…'),
          cancel,
        )
      } else if (session?.error) {
        status.append(el('span', session.error))
        if (session.failed) {
          const retry = el('wa-button', 'Retry')
          retry.onclick = () => ask(session.failed.kind, session.failed.question)
          status.append(retry)
        }
      }
    }
  }
  return { render, send, ask, showLatest, focus: () => input.focus() }
}
