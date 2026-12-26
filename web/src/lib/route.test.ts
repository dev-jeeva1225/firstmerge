import { describe, expect, it } from 'vitest'
import { navigate, parseRoute, pickPath, understandPath } from '@/lib/route'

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
