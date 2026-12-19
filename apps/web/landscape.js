// Seed the ridgelines so the same view returns after a resize.
const canvas = document.querySelector('#landscape')
const ctx = canvas.getContext('2d')
function paint() {
  const width = canvas.clientWidth
  const height = canvas.clientHeight
  const scale = Math.min(window.devicePixelRatio, 2)
  canvas.width = width * scale
  canvas.height = height * scale
  ctx.scale(scale, scale)
  let seed = 41
  function random() {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647
  }
  const compact = width <= 820
  const depth = compact ? 240 : Math.min(height * 0.39, 370)
  const sunX = width * (compact ? 0.9 : 0.93)
  const sunY = height - depth * (compact ? 1.65 : 1.22)
  const radius = Math.max(50, Math.min(115, width * 0.076))
  const sun = ctx.createLinearGradient(0, sunY - radius, 0, sunY + radius)
  sun.addColorStop(0, '#f9d49a')
  sun.addColorStop(1, '#fae8c1')
  ctx.fillStyle = sun
  ctx.beginPath()
  ctx.arc(sunX, sunY, radius, 0, Math.PI * 2)
  ctx.fill()

  function fir(x, y, h) {
    ctx.beginPath()
    ctx.moveTo(x, y - h)
    for (const side of [-1, 1]) {
      for (let i = 0; i < 10; i++) {
        const t = side === -1 ? i / 10 : 1 - i / 10
        const reach = side * h * (0.025 + t * 0.14) * (0.65 + random() * 0.6)
        const top = y - h + t * h
        ctx.lineTo(x + reach, top + h * 0.14)
        ctx.lineTo(x + reach * 0.26, top + h * 0.105)
      }
      if (side === -1) ctx.lineTo(x, y + h * 0.12)
    }
    ctx.fill()
  }

  function ridge(points, color, trees) {
    const wave = Array.from({ length: 7 }, (_, i) => ({
      period: 0.01 * 2 ** i,
      offset: random() * 20,
      size: (depth * 0.038) / 1.8 ** i,
    }))
    function altitude(x) {
      const t = Math.max(0, Math.min(0.99999, x / width)) * (points.length - 1)
      const i = Math.floor(t)
      const y = points[i] + (points[i + 1] - points[i]) * (t - i)
      const lift = compact ? 1 : 0.72 + 0.28 * Math.min(1, Math.max(0, x / width - 0.32) * 3)
      return (
        height -
        depth * y * lift +
        wave.reduce((sum, w) => sum + w.size * Math.sin(w.period * x + w.offset), 0)
      )
    }
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.moveTo(-2, height + 2)
    for (let x = -2; x <= width + 2; x++) ctx.lineTo(x, altitude(x))
    ctx.lineTo(width + 2, height + 2)
    ctx.fill()
    if (trees) {
      for (let x = -5; x <= width + 5; x += 1 + random() * trees * 0.065) {
        const edge = Math.abs(x / width - 0.5) * 2
        fir(x, altitude(x) + 1, (0.13 + random() * 0.87) * trees * (0.45 + edge ** 5))
      }
    }
  }
  ridge([0.87, 0.55, 0.49, 0.59, 0.56, 0.84, 0.68, 0.87, 1.04, 0.94, 1.18], '#d6e0d1', 0)
  ridge([0.69, 0.55, 0.41, 0.42, 0.48, 0.42, 0.68, 0.55, 0.82, 0.8, 1.01], '#b6cebd', 5)
  ridge([0.42, 0.39, 0.45, 0.28, 0.32, 0.49, 0.37, 0.31, 0.52, 0.65, 0.76], '#8fb39e', 14)
  ridge([0.55, 0.37, 0.21, 0.17, 0.1, 0.24, 0.31, 0.39, 0.37, 0.4, 0.6], '#578672', 30)
  ridge([0.33, 0.16, 0.17, 0.07, -0.03, 0.04, 0.13, 0.09, 0.13, 0.28, 0.41], '#2e6252', 54)
  ridge([0.21, 0.07, -0.04, -0.2, -0.18, -0.21, -0.05, -0.03, 0.01, 0.1, 0.19], '#164336', 84)

  // A translucent stipple gives the slopes a printed texture.
  ctx.globalCompositeOperation = 'source-atop'
  for (let i = 0; i < width * depth * 0.18; i++) {
    ctx.fillStyle = random() > 0.5 ? '#1e422911' : '#fffaf21c'
    ctx.fillRect(random() * width, height - random() * depth * 1.17, 1.2, 1.2)
  }
}
let timer
new ResizeObserver(() => {
  clearTimeout(timer)
  timer = setTimeout(paint, 80)
}).observe(canvas)
paint()
