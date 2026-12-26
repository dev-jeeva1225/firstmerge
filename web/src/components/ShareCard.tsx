import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Copy, GitMerge, Share2, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { buttonVariants } from '@/components/ui/button-variants'
import { ApiError } from '@/lib/auth'
import {
  daysToMerge,
  fetchMyProfile,
  linkedInShareUrl,
  type MergedPr,
  profileUrl,
  setProfilePublic,
} from '@/lib/profile'

type CardProps = { name: string; login: string; pr: MergedPr; first: boolean }

const repoName = (repo: string) => repo.split('/')[1]
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** The "first merged PR" card (prototype v2). Every number on it comes from GitHub. */
export function ShareCard({ name, login, pr, first }: CardProps) {
  return (
    <div className="share-card rounded-[22px] border border-merge/40 p-6 sm:p-7">
      <p className="flex items-center gap-1.5 text-xs font-extrabold tracking-[1px] text-merge uppercase">
        <GitMerge aria-hidden className="size-3.5" />
        {first ? 'First merged PR' : 'Merged PR'}
      </p>
      <h2 className="mt-2.5 text-2xl leading-tight font-bold tracking-tight text-balance sm:text-[28px]">
        {name} got {first ? 'their first PR' : 'a PR'} merged into{' '}
        <span className="text-mint">{repoName(pr.repo)}</span>
      </h2>
      <p className="mt-1.5 text-sm text-soft">
        “{pr.title}” · #{pr.number}
      </p>
      <dl className="my-5 grid grid-cols-3 gap-2.5">
        <Stat value={daysToMerge(pr)} label="opened → merged" />
        <Stat value={plural(pr.changedFiles, 'file')} label={`+${pr.additions} −${pr.deletions} lines`} />
        <Stat value={plural(pr.reviews, 'review')} label="before merge" />
      </dl>
      <p className="font-mono text-xs text-mute">
        {window.location.host}/u/{login}
      </p>
    </div>
  )
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div className="rounded-xl border border-white/8 bg-white/3 p-2.5">
      <dd className="text-lg font-bold sm:text-xl">{value}</dd>
      <dt className="text-xs text-soft">{label}</dt>
    </div>
  )
}

/**
 * The share dialog for one merged PR. The link works only for a public profile, so the one primary action is
 * "Make my profile public" until it is, then "Share on LinkedIn".
 */
export function ShareDialog({ onClose, ...card }: CardProps & { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const client = useQueryClient()
  const mine = useQuery({ queryKey: ['my-profile'], queryFn: ({ signal }) => fetchMyProfile(signal) })
  const toggle = useMutation({
    mutationFn: setProfilePublic,
    onSuccess: (data) => client.setQueryData(['my-profile'], data),
  })
  const [copied, setCopied] = useState(false)
  const url = profileUrl(card.login)

  // Opened once on mount. No close() in a cleanup: that fires "close", which would unmount the
  // dialog again under StrictMode's double effects. Unmounting removes it anyway.
  useEffect(() => {
    const dialog = ref.current
    if (dialog && !dialog.open) dialog.showModal()
  }, [])

  const copy = async () => {
    await navigator.clipboard.writeText(url)
    setCopied(true)
  }

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-labelledby="share-title"
      className="m-auto w-[min(560px,92vw)] bg-transparent p-0 text-ink backdrop:bg-[#03060ecc] backdrop:backdrop-blur-sm"
    >
      <h2 id="share-title" className="sr-only">
        Share your merged PR
      </h2>
      <ShareCard {...card} />
      <div className="mt-3 grid gap-3 rounded-2xl border border-line bg-card p-4 text-sm">
        {mine.isPending ? (
          <p role="status" className="text-mute">
            Checking your profile…
          </p>
        ) : mine.data?.isPublic ? (
          <>
            <p className="text-soft">
              Your profile is public. Anyone with the link sees your merged PRs; the page updates every few hours.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <a
                href={linkedInShareUrl(url)}
                target="_blank"
                rel="noopener noreferrer"
                className={buttonVariants({ size: 'sm' })}
              >
                <Share2 aria-hidden className="size-4" />
                Share on LinkedIn
              </a>
              <Button variant="ghost" size="sm" onClick={copy}>
                {copied ? <Check aria-hidden className="size-4" /> : <Copy aria-hidden className="size-4" />}
                {copied ? 'Link copied' : 'Copy link'}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => toggle.mutate(false)}
                disabled={toggle.isPending}
                className="ml-auto"
              >
                Make private
              </Button>
            </div>
          </>
        ) : (
          <>
            <p className="text-soft">
              Your profile is private, so this link would show nothing. Make it public to share it: it lists your merged
              PRs on listed repos, your GitHub name and avatar, nothing else.
            </p>
            <div>
              <Button size="sm" onClick={() => toggle.mutate(true)} disabled={toggle.isPending || mine.isError}>
                Make my profile public
              </Button>
            </div>
          </>
        )}
        {(toggle.error || mine.error) && (
          <p role="alert" className="text-amber">
            {(toggle.error ?? mine.error) instanceof ApiError
              ? (toggle.error ?? mine.error)?.message
              : 'That did not work. Try again in a minute.'}
          </p>
        )}
      </div>
      <form method="dialog" className="mt-3 flex justify-end">
        <Button variant="ghost" size="sm" type="submit">
          <X aria-hidden className="size-4" />
          Close
        </Button>
      </form>
    </dialog>
  )
}
