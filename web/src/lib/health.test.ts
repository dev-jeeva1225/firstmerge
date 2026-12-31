import { describe, expect, it } from 'vitest'
import { bestIssue, defaultRepo, formatAgo, formatHours, formatRate, newestIssues, rankRepos, tier } from '@/lib/health'
import { CATALOG_REPOS, issue, repo } from '@/test/fixtures'

describe('tier', () => {
  it.each([
    [80, 'welcoming'],
    [60, 'welcoming'],
    [59.9, 'mixed'],
    [35, 'mixed'],
    [34, 'cold'],
    [null, 'unscored'],
  ] as const)('score %s is %s', (score, expected) => {
    expect(tier(repo('a/b', { score }))).toBe(expected)
  })

  it('closed to outsiders wins over any score', () => {
    expect(tier(repo('a/b', { score: 95, closedToOutsiders: true }))).toBe('closed')
  })
})

describe('formatting', () => {
  it.each([
    [null, 'unknown'],
    [0.2, '~12 min'],
    [7.3, '~7 h'],
    [47, '~47 h'],
    [450.3, '~19 days'],
  ] as const)('hours %s reads as %s', (h, expected) => {
    expect(formatHours(h)).toBe(expected)
  })

  it('formats rates and ages', () => {
    expect(formatRate(0.906)).toBe('91%')
    expect(formatRate(null)).toBe('unknown')
    const now = Date.parse('2026-12-23T12:00:00Z')
    expect(formatAgo('2026-12-23T11:59:30Z', now)).toBe('just now')
    expect(formatAgo('2026-12-23T09:00:00Z', now)).toBe('3 h ago')
    expect(formatAgo('2026-12-20T12:00:00Z', now)).toBe('3 days ago')
  })
})

describe('ranking and suggestions', () => {
  it('ranks scored repos first, unscored next, closed last', () => {
    expect(rankRepos(CATALOG_REPOS).map((r) => r.fullName)).toEqual([
      'acme/web-ui',
      'acme/fast-java',
      'acme/py-tool',
      'acme/slow-java',
      'acme/new-ts',
      'bigcorp/engine',
    ])
  })

  it('suggests the best repo for the chosen stacks that still has a free issue', () => {
    expect(defaultRepo(CATALOG_REPOS, new Set(['Java']))?.fullName).toBe('acme/fast-java')
    expect(defaultRepo(CATALOG_REPOS, new Set(['Python']))?.fullName).toBe('acme/py-tool')
    const allClaimed = repo('acme/top', { score: 99, issues: [issue(1, { claimed: true })] })
    expect(defaultRepo([allClaimed, ...CATALOG_REPOS], new Set(['Java']))?.fullName).toBe('acme/fast-java')
  })

  it('prefers an unknown repo over one with a weak record', () => {
    const weak = repo('acme/weak', { score: 20 })
    const unknown = repo('acme/unknown', { score: null, newcomerPrCount: 1 })
    expect(defaultRepo([weak, unknown], new Set())?.fullName).toBe('acme/unknown')
  })

  it('picks the least discussed unclaimed issue, never a claimed one', () => {
    expect(bestIssue(CATALOG_REPOS[0])?.title).toBe('Quiet issue')
    expect(bestIssue(repo('a/b', { issues: [issue(1, { claimed: true })] }))).toBeUndefined()
  })
})

describe('newestIssues', () => {
  const at = (day: number) => ({ createdAt: `2026-12-${String(day).padStart(2, '0')}T00:00:00Z` })
  const numbers = (repos: Parameters<typeof newestIssues>[0]) => newestIssues(repos).map((n) => n.issue.number)

  it('lists the issues of every repo by the day they were opened, newest first', () => {
    const a = repo('acme/a', { issues: [issue(1, at(3)), issue(2, at(20))] })
    const b = repo('acme/b', { issues: [issue(3, at(10))] })
    expect(numbers([a, b])).toEqual([2, 3, 1])
  })

  it('sorts by the opened date, not by the last update', () => {
    const old = issue(1, { ...at(1), updatedAt: '2026-12-22T00:00:00Z' })
    const fresh = issue(2, { ...at(9), updatedAt: '2026-12-09T00:00:00Z' })
    expect(numbers([repo('acme/a', { issues: [old, fresh] })])).toEqual([2, 1])
  })

  it('leaves out claimed issues and repos closed to outsiders', () => {
    const a = repo('acme/a', { issues: [issue(1, { ...at(20), claimed: true }), issue(2, at(5))] })
    const closed = repo('acme/closed', { closedToOutsiders: true, issues: [issue(3, at(21))] })
    expect(numbers([a, closed])).toEqual([2])
  })

  it('keeps the three newest free issues of a repo, so one busy repo cannot fill the list', () => {
    const busy = repo('acme/busy', {
      issues: [issue(1, at(11)), issue(2, at(12)), issue(3, at(13)), issue(4, at(14)), issue(5, { ...at(15), claimed: true })],
    })
    const quiet = repo('acme/quiet', { issues: [issue(9, at(2))] })
    expect(numbers([busy, quiet])).toEqual([4, 3, 2, 9])
  })
})
