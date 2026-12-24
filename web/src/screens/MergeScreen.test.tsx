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
    expect(within(card).getByText('Comment 1 · src/Order.java:12')).toBeInTheDocument()
    expect(within(card).getByText(/please add a test\. <img src=x onerror=alert\(1\)>/i)).toBeInTheDocument()
    expect(container.querySelector('img')).toBeNull()
  })

  it('shows the plain-words explanation above the review, as text', async () => {
    document.cookie = 'fm_signed_in=1; Path=/'
    const pr = trackedPrJson()
    pr.reviews[0] = {
      ...pr.reviews[0],
      explanation: {
        summary: 'Maint wants a test before merging. <b>bold</b>',
        actions: [
          { text: 'Add `@Min(0)` to the quantity field.', comment: 1 },
          { text: 'Add a test for a negative quantity.', comment: null },
          { text: 'Rename the field as comment 1 says.', comment: 1 },
        ],
      },
    } as (typeof pr.reviews)[0]
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json([pr])),
    )
    const { container } = renderMerge()
    const plain = await screen.findByRole('region', { name: 'The review in plain words' })
    expect(within(plain).getByText(/maint wants a test before merging\. <b>bold<\/b>/i)).toBeInTheDocument()
    expect(container.querySelector('b')).toBeNull()
    const items = within(plain).getAllByRole('listitem')
    expect(items).toHaveLength(3)
    expect(within(items[0]).getByText('@Min(0)').tagName).toBe('CODE')
    expect(items[0]).toHaveTextContent('(comment 1 · src/Order.java:12)')
    expect(items[2]).toHaveTextContent(/says\.\s*\(src\/Order\.java:12\)$/)
    expect(within(plain).getByText(/written by ai/i)).toBeInTheDocument()
  })

  it('drops a malformed explanation but still shows the PR', async () => {
    document.cookie = 'fm_signed_in=1; Path=/'
    const pr = trackedPrJson()
    pr.reviews[0] = { ...pr.reviews[0], explanation: { summary: '', actions: 'nope' } } as (typeof pr.reviews)[0]
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json([pr])),
    )
    renderMerge()
    expect(await screen.findByRole('article', { name: /return 400/i })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'The review in plain words' })).toBeNull()
  })

  it('opens the share card for a merged PR', async () => {
    document.cookie = 'fm_signed_in=1; Path=/'
    const merged = trackedPrJson({ state: 'MERGED', mergedAt: '2026-12-23T10:00:00Z', mergedBy: 'sara' })
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        url === '/api/me'
          ? Response.json({ login: 'new-dev', name: null, avatarUrl: null })
          : url === '/api/me/profile'
            ? Response.json({ isPublic: true, profile: { schemaVersion: 1, login: 'new-dev', name: null, avatarUrl: null, firstMergedAt: null, merged: [] } })
            : Response.json([merged]),
      ),
    )
    renderMerge()
    await userEvent.click(await screen.findByRole('button', { name: 'Share your merge' }))
    const dialog = await screen.findByRole('dialog', { name: 'Share your merged PR' })
    expect(within(dialog).getByRole('heading', { name: /new-dev got their first pr merged into fast-java/i })).toBeInTheDocument()
    expect(within(dialog).getByText('1 review')).toBeInTheDocument()
    expect(await within(dialog).findByRole('link', { name: /share on linkedin/i })).toBeInTheDocument()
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
