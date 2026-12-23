import { z } from 'zod/mini'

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

const ReadySchema = z.object({
  schemaVersion: z.literal(BRIEF_SCHEMA_VERSION),
  briefs: z.array(z.string()),
})

export type Brief = z.infer<typeof BriefSchema>
export type BriefFile = z.infer<typeof BriefFileSchema>

export const briefKey = (repo: string, issue: number) => `${repo}#${issue}`
const briefPath = (repo: string, issue: number) => `/data/briefs/${repo.replace('/', '__')}/${issue}.json`

export const parseBrief = (raw: unknown): Brief => BriefSchema.parse(raw)

/** Which issues have a tour. Unknown or malformed keys are ignored, never trusted. */
export function parseReady(raw: unknown): Set<string> {
  return new Set(ReadySchema.parse(raw).briefs.filter((k) => KEY.test(k)))
}

// A dev server or a host with a catch-all rewrite answers a missing file with the app's
// index.html and a 200. That means "no such file", not "broken data".
const isHtml = (res: Response) => (res.headers.get('content-type') ?? '').includes('text/html')

export async function fetchReady(signal?: AbortSignal): Promise<Set<string>> {
  const res = await fetch('/data/briefs/ready.json', { signal })
  // No store yet (the batch job has not run): no tours, not an error.
  if (res.status === 404 || isHtml(res)) return new Set()
  if (!res.ok) throw new Error(`Tour list request failed with HTTP ${res.status}`)
  return parseReady(await res.json())
}

/** The brief, or null when this issue has no tour yet. */
export async function fetchBrief(repo: string, issue: number, signal?: AbortSignal): Promise<Brief | null> {
  const res = await fetch(briefPath(repo, issue), { signal })
  if (res.status === 404 || isHtml(res)) return null
  if (!res.ok) throw new Error(`Tour request failed with HTTP ${res.status}`)
  const brief = parseBrief(await res.json())
  if (brief.repo !== repo || brief.issue !== issue) throw new Error('Tour does not match this issue')
  return brief
}

/** A permalink to the cited lines at the exact commit the brief was built from. */
export function blobUrl(brief: Brief, file: BriefFile): string {
  const path = file.path.split('/').map(encodeURIComponent).join('/')
  const lines = file.startLine === file.endLine ? `L${file.startLine}` : `L${file.startLine}-L${file.endLine}`
  return `https://github.com/${brief.repo}/blob/${brief.commitSha}/${path}#${lines}`
}

export const briefIssueUrl = (brief: Brief) => `https://github.com/${brief.repo}/issues/${brief.issue}`
