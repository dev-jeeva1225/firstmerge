import { afterEach, describe, expect, it, vi } from 'vitest'
import { api, ApiError, fetchMe, hasSessionHint, rememberReturn, ServerAsleep, signOut, takeReturn } from './auth'

function setCookie(value: string) {
  document.cookie = value
}

afterEach(() => {
  vi.unstubAllGlobals()
  for (const c of document.cookie.split('; ')) setCookie(`${c.split('=')[0]}=; Max-Age=0; Path=/`)
})

describe('auth', () => {
  it('asks the API only when the hint cookie is set', () => {
    expect(hasSessionHint()).toBe(false)
    setCookie('fm_signed_in=1; Path=/')
    expect(hasSessionHint()).toBe(true)
  })

  it('returns the user, and null with the hint cleared on 401', async () => {
    setCookie('fm_signed_in=1; Path=/')
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          login: 'new-dev',
          name: null,
          avatarUrl: 'https://a.example/1',
        }),
      ),
    )
    expect(await fetchMe()).toEqual({
      login: 'new-dev',
      name: null,
      avatarUrl: 'https://a.example/1',
    })

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 401 })),
    )
    expect(await fetchMe()).toBeNull()
    expect(hasSessionHint()).toBe(false)
  })

  it('reports a sleeping server separately from a real error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 503 })),
    )
    await expect(fetchMe()).rejects.toBeInstanceOf(ServerAsleep)
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new TypeError('network'))),
    )
    await expect(fetchMe()).rejects.toBeInstanceOf(ServerAsleep)
  })

  it('rejects a profile that does not look like GitHub data', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          login: '<script>',
          name: null,
          avatarUrl: 'javascript:alert(1)',
        }),
      ),
    )
    await expect(fetchMe()).rejects.toThrow()
  })

  it('signs out with the CSRF token from its cookie', async () => {
    setCookie('XSRF-TOKEN=abc%3D; Path=/')
    setCookie('fm_signed_in=1; Path=/')
    const fetch = vi.fn(async () => new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', fetch)
    await signOut()
    expect(fetch).toHaveBeenCalledWith(
      '/api/logout',
      expect.objectContaining({
        method: 'POST',
        headers: { 'X-XSRF-TOKEN': 'abc=' },
      }),
    )
    expect(hasSessionHint()).toBe(false)
  })

  it('comes back to the page the user signed in from, once, and only inside the app', () => {
    window.history.replaceState(null, '', '/build/acme/shop/5')
    rememberReturn()
    expect(takeReturn()).toBe('/build/acme/shop/5')
    expect(takeReturn()).toBeNull()
    sessionStorage.setItem('fm_return', '//evil.example/x')
    expect(takeReturn()).toBeNull()
    window.history.replaceState(null, '', '/')
  })

  it('shows the API refusal message, and tells a sleeping gateway from GitHub being down', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ detail: 'You can track only pull requests that you opened.' }, { status: 403 })),
    )
    await expect(api('GET', '/api/me/prs')).rejects.toThrow('You can track only pull requests that you opened.')
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ detail: 'GitHub did not answer.' }, { status: 502 })))
    await expect(api('GET', '/api/me/prs')).rejects.toBeInstanceOf(ApiError)
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<html>', { status: 502, headers: { 'content-type': 'text/html' } })),
    )
    await expect(api('GET', '/api/me/prs')).rejects.toBeInstanceOf(ServerAsleep)
  })
})
