import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, GitPullRequest, LoaderCircle, LogOut, ShieldCheck, User } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { fetchMe, type Me, ServerAsleep, signOut } from '@/lib/auth'
import { MERGE_PATH, onLinkClick, PRIVACY_PATH, profilePath } from '@/lib/route'
import { cn } from '@/lib/utils'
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
      <AccountMenu me={me.data} leaving={leaving} onSignOut={leave} />
    </div>
  )
}

/**
 * One avatar button with a small menu (My PRs, Profile, Sign out) instead of loose links. A disclosure, not an ARIA
 * menu: plain links and a button in a list, Tab moves through them, Esc or a click outside closes it.
 */
function AccountMenu({ me, leaving, onSignOut }: { me: Me; leaving: boolean; onSignOut: () => void }) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const id = useId()

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false)
        button.current?.focus()
      }
    }
    const onPointer = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onPointer)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onPointer)
    }
  }, [open])

  const item =
    'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm text-soft transition-colors hover:bg-card2 hover:text-ink focus-visible:outline-2 focus-visible:outline-mint'
  const follow = (e: React.MouseEvent<HTMLAnchorElement>) => {
    setOpen(false)
    onLinkClick(e)
  }

  return (
    <div ref={root} className="relative">
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-2 rounded-full py-1 pr-2.5 pl-1 transition-colors hover:bg-card focus-visible:outline-2 focus-visible:outline-mint"
      >
        {me.avatarUrl ? (
          <img src={me.avatarUrl} alt="" width={26} height={26} className="size-[26px] rounded-full border border-line2" />
        ) : (
          <span
            aria-hidden
            className="grid size-[26px] place-items-center rounded-full border border-line2 bg-card2 text-xs font-bold text-mint uppercase"
          >
            {me.login[0]}
          </span>
        )}
        <span className="hidden max-w-[120px] truncate text-sm font-semibold sm:inline">{me.login}</span>
        <span className="sr-only sm:hidden">{me.login}</span>
        <ChevronDown aria-hidden className={cn('size-4 text-mute transition-transform', open && 'rotate-180')} />
        <span className="sr-only">account menu</span>
      </button>
      {open && (
        <ul
          id={id}
          className="absolute top-full right-0 z-30 mt-2 grid w-48 gap-0.5 rounded-xl border border-line2 bg-card p-1.5 shadow-[0_18px_40px_-16px_#000]"
        >
          <li>
            <a href={MERGE_PATH} onClick={follow} className={item}>
              <GitPullRequest aria-hidden className="size-4" /> My PRs
            </a>
          </li>
          <li>
            <a href={profilePath(me.login)} onClick={follow} className={item}>
              <User aria-hidden className="size-4" /> Profile
            </a>
          </li>
          <li>
            <a href={PRIVACY_PATH} onClick={follow} className={item}>
              <ShieldCheck aria-hidden className="size-4" /> Privacy and data
            </a>
          </li>
          <li className="mt-0.5 border-t border-line pt-0.5">
            <button type="button" onClick={onSignOut} disabled={leaving} className={cn(item, 'disabled:opacity-50')}>
              <LogOut aria-hidden className="size-4" /> {leaving ? 'Signing out…' : 'Sign out'}
            </button>
          </li>
        </ul>
      )}
    </div>
  )
}
