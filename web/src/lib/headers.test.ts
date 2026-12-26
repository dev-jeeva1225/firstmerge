import { describe, expect, it } from 'vitest'
import raw from '../../vercel.json?raw'

type Vercel = { headers: { source: string; headers: { key: string; value: string }[] }[] }
const vercel = JSON.parse(raw) as Vercel
const all = vercel.headers.find((rule) => rule.source === '/(.*)')?.headers ?? []
const header = (key: string) => all.find((h) => h.key === key)?.value

describe('security headers (vercel.json)', () => {
  it('apply to every path', () => {
    expect(all.length).toBeGreaterThan(0)
  })

  it('allow no inline or evaluated script, no framing and no plugins', () => {
    const csp = header('Content-Security-Policy') ?? ''
    expect(csp).toContain("script-src 'self'")
    expect(csp).not.toContain('unsafe-inline')
    expect(csp).not.toContain('unsafe-eval')
    expect(csp).toContain("frame-ancestors 'none'")
    expect(csp).toContain("object-src 'none'")
  })

  it('let the page talk only to its own origin', () => {
    // The API is reached through the /api rewrite (same origin), static data from /data.
    expect(header('Content-Security-Policy')).toContain("connect-src 'self'")
  })

  it('set the usual hardening headers', () => {
    expect(header('X-Content-Type-Options')).toBe('nosniff')
    expect(header('X-Frame-Options')).toBe('DENY')
    expect(header('Referrer-Policy')).toBe('strict-origin-when-cross-origin')
  })
})
