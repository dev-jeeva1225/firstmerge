// zod/mini: same validation, a fraction of the bundle (tree-shakable functional checks).
import { z } from 'zod/mini'

/** Must match ExportJob.SCHEMA_VERSION in the API. */
export const SCHEMA_VERSION = 1

export const STACKS = ['Java', 'Spring Boot', 'Python', 'FastAPI', 'TypeScript', 'React'] as const
export type Stack = (typeof STACKS)[number]

const FULL_NAME = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/

const IssueSchema = z.object({
  number: z.int().check(z.positive()),
  title: z.string().check(z.maxLength(400)),
  labels: z.array(z.string()),
  commentCount: z.int().check(z.nonnegative()),
  claimed: z.boolean(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
})

const RepoSchema = z.object({
  fullName: z.string().check(z.regex(FULL_NAME)),
  stack: z.array(z.string()),
  description: z.nullable(z.string()),
  stars: z.int().check(z.nonnegative()),
  closedToOutsiders: z.boolean(),
  medianFirstReplyHours: z.nullable(z.number().check(z.nonnegative())),
  newcomerMergeRate: z.nullable(z.number().check(z.gte(0), z.lte(1))),
  newcomerPrCount: z.int().check(z.nonnegative()),
  score: z.nullable(z.number().check(z.gte(0), z.lte(100))),
  lastActivityAt: z.nullable(z.iso.datetime()),
  issues: z.array(IssueSchema),
})

const CatalogSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  generatedAt: z.iso.datetime(),
  repos: z.array(z.unknown()),
})

export type Issue = z.infer<typeof IssueSchema>
export type Repo = z.infer<typeof RepoSchema>
export type Catalog = { generatedAt: string; repos: Repo[]; dropped: number }

/**
 * The catalogue comes from strangers' repos. The envelope must be valid; a single malformed
 * repo is dropped instead of breaking the whole page.
 */
export function parseCatalog(raw: unknown): Catalog {
  const envelope = CatalogSchema.parse(raw)
  const repos: Repo[] = []
  let dropped = 0
  for (const item of envelope.repos) {
    const parsed = RepoSchema.safeParse(item)
    if (parsed.success) repos.push(parsed.data)
    else dropped++
  }
  return { generatedAt: envelope.generatedAt, repos, dropped }
}

export async function fetchCatalog(signal?: AbortSignal): Promise<Catalog> {
  const res = await fetch('/data/catalog.json', { signal })
  if (!res.ok) throw new Error(`Catalogue request failed with HTTP ${res.status}`)
  return parseCatalog(await res.json())
}

export const issueUrl = (repo: Repo, issue: Issue) => `https://github.com/${repo.fullName}/issues/${issue.number}`
export const repoUrl = (repo: Repo) => `https://github.com/${repo.fullName}`
