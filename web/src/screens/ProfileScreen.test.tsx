import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { daysToMerge } from '@/lib/profile'
import { ProfileScreen } from '@/screens/ProfileScreen'
import { profileJson } from '@/test/fixtures'

function renderProfile(login = 'new-dev') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <ProfileScreen login={login} />
    </QueryClientProvider>,
  )
}

const notFound = () => new Response('missing', { status: 404 })

afterEach(() => {
  vi.unstubAllGlobals()
  document.cookie = 'fm_signed_in=; Max-Age=0; Path=/'
  document.cookie = 'XSRF-TOKEN=; Max-Age=0; Path=/'
})

describe('ProfileScreen', () => {
  it('shows a public profile from the static file, never the API', async () => {
    const fetch = vi.fn(async (url: string) =>
      url === '/data/profiles/new-dev.json' ? Response.json(profileJson()) : notFound(),
    )
    vi.stubGlobal('fetch', fetch)
    const { container } = renderProfile()
    expect(await screen.findByRole('heading', { name: 'New Dev' })).toBeInTheDocument()
    expect(screen.getByText(/contributor since dec 20, 2026/i)).toBeInTheDocument()
    expect(screen.getByText('merged PRs').previousSibling).toHaveTextContent('2')
    expect(screen.getByText('projects').previousSibling).toHaveTextContent('2')
    const list = screen.getByRole('region', { name: 'Merged pull requests' })
    const items = within(list).getAllByRole('listitem')
    expect(items[0]).toHaveTextContent('acme/shop · #7') // newest first
    expect(items[1]).toHaveTextContent('first merge')
    expect(container.querySelector('script')).toBeNull()
    expect(screen.getByRole('link', { name: /find your first issue/i })).toBeInTheDocument()
    expect(fetch.mock.calls.map(([u]) => u)).toEqual(['/data/profiles/new-dev.json'])
  })

  it('says so when there is no public profile', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => notFound()),
    )
    renderProfile('someone')
    expect(await screen.findByRole('heading', { name: '@someone has no public profile yet' })).toBeInTheDocument()
  })

  it('shows the owner a private preview, and makes it public from the share dialog', async () => {
    document.cookie = 'fm_signed_in=1; Path=/'
    document.cookie = 'XSRF-TOKEN=tok; Path=/'
    let isPublic = false
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/me') return Response.json({ login: 'New-Dev', name: 'New Dev', avatarUrl: null })
      if (url === '/api/me/profile') {
        if (init?.method === 'PUT') isPublic = JSON.parse(String(init.body)).isPublic
        return Response.json({ isPublic, profile: profileJson() })
      }
      return notFound()
    })
    vi.stubGlobal('fetch', fetch)
    renderProfile()
    expect(await screen.findByText('Only you can see this page. Your profile is private.')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Share and make public' }))
    const dialog = await screen.findByRole('dialog', { name: 'Share your merged PR' })
    expect(
      within(dialog).getByRole('heading', { name: /new dev got their first pr merged into fast-java/i }),
    ).toBeInTheDocument()
    expect(within(dialog).getByText('2 days')).toBeInTheDocument()
    expect(within(dialog).queryByRole('link', { name: /linkedin/i })).toBeNull()

    await userEvent.click(within(dialog).getByRole('button', { name: 'Make my profile public' }))
    const share = await within(dialog).findByRole('link', { name: /share on linkedin/i })
    expect(share.getAttribute('href')).toBe(
      `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(`${window.location.origin}/u/New-Dev`)}`,
    )
    const put = fetch.mock.calls.find(([, init]) => init?.method === 'PUT')!
    expect(new Headers(put[1]!.headers).get('X-XSRF-TOKEN')).toBe('tok')
    expect(await screen.findByText(/goes live with the next update/i)).toBeInTheDocument()
  })
})

describe('daysToMerge', () => {
  it.each([
    ['2026-12-20T09:00:00Z', '2026-12-20T18:00:00Z', 'same day'],
    ['2026-12-20T09:00:00Z', '2026-12-21T10:00:00Z', '1 day'],
    ['2026-12-18T09:00:00Z', '2026-12-20T10:00:00Z', '2 days'],
  ])('%s to %s is %s', (createdAt, mergedAt, expected) => {
    expect(daysToMerge({ createdAt, mergedAt })).toBe(expected)
  })
})
