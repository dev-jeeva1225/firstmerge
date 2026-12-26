import { useQuery } from '@tanstack/react-query'
import { ArrowRight, ArrowUpRight, GitMerge, Share2 } from 'lucide-react'
import { useState } from 'react'
import { ShareDialog } from '@/components/ShareCard'
import { Button } from '@/components/ui/button'
import { buttonVariants } from '@/components/ui/button-variants'
import { fetchMe, hasSessionHint } from '@/lib/auth'
import { fetchMyProfile, fetchProfile, type MergedPr, type Profile } from '@/lib/profile'
import { MERGE_PATH, onLinkClick, pickPath } from '@/lib/route'

const day = (iso: string) => new Date(iso).toLocaleDateString('en', { year: 'numeric', month: 'short', day: 'numeric' })

/**
 * A contributor's public profile, /u/<login> (D25). Visitors read the static file, never the API. The owner, when
 * signed in, sees their own profile from the API, public or not, with the switch and the share card.
 */
export function ProfileScreen({ login }: { login: string }) {
  const signedIn = hasSessionHint()
  const me = useQuery({ queryKey: ['me'], queryFn: ({ signal }) => fetchMe(signal), enabled: signedIn })
  const isOwner = signedIn && me.data?.login.toLowerCase() === login.toLowerCase()
  const mine = useQuery({
    queryKey: ['my-profile'],
    queryFn: ({ signal }) => fetchMyProfile(signal),
    enabled: isOwner,
  })
  const shown = useQuery({
    queryKey: ['profile', login.toLowerCase()],
    queryFn: ({ signal }) => fetchProfile(login, signal),
  })

  const profile = (isOwner ? mine.data?.profile : undefined) ?? shown.data
  if (shown.isPending || (isOwner && mine.isPending)) {
    return (
      <p role="status" className="text-sm text-mute">
        Loading the profile…
      </p>
    )
  }
  if (shown.isError && !profile) {
    return (
      <p role="alert" className="text-sm text-amber">
        The profile did not load. Try again in a minute.
      </p>
    )
  }
  if (!profile) return <NoProfile login={login} />
  return (
    <ProfileView
      profile={profile}
      owner={isOwner && mine.data ? { isPublic: mine.data.isPublic, live: shown.data != null } : undefined}
    />
  )
}

function NoProfile({ login }: { login: string }) {
  return (
    <section className="card mx-auto max-w-xl p-8 text-center">
      <h1 className="text-xl font-bold">@{login} has no public profile yet</h1>
      <p className="mt-2 text-sm text-soft">
        A profile appears when someone tracks a pull request with FirstMerge, it gets merged, and they choose to make it
        public.
      </p>
      <a href={pickPath()} onClick={onLinkClick} className={buttonVariants({ className: 'mt-6' })}>
        Find your first issue <ArrowRight aria-hidden className="size-4" />
      </a>
    </section>
  )
}

type Owner = { isPublic: boolean; live: boolean }

