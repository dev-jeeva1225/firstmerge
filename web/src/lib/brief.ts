import { z } from 'zod/mini'
import type { Issue, Repo } from '@/lib/catalog'

/**
 * Briefs are static JSON written by the batch job (ai/src/firstmerge_ai/brief/store.py,
 * DECISIONS D19). An LLM wrote the text from strangers' code, so every field is parsed
 * here and rendered as plain text: nothing from a brief is ever turned into HTML.
 *
 * Must match SCHEMA_VERSION in store.py.
 */
export const BRIEF_SCHEMA_VERSION = 1

const FULL_NAME = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/
const SHA = /^[0-9a-f]{40}$/
// A relative path inside the repo: no leading slash, no `..` segment.
const PATH = /^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[^\0]{1,300}$/
const KEY = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}#[1-9][0-9]{0,8}$/

const Text = z.string().check(z.minLength(1), z.maxLength(400))

const BriefFileSchema = z
  .object({
    path: z.string().check(z.regex(PATH)),
    role: z.enum(['change', 'read']),
    startLine: z.int().check(z.positive()),
    endLine: z.int().check(z.positive()),
    why: Text,
    blobOid: z.string().check(z.regex(/^[0-9a-f]{40}$/)),
    snippet: z.array(z.string().check(z.maxLength(400))).check(z.maxLength(80)),
  })
  .check(z.refine((f) => f.endLine >= f.startLine, 'range ends before it starts'))

const BriefSchema = z.object({
  schemaVersion: z.literal(BRIEF_SCHEMA_VERSION),
  kind: z.optional(z.literal('full')),
  repo: z.string().check(z.regex(FULL_NAME)),
  issue: z.int().check(z.positive()),
  title: z.string().check(z.maxLength(400)),
  commitSha: z.string().check(z.regex(SHA)),
  promptVersion: z.string(),
  provider: z.string(),
  model: z.string(),
  createdAt: z.iso.datetime({ offset: true }),
  summary: Text,
  files: z.array(BriefFileSchema).check(z.minLength(1), z.maxLength(4)),
  flow: z.array(Text).check(z.minLength(1), z.maxLength(6)),
  steps: z.array(Text).check(z.minLength(1), z.maxLength(7)),
})

/** Likely files from a keyword match, no LLM (DECISIONS D21). Shown until a full tour exists. */
const KeywordFileSchema = z
  .object({
    path: z.string().check(z.regex(PATH)),
    startLine: z.int().check(z.positive()),
    endLine: z.int().check(z.positive()),
    terms: z.array(z.string().check(z.maxLength(60))).check(z.maxLength(12)),
    blobOid: z.string().check(z.regex(/^[0-9a-f]{40}$/)),
    snippet: z.array(z.string().check(z.maxLength(400))).check(z.maxLength(80)),
  })
  .check(z.refine((f) => f.endLine >= f.startLine, 'range ends before it starts'))

const KeywordSchema = z.object({
  schemaVersion: z.literal(BRIEF_SCHEMA_VERSION),
  kind: z.literal('keyword'),
  repo: z.string().check(z.regex(FULL_NAME)),
  issue: z.int().check(z.positive()),
  title: z.string().check(z.maxLength(400)),
  commitSha: z.string().check(z.regex(SHA)),
  createdAt: z.iso.datetime({ offset: true }),
  files: z.array(KeywordFileSchema).check(z.minLength(1), z.maxLength(5)),
})

const ReadySchema = z.object({
  schemaVersion: z.literal(BRIEF_SCHEMA_VERSION),
  briefs: z.array(z.string()),
  keyword: z.optional(z.array(z.string())),
})

