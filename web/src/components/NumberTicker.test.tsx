import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NumberTicker } from '@/components/NumberTicker'

describe('NumberTicker', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('never shows a negative number, even when the first frame time is in the past', async () => {
    const frames = [-50, 0, 600, 1200]
    const seen: string[] = []
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      const t = frames.shift()
      if (t !== undefined) queueMicrotask(() => {
        cb(t)
        seen.push(screen.getByText(/\d/).textContent ?? '')
      })
      return 1
    })
    render(<NumberTicker value={20} />)
    await vi.waitFor(() => expect(seen).toHaveLength(4))
    expect(seen.every((v) => !v.startsWith('-'))).toBe(true)
    expect(seen.at(-1)).toBe('20')
  })
})
