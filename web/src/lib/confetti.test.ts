import { afterEach, describe, expect, it, vi } from 'vitest'
import { confetti, firstTimeMerged } from '@/lib/confetti'

afterEach(() => {
  localStorage.clear()
  vi.unstubAllGlobals()
})

describe('firstTimeMerged', () => {
  it('is true once per merged PR on this browser', () => {
    expect(firstTimeMerged([1])).toBe(true)
    expect(firstTimeMerged([1])).toBe(false)
    expect(firstTimeMerged([1, 2])).toBe(true)
    expect(firstTimeMerged([2, 1])).toBe(false)
  })

  it('survives a broken stored value', () => {
    localStorage.setItem('fm_celebrated', '{oops')
    expect(firstTimeMerged([3])).toBe(true)
  })
})

describe('confetti', () => {
  it('draws nothing when the visitor asks for reduced motion', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    confetti()
    expect(document.querySelector('canvas')).toBeNull()
  })
})
