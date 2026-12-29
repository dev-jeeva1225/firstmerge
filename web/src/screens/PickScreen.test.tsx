import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { PickScreen } from '@/screens/PickScreen'
import { CATALOG_REPOS } from '@/test/fixtures'

const catalog = { generatedAt: '2026-12-23T00:00:00Z', repos: CATALOG_REPOS, dropped: 0 }

describe('PickScreen', () => {
  it('without a tour, keeps the best issue in the journey: Build first, GitHub as a side link', () => {
    window.history.replaceState(null, '', '/?stacks=Java')
    render(<PickScreen catalog={catalog} />)
    const panel = screen.getByRole('complementary', { name: 'Best match' })
    expect(within(panel).getByRole('heading', { name: 'Quiet issue' })).toBeInTheDocument()
    expect(within(panel).getByRole('link', { name: /start on this issue/i })).toHaveAttribute(
      'href',
      '/build/acme/fast-java/11',
    )
    expect(within(panel).getByRole('link', { name: /read it on github/i })).toHaveAttribute(
      'href',
      'https://github.com/acme/fast-java/issues/11',
    )
    // The other issues without a tour go to Build too, never straight off the site.
    for (const link of within(panel).getAllByRole('link').filter((a) => a.closest('li'))) {
      expect(link.getAttribute('href')).toMatch(/^\/(build|understand)\//)
    }
    expect(within(panel).getByText('claimed')).toBeInTheDocument()
  })

  it('puts the best match before the map in reading order (phones, screen readers)', () => {
    window.history.replaceState(null, '', '/?stacks=Java')
    render(<PickScreen catalog={catalog} />)
    const panel = screen.getByRole('complementary', { name: 'Best match' })
    const map = screen.getByRole('application')
    expect(panel.compareDocumentPosition(map) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('filters by stack and keeps the choice in the URL', async () => {
    const user = userEvent.setup()
    render(<PickScreen catalog={catalog} />)
    await user.click(screen.getByRole('button', { name: 'List' }))
    expect(screen.getAllByRole('row')).toHaveLength(CATALOG_REPOS.length + 1)

    await user.click(screen.getByRole('button', { name: 'Python' }))
    expect(screen.getByRole('button', { name: 'Python' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getAllByRole('row')).toHaveLength(2)
    expect(window.location.search).toContain('stacks=Python')
  })

  it('explains why a closed repo has no suggestions', async () => {
    const user = userEvent.setup()
    render(<PickScreen catalog={catalog} />)
    await user.click(screen.getByRole('button', { name: 'List' }))
    await user.click(screen.getByRole('button', { name: /bigcorp\/engine/ }))
    // The panel swaps with an exit animation, so the new content arrives a moment later.
    expect(await screen.findByText(/only accepts PRs from its own team/i)).toBeInTheDocument()
    expect(window.location.search).toContain('repo=bigcorp%2Fengine')
  })

  it('drops a selection that the new filter hides, so it does not jump back', async () => {
    const user = userEvent.setup()
    window.history.replaceState(null, '', '/?repo=acme%2Fpy-tool')
    render(<PickScreen catalog={catalog} />)
    await user.click(screen.getByRole('button', { name: 'Java' }))
    expect(window.location.search).not.toContain('py-tool')
    await user.click(screen.getByRole('button', { name: 'Java' }))
    await waitFor(() =>
      expect(screen.getByRole('complementary', { name: 'Best match' })).toHaveTextContent('acme/web-ui'),
    )
  })

  it('a shared link wins over the stacks saved from an earlier visit', () => {
    window.localStorage.setItem('fm.stacks', 'Python')
    window.history.replaceState(null, '', '/?repo=acme%2Fslow-java')
    render(<PickScreen catalog={catalog} />)
    expect(screen.getByRole('complementary', { name: 'Best match' })).toHaveTextContent('acme/slow-java')
  })

  it('still works when the browser refuses to save preferences', async () => {
    const user = userEvent.setup()
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
    render(<PickScreen catalog={catalog} />)
    await user.click(screen.getByRole('button', { name: 'Python' }))
    expect(screen.getByRole('button', { name: 'Python' })).toHaveAttribute('aria-pressed', 'true')
    expect(window.location.search).toContain('stacks=Python')
    setItem.mockRestore()
  })

  it('says so when a repo has no beginner issues at all', () => {
    const empty = { ...catalog, repos: [{ ...CATALOG_REPOS[0], fullName: 'acme/empty', issues: [] }] }
    window.history.replaceState(null, '', '/?repo=acme%2Fempty')
    render(<PickScreen catalog={empty} />)
    expect(screen.getByText('No open beginner issues right now.')).toBeInTheDocument()
  })

  it('moves through repos with the arrow keys on the map', async () => {
    const user = userEvent.setup()
    window.history.replaceState(null, '', '/?stacks=Java')
    render(<PickScreen catalog={catalog} />)
    screen.getByRole('application').focus()
    await user.keyboard('{ArrowRight}')
    await waitFor(() =>
      expect(screen.getByRole('complementary', { name: 'Best match' })).toHaveTextContent('acme/slow-java'),
    )
  })

  it('opens a newly chosen repo at the top of the panel', async () => {
    const user = userEvent.setup()
    window.history.replaceState(null, '', '/?stacks=Java')
    render(<PickScreen catalog={catalog} />)
    const panel = screen.getByRole('complementary', { name: 'Best match' })
    const scroller = panel.firstElementChild as HTMLElement
    scroller.scrollTop = 300
    screen.getByRole('application').focus()
    await user.keyboard('{ArrowRight}')
    await waitFor(() => expect(panel).toHaveTextContent('acme/slow-java'))
    expect(scroller.scrollTop).toBe(0)
  })

  it('offers the guided tour when the best issue has one', () => {
    window.history.replaceState(null, '', '/?stacks=Java')
    render(<PickScreen catalog={catalog} tours={{ full: new Set(['acme/fast-java#11']), keyword: new Set() }} />)
    const panel = screen.getByRole('complementary', { name: 'Best match' })
    expect(within(panel).getByRole('link', { name: /understand this issue/i })).toHaveAttribute(
      'href',
      '/understand/acme/fast-java/11',
    )
    expect(within(panel).getByRole('link', { name: /or open it on github/i })).toBeInTheDocument()
  })

  it('prefers an issue with a full tour, and sends others with a page to it', () => {
    window.history.replaceState(null, '', '/?stacks=Java')
    // #11 is the usual best match (fewest comments); #10 has the only full tour, so it wins.
    const tours = { full: new Set(['acme/fast-java#10']), keyword: new Set(['acme/fast-java#11']) }
    render(<PickScreen catalog={catalog} tours={tours} />)
    const panel = screen.getByRole('complementary', { name: 'Best match' })
    expect(within(panel).getByRole('link', { name: /understand this issue/i })).toHaveAttribute(
      'href',
      '/understand/acme/fast-java/10',
    )
    expect(within(panel).getByRole('link', { name: /quiet issue/i })).toHaveAttribute('href', '/understand/acme/fast-java/11')
  })
})
