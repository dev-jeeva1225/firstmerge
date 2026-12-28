import { afterEach, describe, expect, it, vi } from 'vitest'
import { navigate, parseRoute, pickPath, prefetch, setPreloader, understandPath } from '@/lib/route'

describe('route', () => {
  it('reads the tour path', () => {
    expect(parseRoute('/understand/acme/fast-java/11')).toEqual({ name: 'understand', repo: 'acme/fast-java', issue: 11 })
    expect(parseRoute(understandPath('a-b/c.d', 7))).toEqual({ name: 'understand', repo: 'a-b/c.d', issue: 7 })
  })

  it('reads the Build and Merge paths', () => {
    expect(parseRoute('/build/acme/fast-java/11')).toEqual({ name: 'build', repo: 'acme/fast-java', issue: 11 })
    expect(parseRoute('/merge')).toEqual({ name: 'merge' })
    expect(parseRoute('/u/New-Dev')).toEqual({ name: 'profile', login: 'New-Dev' })
    expect(parseRoute('/u/New-Dev/')).toEqual({ name: 'profile', login: 'New-Dev' })
    expect(parseRoute('/privacy')).toEqual({ name: 'privacy' })
    expect(parseRoute('/privacy/')).toEqual({ name: 'privacy' })
  })

  it.each(['/', '/build/../x/1', '/merge/extra', '/u/', '/u/bad_name', '/u/a/b', '/u/../etc', '/understand/acme/fast-java', '/understand/acme/fast-java/0', '/understand/../x/1', '/other'])(
    'treats %s as the Pick screen',
    (path) => expect(parseRoute(path)).toEqual({ name: 'pick' }),
  )

  it('remembers the Pick screen state for the way back', () => {
    window.history.replaceState(null, '', '/?stacks=Java&repo=acme/fast-java')
    navigate('/understand/acme/fast-java/11')
    expect(window.location.pathname).toBe('/understand/acme/fast-java/11')
    expect(pickPath()).toBe('/?stacks=Java&repo=acme/fast-java')
  })
})

describe('screen changes', () => {
  afterEach(() => {
    setPreloader(() => undefined)
    vi.unstubAllGlobals()
    delete (document as { startViewTransition?: unknown }).startViewTransition
  })

  it('prefetches the screen behind a link', () => {
    const preload = vi.fn(() => Promise.resolve())
    setPreloader(preload)
    prefetch('/build/acme/fast-java/11')
    expect(preload).toHaveBeenCalledWith({ name: 'build', repo: 'acme/fast-java', issue: 11 })
  })

  it('loads the next screen, then changes it inside a view transition', async () => {
    window.history.replaceState(null, '', '/')
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    const preload = vi.fn(() => Promise.resolve())
    setPreloader(preload)
    const start = vi.fn((update: () => Promise<void>) => void update())
    Object.assign(document, { startViewTransition: start })
    navigate('/merge')
    await vi.waitFor(() => expect(window.location.pathname).toBe('/merge'))
    expect(preload).toHaveBeenCalledWith({ name: 'merge' })
    expect(start).toHaveBeenCalledTimes(1)
  })

  it('changes at once, with no transition, under reduced motion', () => {
    window.history.replaceState(null, '', '/')
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    const start = vi.fn()
    Object.assign(document, { startViewTransition: start })
    navigate('/privacy')
    expect(window.location.pathname).toBe('/privacy')
    expect(start).not.toHaveBeenCalled()
  })
})

