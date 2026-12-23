import { useInView, useReducedMotion } from 'motion/react'
import { useEffect, useRef } from 'react'

/** Counts up to a number once it scrolls into view (after Magic UI's NumberTicker, MIT). */
export function NumberTicker({ value, durationMs = 1200 }: { value: number; durationMs?: number }) {
  const ref = useRef<HTMLSpanElement>(null)
  const inView = useInView(ref, { once: true })
  const reduce = useReducedMotion()
  useEffect(() => {
    const el = ref.current
    if (!el || !inView || reduce) return
    let frame = 0
    let start: number | undefined
    const tick = (now: number) => {
      // The first frame's timestamp can be earlier than performance.now(): start the clock there.
      start ??= now
      const t = Math.min(1, Math.max(0, (now - start) / durationMs))
      const eased = 1 - (1 - t) ** 3
      el.textContent = Math.round(value * eased).toLocaleString('en-IN')
      if (t < 1) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [inView, reduce, value, durationMs])
  return (
    <span ref={ref} className="tabular-nums">
      {value.toLocaleString('en-IN')}
    </span>
  )
}
