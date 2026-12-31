import type { Issue, Repo, Stack } from '@/lib/catalog'

export type Tier = 'welcoming' | 'mixed' | 'cold' | 'unscored' | 'closed'

export const TIERS: { tier: Tier; label: string; hint: string }[] = [
  // The score blends merge rate and reply speed, so tier names describe the overall record,
  // not a single cause. The tooltip and side panel show both numbers.
  { tier: 'welcoming', label: 'Welcoming', hint: 'Strong record with newcomer PRs' },
  { tier: 'mixed', label: 'Mixed record', hint: 'Merges some newcomer PRs, or replies slowly' },
  { tier: 'cold', label: 'Weak record', hint: 'Newcomer PRs mostly wait or get closed' },
  { tier: 'unscored', label: 'Not enough data', hint: 'Fewer than 3 newcomer PRs to judge' },
  { tier: 'closed', label: 'Closed to outsiders', hint: 'Only accepts PRs from its own team' },
]

export function tier(repo: Repo): Tier {
  if (repo.closedToOutsiders) return 'closed'
  if (repo.score === null) return 'unscored'
  if (repo.score >= 60) return 'welcoming'
  if (repo.score >= 35) return 'mixed'
  return 'cold'
}

export const openIssues = (repo: Repo) => repo.issues.filter((i) => !i.claimed)

export function matchesStacks(repo: Repo, stacks: ReadonlySet<Stack>) {
  return stacks.size === 0 || repo.stack.some((s) => stacks.has(s as Stack))
}

/** One repo adds at most this many issues to the Newest view: a few repos open most of the new ones. */
export const NEWEST_PER_REPO = 3

export type NewestIssue = { repo: Repo; issue: Issue }

/** Free issues of these repos by the day they were opened, newest first. Closed repos are left out. */
export function newestIssues(repos: Repo[]): NewestIssue[] {
  const byOpened = (a: Issue, b: Issue) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
  return repos
    .filter((r) => !r.closedToOutsiders)
    .flatMap((repo) =>
      openIssues(repo)
        .sort(byOpened)
        .slice(0, NEWEST_PER_REPO)
        .map((issue) => ({ repo, issue })),
    )
    .sort((a, b) => byOpened(a.issue, b.issue))
}

/** Hours as people say them: "~40 min", "~7 h", "~3 days". */
export function formatHours(hours: number | null): string {
  if (hours === null) return 'unknown'
  if (hours < 1) return `~${Math.max(1, Math.round(hours * 60))} min`
  if (hours < 48) return `~${Math.round(hours)} h`
  return `~${Math.round(hours / 24)} days`
}

export const formatRate = (rate: number | null) => (rate === null ? 'unknown' : `${Math.round(rate * 100)}%`)

export function formatAgo(iso: string, now = Date.now()): string {
  const minutes = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000))
  if (minutes < 60) return minutes <= 1 ? 'just now' : `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  if (hours < 48) return `${hours} h ago`
  return `${Math.round(hours / 24)} days ago`
}

/** Repos a newcomer should look at first: scored ones by score, then unscored, closed last. */
export function rankRepos(repos: Repo[]): Repo[] {
  const order: Record<Tier, number> = { welcoming: 0, mixed: 1, cold: 2, unscored: 3, closed: 4 }
  return [...repos].sort(
    (a, b) =>
      order[tier(a)] - order[tier(b)] ||
      (b.score ?? -1) - (a.score ?? -1) ||
      openIssues(b).length - openIssues(a).length ||
      a.fullName.localeCompare(b.fullName),
  )
}

/**
 * The repo to suggest first for these stacks. An unknown repo is a better bet than one with a
 * proven weak record, so the order here is welcoming, mixed, unscored, then weak.
 */
export function defaultRepo(repos: Repo[], stacks: ReadonlySet<Stack>): Repo | undefined {
  const ranked = rankRepos(repos.filter((r) => matchesStacks(r, stacks)))
  const withWork = ranked.filter((r) => tier(r) !== 'closed' && openIssues(r).length > 0)
  for (const t of ['welcoming', 'mixed', 'unscored', 'cold'] as const) {
    const hit = withWork.find((r) => tier(r) === t)
    if (hit) return hit
  }
  return ranked[0]
}

/**
 * The issue to suggest first, among unclaimed ones: one with a full guided tour when the repo
 * has any (D21), then the fewest comments (fewer usually means nobody is half-way through it),
 * then the most recently updated.
 */
export function bestIssue(repo: Repo, hasFullTour: (issue: Issue) => boolean = () => false): Issue | undefined {
  return [...openIssues(repo)].sort(
    (a, b) =>
      Number(hasFullTour(b)) - Number(hasFullTour(a)) ||
      a.commentCount - b.commentCount ||
      Date.parse(b.updatedAt) - Date.parse(a.updatedAt),
  )[0]
}
