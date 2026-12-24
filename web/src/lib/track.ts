// Tracked pull requests (D23). Everything here is public GitHub data from the API, parsed
// before use and rendered as text: review bodies are strangers' words.
import { z } from 'zod/mini'
import { api } from '@/lib/auth'

const URL_ = z.string().check(z.regex(/^https:\/\/github\.com\//), z.maxLength(500))
const ISO = z.iso.datetime({ offset: true })

const CommentSchema = z.object({
  path: z.nullable(z.string().check(z.maxLength(300))),
  line: z.nullable(z.int()),
  body: z.nullable(z.string().check(z.maxLength(4100))),
  url: z.nullable(URL_),
})

// The review explainer's plain-words version (D24): LLM output, checked by the job, still
// parsed here and shown as text. `comment` is the 1-based number of an inline comment.
const PlainText = z.string().check(z.minLength(1), z.maxLength(400))
const ExplanationSchema = z.object({
  summary: PlainText,
  actions: z.array(z.object({ text: PlainText, comment: z.nullable(z.int().check(z.positive())) })).check(z.maxLength(5)),
})

const ReviewSchema = z.object({
  author: z.string().check(z.maxLength(39)),
  state: z.nullable(z.string()),
  at: ISO,
  body: z.nullable(z.string().check(z.maxLength(4100))),
  url: z.nullable(URL_),
  comments: z.array(CommentSchema).check(z.maxLength(20)),
  // A bad explanation is dropped alone; it never fails the whole list.
  explanation: z.optional(z.catch(z.optional(ExplanationSchema), undefined)),
})

const TrackedPrSchema = z.object({
  id: z.int(),
  repo: z.string().check(z.regex(/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/)),
  number: z.int().check(z.positive()),
  title: z.string().check(z.maxLength(310)),
  url: URL_,
  state: z.enum(['OPEN', 'MERGED', 'CLOSED']),
  draft: z.boolean(),
  reviewDecision: z.nullable(z.string()),
  checks: z.nullable(z.string()),
  issueNumber: z.nullable(z.int()),
  additions: z.int(),
  deletions: z.int(),
  changedFiles: z.int(),
  createdAt: ISO,
  mergedAt: z.nullable(ISO),
  closedAt: z.nullable(ISO),
  mergedBy: z.nullable(z.string()),
  reviews: z.array(ReviewSchema).check(z.maxLength(20)),
  lastSyncedAt: ISO,
})

export type TrackedPr = z.infer<typeof TrackedPrSchema>
export type Review = z.infer<typeof ReviewSchema>
export type Explanation = z.infer<typeof ExplanationSchema>

export async function fetchTracked(signal?: AbortSignal): Promise<TrackedPr[]> {
  return z.array(TrackedPrSchema).parse(await api('GET', '/api/me/prs', undefined, signal))
}

export async function trackPr(url: string): Promise<TrackedPr> {
  return TrackedPrSchema.parse(await api('POST', '/api/me/prs', { url }))
}

export async function refreshPr(id: number): Promise<TrackedPr> {
  return TrackedPrSchema.parse(await api('POST', `/api/me/prs/${id}/refresh`))
}

export async function stopTracking(id: number): Promise<void> {
  await api('DELETE', `/api/me/prs/${id}`)
}

/** The same check the API makes, so a typo is caught before a round trip. */
export const looksLikePrUrl = (url: string) =>
  /^https:\/\/github\.com\/[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}\/pull\/[1-9][0-9]{0,6}([/?#].*)?$/.test(url.trim())
