import { describe, expect, it } from 'vitest'
import { blobUrl, parseBrief, parseReady } from '@/lib/brief'
import { briefJson } from '@/test/fixtures'

describe('brief', () => {
  it('parses a brief as the batch job writes it', () => {
    const brief = parseBrief(briefJson())
    expect(brief.files).toHaveLength(2)
    expect(brief.files[0].snippet[1]).toContain('items.get(0)')
  })

  it.each([
    ['a path that leaves the repo', { files: [{ ...briefJson().files[0], path: '../../etc/passwd' }] }],
    ['an absolute path', { files: [{ ...briefJson().files[0], path: '/etc/passwd' }] }],
    ['a range that ends before it starts', { files: [{ ...briefJson().files[0], startLine: 9, endLine: 3 }] }],
    ['a commit that is not a sha', { commitSha: 'main' }],
    ['a repo name with a slash path', { repo: 'acme/x/../y' }],
    ['no files', { files: [] }],
    ['a newer schema', { schemaVersion: 2 }],
  ])('rejects %s', (_, over) => {
    expect(() => parseBrief(briefJson(over))).toThrow()
  })

  it('links the cited lines at the exact commit, with the path encoded', () => {
    const brief = parseBrief(briefJson())
    const file = { ...brief.files[0], path: 'src/a b/#x.java' }
    expect(blobUrl(brief, file)).toBe(`https://github.com/acme/fast-java/blob/${'a'.repeat(40)}/src/a%20b/%23x.java#L6-L8`)
    expect(blobUrl(brief, { ...file, endLine: 6 })).toMatch(/#L6$/)
  })

  it('keeps only well-formed keys from the tour list, and a full tour wins over a keyword page', () => {
    const ready = parseReady({
      schemaVersion: 1,
      briefs: ['acme/fast-java#11', 'javascript:alert(1)', 'a/b#0'],
      keyword: ['acme/fast-java#11', 'acme/fast-java#12'],
    })
    expect([...ready.full]).toEqual(['acme/fast-java#11'])
    expect([...ready.keyword]).toEqual(['acme/fast-java#12'])
    expect(parseReady({ schemaVersion: 1, briefs: [] }).keyword.size).toBe(0) // older stores
  })
})
