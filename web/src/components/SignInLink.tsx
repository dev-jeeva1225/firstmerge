import { rememberReturn, SIGN_IN_URL } from '@/lib/auth'

/** Quiet on purpose: the one primary action on each screen belongs to the journey, not login. */
export function SignInLink({ failed = false }: { failed?: boolean }) {
  return (
    <span className="flex items-center gap-2 text-sm">
      {failed && <span className="hidden text-xs text-amber sm:inline">Sign-in failed.</span>}
      <a
        href={SIGN_IN_URL}
        onClick={rememberReturn}
        className="rounded-lg border border-line2 px-3 py-1.5 font-semibold whitespace-nowrap text-soft transition-colors hover:border-mint/50 hover:text-ink focus-visible:outline-2 focus-visible:outline-mint"
      >
        {failed ? 'Try again' : 'Sign in'}{' '}
        <span className="sr-only">with GitHub to track your pull requests</span>
      </a>
    </span>
  )
}
