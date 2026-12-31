import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PickScreen } from '@/screens/PickScreen'
import { issue, repo } from '@/test/fixtures'

const day = (n: number) => ({ createdAt: `2026-12-${String(n).padStart(2, '0')}T00:00:00Z` })
const REPOS = [
  repo('acme/java', { issues: [issue(1, { title: 'Old java', ...day(1) }), issue(2, { title: 'New java', ...day(20) })] }),
  repo('acme/py', { stack: ['Python'], issues: [issue(3, { title: 'Mid python', ...day(10) })] }),
]
const catalog = { generatedAt: '2026-12-23T00:00:00Z', repos: REPOS, dropped: 0 }

const list = () => screen.findByRole('region', { name: 'Newest free issues' })
const titles = async () =>
  within(await list()).getAllByRole('link').map((a) => a.querySelector('span')?.textContent)

describe('Newest view', () => {
  beforeEach(() => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-23T00:00:00Z'))
    window.history.replaceState(null, '', '/')
  })
  afterEach(() => vi.restoreAllMocks())

  it('shows free issues from all repos, newest first, with the repo and the opened date', async () => {
    const user = userEvent.setup()
    render(<PickScreen catalog={catalog} />)
    await user.click(screen.getByRole('button', { name: 'Newest' }))
    expect(await titles()).toEqual(['New java', 'Mid python', 'Old java'])
    const first = within(await list()).getAllByRole('link')[0]
    expect(first).toHaveTextContent('acme/java')
    expect(first).toHaveTextContent('opened 3 days ago')
  })

  it('follows the stack filter', async () => {
    const user = userEvent.setup()
    render(<PickScreen catalog={catalog} />)
    await user.click(screen.getByRole('button', { name: 'Newest' }))
    await user.click(screen.getByRole('button', { name: 'Python' }))
    await waitFor(async () => expect(await titles()).toEqual(['Mid python']))
  })

  it('leads to the tour when there is one, else to Build', async () => {
    window.history.replaceState(null, '', '/?view=newest')
    render(<PickScreen catalog={catalog} tours={{ full: new Set(['acme/java#2']), keyword: new Set() }} />)
    const region = await list()
    expect(within(region).getByRole('link', { name: /new java/i })).toHaveAttribute('href', '/understand/acme/java/2')
    expect(within(region).getByRole('link', { name: /mid python/i })).toHaveAttribute('href', '/build/acme/py/3')
  })

  it('is kept in the URL, so Back and shared links open it again', async () => {
    const user = userEvent.setup()
    const { unmount } = render(<PickScreen catalog={catalog} />)
    await user.click(screen.getByRole('button', { name: 'Newest' }))
    expect(window.location.search).toContain('view=newest')
    unmount()
    render(<PickScreen catalog={catalog} />)
    expect(screen.getByRole('button', { name: 'Newest' })).toHaveAttribute('aria-pressed', 'true')
    await user.click(screen.getByRole('button', { name: 'List' }))
    expect(window.location.search).not.toContain('view')
  })

  it('a shared Newest link ignores the stacks saved from an earlier visit', async () => {
    window.localStorage.setItem('fm.stacks', 'Python')
    window.history.replaceState(null, '', '/?view=newest')
    render(<PickScreen catalog={catalog} />)
    expect(await titles()).toHaveLength(3)
  })

  it('comes before the best match in reading order, so phones show it without scrolling past the panel', async () => {
    window.history.replaceState(null, '', '/?view=newest')
    render(<PickScreen catalog={catalog} />)
    const panel = screen.getByRole('complementary', { name: 'Best match' })
    expect(panel.compareDocumentPosition(await list()) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy()
  })

  it('shows 20 issues a page', async () => {
    const user = userEvent.setup()
    const many = Array.from({ length: 25 }, (_, i) => repo(`acme/r${i}`, { issues: [issue(100 + i)] }))
    window.history.replaceState(null, '', '/?view=newest')
    render(<PickScreen catalog={{ ...catalog, repos: many }} />)
    expect(await titles()).toHaveLength(20)
    await user.click(within(await list()).getByRole('button', { name: 'Next' }))
    expect(await titles()).toHaveLength(5)
    expect(screen.getByText('Showing issues 21 to 25 of 25')).toBeInTheDocument()
  })

  it('falls back to the last page when fresh data makes the list shorter', async () => {
    const user = userEvent.setup()
    const many = Array.from({ length: 25 }, (_, i) => repo(`acme/r${i}`, { issues: [issue(100 + i)] }))
    window.history.replaceState(null, '', '/?view=newest')
    const { rerender } = render(<PickScreen catalog={{ ...catalog, repos: many }} />)
    await user.click(within(await list()).getByRole('button', { name: 'Next' }))
    rerender(<PickScreen catalog={{ ...catalog, repos: many.slice(0, 10) }} />)
    expect(await titles()).toHaveLength(10)
  })

  it('says so when no free issue fits', async () => {
    window.history.replaceState(null, '', '/?view=newest&stacks=React')
    render(<PickScreen catalog={catalog} />)
    expect(await list()).toHaveTextContent('No free issue matches these skills yet.')
  })
})

describe('opened date', () => {
  afterEach(() => vi.restoreAllMocks())

  it('is shown on the best match and on the other issues of the repo', () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-23T00:00:00Z'))
    window.history.replaceState(null, '', '/?repo=acme%2Fjava')
    render(<PickScreen catalog={catalog} />)
    const panel = screen.getByRole('complementary', { name: 'Best match' })
    expect(within(panel).getByText(/nobody has claimed it/i)).toHaveTextContent('opened 22 days ago')
    expect(within(panel).getByRole('link', { name: /new java/i })).toHaveTextContent('opened 3 days ago')
  })
})
