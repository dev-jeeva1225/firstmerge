// Public profiles (D25). Visitors read the static file the export job writes for users who
// made theirs public, so a shared link never wakes the API. The owner's preview and the
// public/private switch go through the API.
import { z } from 'zod/mini'
import { api } from '@/lib/auth'

export const PROFILE_SCHEMA_VERSION = 1

const ISO = z.iso.datetime({ offset: true })
export const LOGIN = /^[A-Za-z0-9-]{1,39}$/

const MergedPrSchema = z.object({
  repo: z.string().check(z.regex(/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/)),
  number: z.int().check(z.positive()),
  title: z.string().check(z.maxLength(310)),
  url: z.string().check(z.regex(/^https:\/\/github\.com\//), z.maxLength(500)),
  createdAt: ISO,
  mergedAt: ISO,
  additions: z.int(),
  deletions: z.int(),
  changedFiles: z.int(),
  reviews: z.int(),
})

const ProfileSchema = z.object({
  schemaVersion: z.literal(PROFILE_SCHEMA_VERSION),
  login: z.string().check(z.regex(LOGIN)),
  name: z.nullable(z.string().check(z.maxLength(255))),
  avatarUrl: z.nullable(z.string().check(z.regex(/^https:\/\/avatars\.githubusercontent\.com\//), z.maxLength(500))),
  firstMergedAt: z.nullable(ISO),
  merged: z.array(MergedPrSchema).check(z.maxLength(50)),
})

const MyProfileSchema = z.object({ isPublic: z.boolean(), profile: ProfileSchema })

export type Profile = z.infer<typeof ProfileSchema>
export type MergedPr = z.infer<typeof MergedPrSchema>
export type MyProfile = z.infer<typeof MyProfileSchema>

const isHtml = (res: Response) => (res.headers.get('content-type') ?? '').includes('text/html')

/** The public profile, or null when the user has none (private, or nothing merged yet). */
export async function fetchProfile(login: string, signal?: AbortSignal): Promise<Profile | null> {
  if (!LOGIN.test(login)) return null
  const res = await fetch(`/data/profiles/${login.toLowerCase()}.json`, { signal })
  if (res.status === 404 || isHtml(res)) return null
  if (!res.ok) throw new Error(`Profile request failed with HTTP ${res.status}`)
  const profile = ProfileSchema.parse(await res.json())
  return profile.login.toLowerCase() === login.toLowerCase() ? profile : null
}

export async function fetchMyProfile(signal?: AbortSignal): Promise<MyProfile> {
  return MyProfileSchema.parse(await api('GET', '/api/me/profile', undefined, signal))
}

export async function setProfilePublic(isPublic: boolean): Promise<MyProfile> {
  return MyProfileSchema.parse(await api('PUT', '/api/me/profile', { isPublic }))
}

export const profileUrl = (login: string) => `${window.location.origin}/u/${login}`
export const linkedInShareUrl = (url: string) =>
  `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(url)}`

/** Whole days from opening the PR to its merge, for the share card. */
export function daysToMerge(pr: Pick<MergedPr, 'createdAt' | 'mergedAt'>): string {
  const days = Math.floor((Date.parse(pr.mergedAt) - Date.parse(pr.createdAt)) / 86_400_000)
  return days < 1 ? 'same day' : days === 1 ? '1 day' : `${days} days`
}
