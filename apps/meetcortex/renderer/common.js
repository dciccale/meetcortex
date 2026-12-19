const $ = (id) => document.getElementById(id)
const shapes = {
  send: 'M12 20V4m-7 7 7-7 7 7',
  plus: 'M12 5v14M5 12h14',
  search: 'M17 17l4 4 M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0',
  mic: 'M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0zM5 10v1a7 7 0 0 0 14 0v-1M12 18v4',
  trash: 'M3 6h18M5 6l1 15h12l1-15M9 6V3h6v3M10 10v7m4-7v7',
  settings:
    'M3 7h3m5 0h10M3 17h10m5 0h3M11 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M18 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0',
  focus: 'M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  pen: 'M4 16L17 3l4 4L8 20l-5 1zM14 6l4 4',
  copy: 'M9 9h11v12H9zM15 6V3H4v12h2',
  stop: 'M6 6h12v12H6z',
  pause: 'M8 5v14m8-14v14',
  play: 'M6 4l13 8L6 20z',
  x: 'M6 6l12 12M6 18L18 6',
  down: 'M6 9l6 6 6-6',
  sound: 'M3 10v4m4-8v12m5-15v18m5-14v10m4-7v4',
  stars: 'M10 4q0 8 8 8-8 0-8 8 0-8-8-8 8 0 8-8M19 2v6m-3-3h6',
  open: 'M8 5h11v11M19 5L5 19',
}
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  svg.innerHTML = '<path d="' + shapes[name] + '"/>'
  return svg
}
document.querySelectorAll('[data-icon]').forEach((el) => el.replaceWith(icon(el.dataset.icon)))
function clock(ms) {
  const seconds = Math.floor(ms / 1000)
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .slice(seconds >= 3600 ? 0 : 1)
    .map((n) => String(n).padStart(2, '0'))
    .join(':')
}
function meter(el) {
  for (const height of [9, 16, 24, 13, 20, 11, 7]) {
    const bar = document.createElement('b')
    bar.style.height = height + 'px'
    el.append(bar)
  }
  let reset
  function move(level) {
    for (const bar of el.children)
      bar.style.transform = 'scaleY(' + (0.18 + level * (0.5 + Math.random())) + ')'
  }
  window.meeting.onLevel((level) => {
    move(level)
    clearTimeout(reset)
    reset = setTimeout(() => move(0), 200)
  })
}
