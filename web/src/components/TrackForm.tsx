import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, LogIn } from 'lucide-react'
import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { buttonVariants } from '@/components/ui/button-variants'
import { ApiError, hasSessionHint, rememberReturn, ServerAsleep, SIGN_IN_URL } from '@/lib/auth'
import { MERGE_PATH, navigate } from '@/lib/route'
import { looksLikePrUrl, trackPr } from '@/lib/track'
import { cn } from '@/lib/utils'

/**
 * "Paste your PR link". Signed out, the one primary action is signing in (and coming back
 * here); signed in, it is tracking the PR, which then opens the Merge screen.
 */
export function TrackForm({ primary = true }: { primary?: boolean }) {
  const id = useId()
  const client = useQueryClient()
  const [url, setUrl] = useState('')
  const [hint, setHint] = useState<string | null>(null)
  const track = useMutation({
    mutationFn: trackPr,
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['prs'] })
      navigate(MERGE_PATH)
    },
  })

  if (!hasSessionHint()) {
    return (
      <div>
        <a href={SIGN_IN_URL} onClick={rememberReturn} className={cn(buttonVariants(), 'shine')}>
          <LogIn aria-hidden className="size-4" /> Sign in with GitHub to track it
        </a>
        <p className="mt-2.5 text-xs text-mute">
          GitHub tells us only your public profile. We never see your code or your token.
        </p>
      </div>
    )
  }

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!looksLikePrUrl(url)) {
      setHint('Paste a pull request link like https://github.com/owner/repo/pull/123.')
      return
    }
    setHint(null)
    track.mutate(url.trim())
  }
  const error =
    hint ??
    (track.error instanceof ApiError
      ? track.error.message
      : track.error instanceof ServerAsleep
        ? 'The server is waking up. Try again in a minute.'
        : track.error
          ? 'Could not track it. Try again.'
          : null)

  return (
    <form onSubmit={submit} noValidate>
      <label htmlFor={id} className="text-sm font-semibold">
        Your pull request link
      </label>
      <div className="mt-2 flex flex-wrap gap-2">
        <input
          id={id}
          type="url"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          placeholder="https://github.com/owner/repo/pull/123"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          className="min-w-0 flex-1 basis-64 rounded-xl border border-line2 bg-bg2 px-3 py-2 font-mono text-[13px] text-ink placeholder:text-mute focus-visible:border-mint/60 focus-visible:outline-2 focus-visible:outline-mint"
        />
        <Button type="submit" variant={primary ? 'primary' : 'ghost'} disabled={track.isPending} className="group">
          {track.isPending ? 'Checking on GitHub…' : 'Track my PR'}
          <ArrowRight aria-hidden className="size-4 transition-transform group-hover:translate-x-0.5" />
        </Button>
      </div>
      <p id={`${id}-error`} role="alert" className="mt-2 min-h-4 text-xs text-amber">
        {error}
      </p>
    </form>
  )
}
