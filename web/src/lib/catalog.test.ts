import { describe, expect, it } from 'vitest'
import { parseCatalog } from '@/lib/catalog'
import { repo } from '@/test/fixtures'

const envelope = (repos: unknown[]) => ({ schemaVersion: 1, generatedAt: '2026-12-23T00:00:00Z', repos })

describe('parseCatalog', () => {
  it('keeps valid repos', () => {
    const c = parseCatalog(envelope([repo('acme/shop')]))
    expect(c.repos).toHaveLength(1)
    expect(c.dropped).toBe(0)
  })

  it('drops a malformed repo instead of failing the page', () => {
    const bad = { ...repo('acme/ok'), fullName: 'not a repo"><script>' }
    const missing = { fullName: 'acme/half' }
    const c = parseCatalog(envelope([repo('acme/shop'), bad, missing]))
    expect(c.repos.map((r) => r.fullName)).toEqual(['acme/shop'])
    expect(c.dropped).toBe(2)
  })

  it('rejects a file from an unknown schema version', () => {
    expect(() => parseCatalog({ ...envelope([]), schemaVersion: 2 })).toThrow()
  })
})
