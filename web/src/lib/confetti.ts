// A short confetti burst for a first merge, drawn on a throwaway canvas: no library, about
// 1 kB. Skipped when the visitor asks for reduced motion (or the browser cannot tell).

const COLORS = ['#3ddc97', '#6cb6ff', '#a371f7', '#f5b84b', '#eaf0ff']
const DURATION = 2600

type Piece = { x: number; y: number; vx: number; vy: number; size: number; spin: number; angle: number; color: string }

export function confetti(): void {
  const quiet = window.matchMedia?.('(prefers-reduced-motion: reduce)')
  if (!quiet || quiet.matches) return
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  const w = window.innerWidth
  const h = window.innerHeight
  canvas.width = w * dpr
  canvas.height = h * dpr
  canvas.setAttribute('aria-hidden', 'true')
  canvas.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:60'
  document.body.append(canvas)
  ctx.scale(dpr, dpr)

  const pieces: Piece[] = Array.from({ length: 140 }, () => {
    const angle = -Math.PI / 2 + (Math.random() - 0.5) * 1.6
    const speed = 7 + Math.random() * 9
    return {
      x: w / 2 + (Math.random() - 0.5) * w * 0.3,
      y: h * 0.35,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      size: 5 + Math.random() * 6,
      spin: (Math.random() - 0.5) * 0.3,
      angle: Math.random() * Math.PI,
      color: COLORS[Math.floor(Math.random() * COLORS.length)],
    }
  })

  const start = performance.now()
  const frame = (now: number) => {
    const t = now - start
    ctx.clearRect(0, 0, w, h)
    ctx.globalAlpha = Math.max(0, 1 - Math.max(0, t - DURATION * 0.6) / (DURATION * 0.4))
    for (const p of pieces) {
      p.vy += 0.28
      p.vx *= 0.99
      p.x += p.vx
      p.y += p.vy
      p.angle += p.spin
      ctx.save()
      ctx.translate(p.x, p.y)
      ctx.rotate(p.angle)
      ctx.fillStyle = p.color
      ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2)
      ctx.restore()
    }
    if (t < DURATION) requestAnimationFrame(frame)
    else canvas.remove()
  }
  requestAnimationFrame(frame)
}

const SEEN = 'fm_celebrated'

/** True once per merged PR on this browser: the first time the user sees it merged. */
export function firstTimeMerged(ids: number[]): boolean {
  let seen: number[] = []
  try {
    seen = JSON.parse(localStorage.getItem(SEEN) ?? '[]')
  } catch {
    seen = []
  }
  const fresh = ids.filter((id) => !seen.includes(id))
  if (fresh.length === 0) return false
  localStorage.setItem(SEEN, JSON.stringify([...seen, ...fresh].slice(-50)))
  return true
}
