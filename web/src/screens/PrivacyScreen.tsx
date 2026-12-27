import { ArrowLeft, ArrowUpRight, ShieldCheck, Trash2, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { SignInLink } from '@/components/SignInLink'
import { Button } from '@/components/ui/button'
import { ApiError, deleteMyData, hasSessionHint } from '@/lib/auth'
import { onLinkClick, pickPath, PRIVACY_PATH } from '@/lib/route'
import { OPT_OUT_URL, REPO_URL } from '@/lib/site'

const UPDATED = '26 December 2026'

/**
 * What FirstMerge keeps and how to delete it (D28). A static page: it never calls the API,
 * except for "Delete my data" when the visitor is signed in.
 */
export function PrivacyScreen() {
  const deleted = new URLSearchParams(window.location.search).has('deleted')

  useEffect(() => {
    const previous = document.title
    document.title = 'Privacy · FirstMerge'
    return () => {
      document.title = previous
    }
  }, [])

  return (
    <article className="mx-auto max-w-[760px]">
      <a
        href={pickPath()}
        onClick={onLinkClick}
        className="inline-flex items-center gap-2 text-sm text-soft transition-colors hover:text-ink"
      >
        <ArrowLeft aria-hidden className="size-4" /> All issues
      </a>
      <p className="mt-6 text-xs font-bold tracking-[0.14em] text-mint uppercase">Privacy</p>
      <h1 className="mt-2 text-[clamp(28px,4vw,40px)] leading-tight font-extrabold tracking-tight">
        What FirstMerge keeps, and how to delete it
      </h1>
      <p className="mt-3 text-[15px] text-soft">
        FirstMerge is a free project run by one person. It keeps as little as it can, shows no ads and sells nothing.
        Updated {UPDATED}.
      </p>

      {deleted && (
        <p
          role="status"
          className="mt-6 flex items-start gap-2 rounded-xl border border-mint/40 bg-mint/10 p-4 text-sm"
        >
          <ShieldCheck aria-hidden className="mt-0.5 size-4 flex-none text-mint" />
          Your data is deleted and you are signed out everywhere. A public profile page disappears with the next update,
          usually within 5 hours.
        </p>
      )}

      <Section title="Browsing without signing in">
        <p>
          No account, no cookies, no analytics, no trackers. The pages and the issue data are static files served by
          Vercel, which keeps short-lived server logs, as every host does.
        </p>
        <p>
          Your browser remembers a few things on your own device, never sent anywhere: the stacks you picked, the Build
          checklist you ticked, which merges already got their confetti, and, while you sign in, the page to come back
          to. Clearing your site data removes them.
        </p>
      </Section>

      <Section title="When you sign in with GitHub">
        <p>
          FirstMerge asks GitHub for no permissions, so it gets only your public profile. It keeps your GitHub user id,
          login, name, avatar link, and when you first and last signed in.
        </p>
        <p>
          Three cookies keep you signed in for 30 days: a session cookie the page cannot read,{' '}
          <code className="font-mono text-[13px]">fm_signed_in</code>, which only says that you are signed in, and{' '}
          <code className="font-mono text-[13px]">XSRF-TOKEN</code>, which proves a change comes from this site.
        </p>
        <p>It never sees or keeps your GitHub token, your email, your private repositories or your code.</p>
      </Section>

      <Section title="Pull requests you track">
        <p>
          For each one: the repo, number, title, link, state, checks, size, dates, and the review comments as the
          maintainers wrote them on GitHub. All of it is public on GitHub, and FirstMerge refreshes it every few hours
          with its own token.
        </p>
        <p>
          To explain a review in plain words, the review text, the file paths and lines it comments on, and the
          reviewer&apos;s login are sent to an AI provider: Groq, Google Gemini or GitHub Models, whichever answers
          first. Your account details are never sent. The explanation is kept with the PR.
        </p>
      </Section>

      <Section title="Your public profile">
        <p>
          Off unless you turn it on. When it is on, a page at{' '}
          <code className="font-mono text-[13px]">/u/your-login</code> shows your merged PRs, your GitHub name and your
          avatar. Turn it off and the page goes away with the next update, usually within 5 hours.
        </p>
      </Section>

      <Section title="Where it lives">
        <p>
          The database is Postgres on Neon, the server runs on Render, the pages on Vercel, and scheduled jobs on GitHub
          Actions. Nothing is sold or shared, apart from the review text sent to the AI provider above.
        </p>
        <p>
          The database is backed up every night, encrypted, and each backup is deleted after 14 days. So data you delete
          leaves the database at once, public pages usually within 5 hours, and the backups within 14 days. The
          job that publishes public profiles keeps its own copy for 2 days. If a data job fails, the owner is alerted
          and the next good run removes it.
        </p>
      </Section>

      <Section title="Delete your data">
        <p>
          This removes your account, your tracked PRs and their explanations, and signs you out on every device, right
          away. Your GitHub account is not touched.
        </p>
        {deleted ? null : hasSessionHint() ? (
          <DeleteMyData />
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <SignInLink />
            <span className="text-mute">Sign in first, so we know whose data to delete.</span>
          </div>
        )}
      </Section>

      <Section title="For maintainers">
        <p>
          FirstMerge lists public repos that label beginner issues, and never posts on GitHub for its users. If you do
          not want your repo listed, ask and it is hidden at the next update, usually within 5 hours. From then on nothing in it
          is fetched again, including pull requests people were already tracking.
        </p>
        <p>
          <a
            href={OPT_OUT_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-sky hover:underline"
          >
            Remove my repo <ArrowUpRight aria-hidden className="size-3.5" />
            <span className="sr-only">(opens GitHub in a new tab)</span>
          </a>
        </p>
      </Section>

      <Section title="Questions">
        <p>
          Open an issue on{' '}
          <a href={REPO_URL} target="_blank" rel="noopener noreferrer" className="text-sky underline underline-offset-2">
            GitHub<span className="sr-only"> (opens in a new tab)</span>
          </a>
          . The code that does all of the above is there too.
        </p>
      </Section>
    </article>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-9">
      <h2 className="text-lg font-bold tracking-tight">{title}</h2>
      <div className="mt-2.5 grid gap-3 text-[15px] leading-relaxed text-soft">{children}</div>
    </section>
  )
}

/** The button and its confirmation. Cancel has the focus, so Enter never deletes by accident. */
function DeleteMyData() {
  const [asking, setAsking] = useState(false)
  return (
    <div>
      <Button
        variant="ghost"
        size="sm"
        onClick={() => setAsking(true)}
        className="border-danger/50 text-danger hover:bg-danger/10"
      >
        <Trash2 aria-hidden className="size-4" />
        Delete my data
      </Button>
      {asking && <ConfirmDelete onClose={() => setAsking(false)} />}
    </div>
  )
}

function ConfirmDelete({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Opened once on mount; no close() in a cleanup (StrictMode would fire "close" and unmount it).
  useEffect(() => {
    const dialog = ref.current
    if (dialog && !dialog.open) dialog.showModal()
    // Start on Cancel, so a stray Enter never deletes.
    cancel.current?.focus()
  }, [])

  const confirm = async () => {
    setBusy(true)
    setError(null)
    try {
      await deleteMyData()
      // A full load, so every cached query and the header forget the account.
      window.location.assign(`${PRIVACY_PATH}?deleted=1`)
    } catch (e) {
      setBusy(false)
      setError(e instanceof ApiError ? e.message : 'The server did not answer. Try again in a minute.')
    }
  }

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-labelledby="delete-title"
      aria-describedby="delete-body"
      className="m-auto w-[min(460px,92vw)] rounded-2xl border border-line2 bg-card p-5 text-ink backdrop:bg-[#03060ecc] backdrop:backdrop-blur-sm"
    >
      <h2 id="delete-title" className="text-lg font-bold">
        Delete your FirstMerge data?
      </h2>
      <p id="delete-body" className="mt-2 text-sm text-soft">
        Your account, tracked PRs and their explanations are removed now, and you are signed out everywhere. This cannot
        be undone. Your GitHub account is not touched.
      </p>
      {error && (
        <p role="alert" className="mt-3 text-sm text-amber">
          {error}
        </p>
      )}
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <form method="dialog">
          <Button ref={cancel} variant="ghost" size="sm" type="submit" disabled={busy}>
            <X aria-hidden className="size-4" />
            Cancel
          </Button>
        </form>
        <Button
          size="sm"
          onClick={confirm}
          disabled={busy}
          className="from-danger to-danger text-[#1a0508] shadow-none hover:shadow-none"
        >
          <Trash2 aria-hidden className="size-4" />
          {busy ? 'Deleting…' : 'Delete my data'}
        </Button>
      </div>
    </dialog>
  )
}
