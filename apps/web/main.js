import './landscape.js'

const dialog = document.querySelector('dialog')
const copy = document.querySelector('#copy')
for (const trigger of document.querySelectorAll('[data-install]')) {
  trigger.onclick = () => {
    copy.textContent = 'Copy commands'
    dialog.showModal()
  }
}
copy.onclick = async () => {
  const commands = document.querySelector('pre code')
  try {
    await navigator.clipboard.writeText(commands.textContent)
    copy.textContent = 'Copied'
  } catch {
    const range = document.createRange()
    range.selectNodeContents(commands)
    window.getSelection().removeAllRanges()
    window.getSelection().addRange(range)
    copy.textContent = 'Selected · press ⌘ C'
  }
}

const tabs = document.querySelectorAll('[data-view]')
for (const tab of tabs) {
  tab.onclick = () => {
    for (const other of tabs) {
      other.setAttribute('aria-pressed', other === tab)
      document.getElementById(other.dataset.view).hidden = other !== tab
    }
  }
}

const bubble = document.querySelector('.bubble')
const pause = document.querySelector('#pause')
const stop = document.querySelector('#stop')
const status = document.querySelector('#status')
const timer = document.querySelector('#timer')
for (const [i, height] of [8, 17, 28, 12, 22, 32, 14, 9, 18, 8].entries()) {
  const bar = document.createElement('i')
  bar.style.height = height + 'px'
  bar.style.animationDelay = -i * 170 + 'ms'
  bubble.querySelector('.bars').append(bar)
}
let seconds = 506
let playing = true
function tick() {
  timer.textContent = [Math.floor(seconds / 60), seconds % 60]
    .map((n) => String(n).padStart(2, '0'))
    .join(':')
}
setInterval(() => {
  if (playing) {
    seconds++
    tick()
  }
}, 1000)
function play(active) {
  playing = active
  status.textContent = active ? 'Transcribing' : 'Paused'
  bubble.classList.toggle('still', !active)
  pause.setAttribute('aria-label', active ? 'Pause demo' : 'Resume demo')
  pause.querySelector('path').setAttribute('d', active ? 'M8 6v12m8-12v12' : 'M7 5l11 7-11 7Z')
  stop.hidden = false
}
pause.onclick = () => {
  if (stop.hidden) {
    seconds = 506
    tick()
  }
  play(!playing)
}
stop.onclick = () => {
  play(false)
  stop.hidden = true
  status.textContent = 'Notes ready'
  pause.setAttribute('aria-label', 'Restart demo')
  tabs[0].click()
}
