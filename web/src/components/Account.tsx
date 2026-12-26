import { useQuery, useQueryClient } from '@tanstack/react-query'
import { LoaderCircle, LogOut } from 'lucide-react'
import { useState } from 'react'
import { fetchMe, ServerAsleep, signOut } from '@/lib/auth'
import { MERGE_PATH, onLinkClick, profilePath } from '@/lib/route'
import { SignInLink } from './SignInLink'

/**
 * Loaded only when the hint cookie says a session may exist, so anonymous visitors never
 * download it or wake the API. The API sleeps on Render free; the first call can take a minute.
 */
export default function Account() {
  const client = useQueryClient()
  const me = useQuery({
    queryKey: ['me'],
    queryFn: ({ signal }) => fetchMe(signal),
    retry: (count, error) => error instanceof ServerAsleep && count < 6,
    retryDelay: 10_000,
    staleTime: 5 * 60_000,
  })
  const [leaving, setLeaving] = useState(false)
  const [failed, setFailed] = useState(false)

  if (me.isPending || (me.isError && me.failureReason instanceof ServerAsleep && me.isFetching)) {
    return (
      <p role="status" className="flex items-center gap-1.5 text-xs text-mute">
        <LoaderCircle aria-hidden className="size-3.5 animate-spin motion-reduce:animate-none" />
        Waking up the server…
      </p>
    )
  }
  if (!me.data) return <SignInLink />

  const leave = async () => {
    setLeaving(true)
    setFailed(false)
    try {
      await signOut()
      client.setQueryData(['me'], null)
    } catch {
      setFailed(true) // still signed in; say so instead of failing silently
    } finally {
      setLeaving(false)
    }
  }
  return (
    <div className="flex items-center gap-2">
      {failed && (
        <p role="alert" className="text-xs text-amber">
          Sign-out failed. Try again.
        </p>
      )}
      {me.data.avatarUrl && (
        <img src={me.data.avatarUrl} alt="" width={26} height={26} className="size-[26px] rounded-full border border-line2" />
      )}
      <span className="hidden max-w-[120px] truncate text-sm font-semibold sm:inline">{me.data.login}</span>
      <a
        href={MERGE_PATH}
        onClick={onLinkClick}
        className="rounded-lg px-2 py-1 text-sm text-soft transition-colors hover:bg-card hover:text-ink focus-visible:outline-2 focus-visible:outline-mint"
      >
        My PRs
      </a>
      <a
        href={profilePath(me.data.login)}
        onClick={onLinkClick}
        className="hidden rounded-lg px-2 py-1 text-sm text-soft transition-colors hover:bg-card hover:text-ink focus-visible:outline-2 focus-visible:outline-mint sm:inline"
      >
        Profile
      </a>
      <button
        type="button"
        onClick={leave}
        disabled={leaving}
        className="grid size-8 place-items-center rounded-lg text-mute transition-colors hover:bg-card hover:text-ink focus-visible:outline-2 focus-visible:outline-mint disabled:opacity-50"
      >
        <LogOut aria-hidden className="size-4" />
        <span className="sr-only">Sign out {me.data.login}</span>
      </button>
    </div>
  )
}
