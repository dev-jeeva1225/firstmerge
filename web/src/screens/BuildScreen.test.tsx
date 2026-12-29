import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BuildScreen } from '@/screens/BuildScreen'
import { CATALOG_REPOS, trackedPrJson } from '@/test/fixtures'

function renderBuild(seed?: (client: QueryClient) => void) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  seed?.(client)
  return render(
    <QueryClientProvider client={client}>
      <BuildScreen repo="acme/fast-java" issue={11} />
    </QueryClientProvider>,
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
  document.cookie = 'fm_signed_in=; Max-Age=0; Path=/'
  document.cookie = 'XSRF-TOKEN=; Max-Age=0; Path=/'
  localStorage.clear()
  window.history.replaceState(null, '', '/')
})

describe('BuildScreen', () => {
  it('works without a tour: back to all issues, the title from the loaded catalogue', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 404 })))
    renderBuild((c) => c.setQueryData(['catalog'], { generatedAt: '2026-12-29T00:00:00Z', repos: CATALOG_REPOS, dropped: 0 }))
    expect(screen.getByText('Quiet issue')).toBeInTheDocument()
    expect(await screen.findByRole('link', { name: 'All issues' })).toHaveAttribute('href', expect.stringMatching(/^\/(\?|$)/))
    expect(screen.getByText(/search the repo for its error message/)).toBeInTheDocument()
  })

  it('leaves the plan to the user and asks to sign in before tracking', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 404 })),
    )
    renderBuild()
    expect(screen.getByText(/My plan: \[one sentence in your own words\]/)).toBeInTheDocument()
    const signIn = screen.getByRole('link', {
      name: /sign in with github to track it/i,
    })
    expect(signIn).toHaveAttribute('href', '/oauth2/authorization/github')
  })

  it('keeps checklist ticks for this issue', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 404 })),
    )
    const user = userEvent.setup()
    const { unmount } = renderBuild()
    await user.click(screen.getByRole('checkbox', { name: /fork the repo/i }))
    expect(screen.getByText('1/6 done')).toBeInTheDocument()
    unmount()
    renderBuild()
    expect(screen.getByRole('checkbox', { name: /fork the repo/i })).toBeChecked()
  })

  it('checks the link before asking the API, then tracks the PR and opens Merge', async () => {
    document.cookie = 'fm_signed_in=1; Path=/'
    document.cookie = 'XSRF-TOKEN=tok; Path=/'
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/me/prs' && init?.method === 'POST') return Response.json(trackedPrJson(), { status: 201 })
      return new Response(null, { status: 404 })
    })
    vi.stubGlobal('fetch', fetch)
    const user = userEvent.setup()
    renderBuild()
    const input = screen.getByLabelText('Your pull request link')
    await user.type(input, 'https://github.com/acme/fast-java/issues/11')
    await user.click(screen.getByRole('button', { name: /track my pr/i }))
    expect(screen.getByRole('alert')).toHaveTextContent(/paste a pull request link/i)
    expect(fetch).not.toHaveBeenCalledWith('/api/me/prs', expect.anything())

    await user.clear(input)
    await user.type(input, 'https://github.com/acme/fast-java/pull/91')
    await user.click(screen.getByRole('button', { name: /track my pr/i }))
    await vi.waitFor(() => expect(window.location.pathname).toBe('/merge'))
    expect(fetch).toHaveBeenCalledWith(
      '/api/me/prs',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          url: 'https://github.com/acme/fast-java/pull/91',
        }),
        headers: expect.objectContaining({ 'X-XSRF-TOKEN': 'tok' }),
      }),
    )
  })
})
