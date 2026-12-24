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

/** A brief as the batch job writes it (ai/src/firstmerge_ai/brief/store.py). */
export function briefJson(over: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    repo: 'acme/fast-java',
    issue: 11,
    title: 'Quiet issue',
    commitSha: 'a'.repeat(40),
    promptVersion: 'brief-1.1.0',
    provider: 'gemini',
    model: 'gemini-flash-lite-latest',
    createdAt: '2026-12-23T18:53:41.950510Z',
    issueUpdatedAt: '2026-12-03T01:48:36Z',
    summary: 'The upload screen asks the queue for its next item even when it is empty.',
    files: [
      {
        path: 'src/main/java/acme/UploadQueue.java',
        role: 'change',
        startLine: 6,
        endLine: 8,
        why: 'next() reads the first item without checking whether the list is empty.',
        blobOid: 'b'.repeat(40),
        snippet: ['    public Item next() {', '        return items.get(0);', '    }'],
      },
      {
        path: 'src/main/java/acme/UploadScreen.java',
        role: 'read',
        startLine: 20,
        endLine: 21,
        why: 'The screen calls next() when it opens.',
        blobOid: 'c'.repeat(40),
        snippet: ['    void open() {', '        show(queue.next());'],
      },
    ],
    flow: ['The screen opens.', 'It asks the queue for the next item.'],
    steps: ['Find where next() is called.', 'Decide what an empty queue should return.', 'Add a test.'],
    ...over,
  }
}

/** A keyword page as the batch job writes it (no LLM, DECISIONS D21). */
export function keywordJson(over: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    kind: 'keyword',
    repo: 'acme/fast-java',
    issue: 12,
    title: 'Upload queue crash',
    commitSha: 'd'.repeat(40),
    createdAt: '2026-12-24T01:00:00Z',
    files: [
      {
        path: 'src/main/java/acme/UploadQueue.java',
        startLine: 3,
        endLine: 5,
        terms: ['upload', 'queue'],
        blobOid: 'e'.repeat(40),
        snippet: ['public class UploadQueue {', '    private final List<Item> items;', ''],
      },
    ],
    ...over,
  }
}

/** A repo with 12 unclaimed issues: one best match and 11 more, so the "More in this repo" list has three pages. */
export const BUSY_REPO: Repo = repo('acme/busy', {
  stack: ['Go'],
  score: 95,
  issues: Array.from({ length: 12 }, (_, i) => issue(100 + i, { title: `Busy ${100 + i}`, commentCount: i })),
})

/** A tracked PR as GET /api/me/prs returns it. Review text is a stranger's: it may hold HTML. */
export function trackedPrJson(over: Record<string, unknown> = {}) {
  return {
    id: 1,
    repo: 'acme/fast-java',
    number: 91,
    title: 'Return 400 for a negative quantity',
    url: 'https://github.com/acme/fast-java/pull/91',
    state: 'OPEN',
    draft: false,
    reviewDecision: 'CHANGES_REQUESTED',
    checks: 'SUCCESS',
    issueNumber: 11,
    additions: 42,
    deletions: 3,
    changedFiles: 3,
    createdAt: '2026-12-21T09:00:00Z',
    mergedAt: null,
    closedAt: null,
    mergedBy: null,
    reviews: [
      {
        author: 'maint',
        state: 'CHANGES_REQUESTED',
        at: '2026-12-22T10:00:00Z',
        body: 'Please add a test. <img src=x onerror=alert(1)>',
        url: 'https://github.com/acme/fast-java/pull/91#pullrequestreview-1',
        comments: [
          { path: 'src/Order.java', line: 12, body: 'Use @Min here.', url: 'https://github.com/acme/fast-java/pull/91#r1' },
        ],
      },
    ],
    lastSyncedAt: '2026-12-24T08:00:00Z',
    ...over,
  }
}

/** A public profile as the export job writes it (D25). */
export function profileJson(over: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    login: 'New-Dev',
    name: 'New Dev',
    avatarUrl: 'https://avatars.githubusercontent.com/u/1',
    firstMergedAt: '2026-12-20T10:00:00Z',
    merged: [
      {
        repo: 'acme/fast-java',
        number: 91,
        title: 'Return 400 for a negative quantity',
        url: 'https://github.com/acme/fast-java/pull/91',
        createdAt: '2026-12-18T09:00:00Z',
        mergedAt: '2026-12-20T10:00:00Z',
        additions: 42,
        deletions: 3,
        changedFiles: 3,
        reviews: 1,
      },
      {
        repo: 'acme/shop',
        number: 7,
        title: 'Fix the cart total <script>alert(1)</script>',
        url: 'https://github.com/acme/shop/pull/7',
        createdAt: '2026-12-22T09:00:00Z',
        mergedAt: '2026-12-22T15:00:00Z',
        additions: 5,
        deletions: 1,
        changedFiles: 1,
        reviews: 0,
      },
    ],
    ...over,
  }
}