function ProfileView({ profile, owner }: { profile: Profile; owner?: Owner }) {
  const [sharing, setSharing] = useState<MergedPr | null>(null)
  const name = profile.name || profile.login
  const repos = new Set(profile.merged.map((p) => p.repo)).size
  const lines = profile.merged.reduce((n, p) => n + p.additions + p.deletions, 0)
  const first = profile.merged[0]

  return (
    <div className="mx-auto grid max-w-3xl gap-6">
      {owner && <OwnerBar owner={owner} onShare={first ? () => setSharing(first) : undefined} />}

      <header className="flex items-center gap-4">
        {profile.avatarUrl && (
          <img
            src={profile.avatarUrl}
            onError={(e) => (e.currentTarget.hidden = true)}
            alt=""
            width={72}
            height={72}
            className="size-[72px] rounded-full border border-line2"
          />
        )}
        <div className="min-w-0">
          <h1 className="truncate text-2xl font-bold tracking-tight">{name}</h1>
          <p className="text-sm text-soft">
            <a
              href={`https://github.com/${profile.login}`}
              target="_blank"
              rel="noopener noreferrer"
              className="font-mono hover:text-ink hover:underline"
            >
              @{profile.login}
            </a>
            {profile.firstMergedAt && <> · open-source contributor since {day(profile.firstMergedAt)}</>}
          </p>
        </div>
      </header>

      <dl className="grid grid-cols-3 gap-3">
        <Stat value={profile.merged.length} label={profile.merged.length === 1 ? 'merged PR' : 'merged PRs'} />
        <Stat value={repos} label={repos === 1 ? 'project' : 'projects'} />
        <Stat value={lines} label="lines changed" />
      </dl>

      {profile.merged.length === 0 ? (
        <p className="card p-6 text-sm text-soft">
          No merged pull requests yet. Track yours on{' '}
          <a href={MERGE_PATH} onClick={onLinkClick} className="text-sky underline underline-offset-2">
            My PRs
          </a>
          ; it shows up here once it is merged.
        </p>
      ) : (
        <section aria-labelledby="merged-heading" className="card p-5">
          <h2 id="merged-heading" className="text-sm font-semibold text-soft">
            Merged pull requests
          </h2>
          <ol className="mt-3 grid gap-2">
            {[...profile.merged].reverse().map((pr) => (
              <li key={pr.url}>
                <a
                  href={pr.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="group flex items-start gap-3 rounded-xl border border-line bg-bg2 p-3 transition-colors hover:border-line2 hover:bg-card2 focus-visible:outline-2 focus-visible:outline-mint"
                >
                  <GitMerge aria-hidden className="mt-0.5 size-4 shrink-0 text-merge" />
                  <span className="min-w-0 flex-1">
                    <span className="block font-mono text-xs text-mute">
                      {pr.repo} · #{pr.number}
                    </span>
                    <span className="block text-sm font-semibold break-words">{pr.title}</span>
                    <span className="mt-1 block text-xs text-mute">
                      Merged {day(pr.mergedAt)} · +{pr.additions} −{pr.deletions} in {pr.changedFiles}{' '}
                      {pr.changedFiles === 1 ? 'file' : 'files'}
                      {pr === first && ' · first merge'}
                    </span>
                  </span>
                  <ArrowUpRight aria-hidden className="size-4 shrink-0 text-mute group-hover:text-ink" />
                </a>
              </li>
            ))}
          </ol>
          <p className="mt-3 text-xs text-mute">
            Each PR was checked against GitHub: opened by @{profile.login}, merged.
          </p>
        </section>
      )}

      {!owner && (
        <section className="card flex flex-wrap items-center justify-between gap-4 p-5">
          <p className="text-sm text-soft">
            Want your own first merge? FirstMerge finds beginner issues in projects that reply to newcomers fast.
          </p>
          <a href={pickPath()} onClick={onLinkClick} className={buttonVariants()}>
            Find your first issue <ArrowRight aria-hidden className="size-4" />
          </a>
        </section>
      )}

      {sharing && owner && (
        <ShareDialog
          name={name}
          login={profile.login}
          pr={sharing}
          first={sharing === first}
          onClose={() => setSharing(null)}
        />
      )}
    </div>
  )
}

function OwnerBar({ owner, onShare }: { owner: Owner; onShare?: () => void }) {
  const text = !owner.isPublic
    ? 'Only you can see this page. Your profile is private.'
    : owner.live
      ? 'Your profile is public.'
      : 'Your profile is public. The public page goes live with the next update, within a few hours.'
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sky/30 bg-sky/5 px-4 py-3 text-sm">
      <p className="text-soft">{text}</p>
      {onShare && (
        <Button size="sm" onClick={onShare}>
          <Share2 aria-hidden className="size-4" />
          {owner.isPublic ? 'Share' : 'Share and make public'}
        </Button>
      )}
    </div>
  )
}

function Stat({ value, label }: { value: number; label: string }) {
  return (
    <div className="card p-4">
      <dd className="text-2xl font-bold tabular-nums">{value.toLocaleString('en')}</dd>
      <dt className="text-xs text-soft">{label}</dt>
    </div>
  )
}
