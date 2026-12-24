import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MergeScreen } from '@/screens/MergeScreen'
import { trackedPrJson } from '@/test/fixtures'

function renderMerge() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <MergeScreen />
    </QueryClientProvider>,
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
  document.cookie = 'fm_signed_in=; Max-Age=0; Path=/'
  document.cookie = 'XSRF-TOKEN=; Max-Age=0; Path=/'
})

describe('MergeScreen', () => {
  it('asks anonymous visitors to sign in and never calls the API', () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    renderMerge()
    expect(screen.getByRole('link', { name: /sign in with github/i })).toBeInTheDocument()
    expect(fetch).not.toHaveBeenCalled()
  })

  it("shows each PR's timeline, with the maintainer's words as plain text", async () => {
    document.cookie = 'fm_signed_in=1; Path=/'
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json([trackedPrJson()])),
    )
    const { container } = renderMerge()
    const card = await screen.findByRole('article', {
      name: /return 400 for a negative quantity/i,
    })
    expect(within(card).getByText('Changes requested')).toBeInTheDocument()
    expect(within(card).getByText('Pull request opened')).toBeInTheDocument()
    expect(within(card).getByText(/\+42 −3 in 3 files · closes #11/)).toBeInTheDocument()
    expect(within(card).getByText('Checks passed')).toBeInTheDocument()
    expect(within(card).getByText('@maint asked for changes')).toBeInTheDocument()
    expect(within(card).getByText('src/Order.java:12')).toBeInTheDocument()
    expect(within(card).getByText(/please add a test\. <img src=x onerror=alert\(1\)>/i)).toBeInTheDocument()
    expect(container.querySelector('img')).toBeNull()
  })

  it('celebrates a merge and lets the user stop tracking', async () => {
    document.cookie = 'fm_signed_in=1; Path=/'
    document.cookie = 'XSRF-TOKEN=tok; Path=/'
    const merged = trackedPrJson({
      state: 'MERGED',
      mergedAt: '2026-12-24T07:00:00Z',
      mergedBy: 'sara',
      reviewDecision: 'APPROVED',
    })
    const fetch = vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === 'DELETE' ? new Response(null, { status: 204 }) : Response.json([merged]),
    )
    vi.stubGlobal('fetch', fetch)
    const user = userEvent.setup()
    renderMerge()
    expect(await screen.findByText('Merged 🎉')).toBeInTheDocument()
    expect(screen.getByText(/by @sara · you are now a contributor to acme\/fast-java/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Refresh' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Stop tracking' }))
    await vi.waitFor(() => expect(screen.queryByRole('article')).not.toBeInTheDocument())
    expect(fetch).toHaveBeenCalledWith('/api/me/prs/1', expect.objectContaining({ method: 'DELETE' }))
  })
})