export type Brief = z.infer<typeof BriefSchema>
export type BriefFile = z.infer<typeof BriefFileSchema>
export type KeywordPage = z.infer<typeof KeywordSchema>
export type Tour = { kind: 'full'; brief: Brief } | { kind: 'keyword'; page: KeywordPage }
/** Keys (`owner/repo#n`) of issues with a full AI tour, and of those with only a keyword page. */
export type Tours = { full: ReadonlySet<string>; keyword: ReadonlySet<string> }
export const NO_TOURS: Tours = { full: new Set(), keyword: new Set() }
/** What a code view needs from either kind of page. */
export type CitedLines = { path: string; startLine: number; endLine: number; snippet: string[] }

export const briefKey = (repo: string, issue: number) => `${repo}#${issue}`

/** Which Understand page an unclaimed issue has: a full AI tour, a keyword page, or none. */
export function tourOf(tours: Tours, repo: Repo, issue: Issue): 'full' | 'keyword' | null {
  if (issue.claimed) return null
  const key = briefKey(repo.fullName, issue.number)
  return tours.full.has(key) ? 'full' : tours.keyword.has(key) ? 'keyword' : null
}

const briefPath = (repo: string, issue: number) => `/data/briefs/${repo.replace('/', '__')}/${issue}.json`
const keywordPath = (repo: string, issue: number) => `/data/briefs/keyword/${repo.replace('/', '__')}/${issue}.json`

export const parseBrief = (raw: unknown): Brief => BriefSchema.parse(raw)

/** Which issues have a tour. Unknown or malformed keys are ignored, never trusted. */
export function parseReady(raw: unknown): Tours {
  const ready = ReadySchema.parse(raw)
  const full = new Set(ready.briefs.filter((k) => KEY.test(k)))
  const keyword = new Set((ready.keyword ?? []).filter((k) => KEY.test(k) && !full.has(k)))
  return { full, keyword }
}

// A dev server or a host with a catch-all rewrite answers a missing file with the app's
// index.html and a 200. That means "no such file", not "broken data".
const isHtml = (res: Response) => (res.headers.get('content-type') ?? '').includes('text/html')

export async function fetchReady(signal?: AbortSignal): Promise<Tours> {
  const res = await fetch('/data/briefs/ready.json', { signal })
  // No store yet (the batch job has not run): no tours, not an error.
  if (res.status === 404 || isHtml(res)) return NO_TOURS
  if (!res.ok) throw new Error(`Tour list request failed with HTTP ${res.status}`)
  return parseReady(await res.json())
}

async function fetchJson(url: string, signal?: AbortSignal): Promise<unknown | null> {
  const res = await fetch(url, { signal })
  if (res.status === 404 || isHtml(res)) return null
  if (!res.ok) throw new Error(`Tour request failed with HTTP ${res.status}`)
  return res.json()
}

/** The full AI tour if there is one, else the keyword page, else null. */
export async function fetchTour(repo: string, issue: number, signal?: AbortSignal): Promise<Tour | null> {
  const full = await fetchJson(briefPath(repo, issue), signal)
  const tour: Tour | null = full
    ? { kind: 'full', brief: parseBrief(full) }
    : await fetchJson(keywordPath(repo, issue), signal).then((raw) =>
        raw ? { kind: 'keyword' as const, page: KeywordSchema.parse(raw) } : null,
      )
  const page = tour && (tour.kind === 'full' ? tour.brief : tour.page)
  if (page && (page.repo !== repo || page.issue !== issue)) throw new Error('Tour does not match this issue')
  return tour
}

/** A permalink to the cited lines at the exact commit the page was built from. */
export function blobUrl(at: { repo: string; commitSha: string }, file: CitedLines): string {
  const path = file.path.split('/').map(encodeURIComponent).join('/')
  const lines = file.startLine === file.endLine ? `L${file.startLine}` : `L${file.startLine}-L${file.endLine}`
  return `https://github.com/${at.repo}/blob/${at.commitSha}/${path}#${lines}`
}

export const briefIssueUrl = (at: { repo: string; issue: number }) => `https://github.com/${at.repo}/issues/${at.issue}`
