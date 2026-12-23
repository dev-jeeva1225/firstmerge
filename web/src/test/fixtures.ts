import type { Issue, Repo } from '@/lib/catalog'

export function issue(number: number, over: Partial<Issue> = {}): Issue {
  return {
    number,
    title: `Issue ${number}`,
    labels: ['good first issue'],
    commentCount: 0,
    claimed: false,
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-20T00:00:00Z',
    ...over,
  }
}

export function repo(fullName: string, over: Partial<Repo> = {}): Repo {
  return {
    fullName,
    stack: ['Java'],
    description: null,
    stars: 1000,
    closedToOutsiders: false,
    medianFirstReplyHours: 8,
    newcomerMergeRate: 0.9,
    newcomerPrCount: 12,
    score: 80,
    lastActivityAt: '2026-12-22T00:00:00Z',
    issues: [issue(1), issue(2)],
    ...over,
  }
}

export const CATALOG_REPOS: Repo[] = [
  repo('acme/fast-java', {
    stack: ['Java', 'Spring Boot'],
    issues: [
      issue(10, { title: 'Busy issue', commentCount: 6 }),
      issue(11, { title: 'Quiet issue', commentCount: 0 }),
      issue(12, { title: 'Taken issue', claimed: true }),
    ],
  }),
  repo('acme/slow-java', { score: 45, medianFirstReplyHours: 120, newcomerMergeRate: 0.5 }),
  repo('acme/py-tool', { stack: ['Python', 'FastAPI'], score: 70 }),
  repo('acme/web-ui', { stack: ['TypeScript', 'React'], score: 90 }),
  repo('acme/new-ts', { stack: ['TypeScript'], score: null, newcomerPrCount: 1, newcomerMergeRate: null }),
  repo('bigcorp/engine', { closedToOutsiders: true, score: null, issues: [] }),
]
