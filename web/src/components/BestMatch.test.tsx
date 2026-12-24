import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { PickScreen } from '@/screens/PickScreen'
import { BUSY_REPO, CATALOG_REPOS } from '@/test/fixtures'

const catalog = { generatedAt: '2026-12-23T00:00:00Z', repos: [BUSY_REPO, ...CATALOG_REPOS], dropped: 0 }

function moreList() {
  const section = screen.getByRole('region', { name: 'More in this repo' })
  return { section, titles: within(section).getAllByRole('listitem').map((li) => li.querySelector('span')?.textContent) }
}

describe('More in this repo', () => {
  it('shows five issues a page and moves with Next and Previous', async () => {
    const user = userEvent.setup()
    window.history.replaceState(null, '', '/?repo=acme%2Fbusy')
    render(<PickScreen catalog={catalog} />)
    // #100 has the fewest comments, so it is the best match; the other 11 are paged.
    expect(moreList().titles).toEqual(['Busy 101', 'Busy 102', 'Busy 103', 'Busy 104', 'Busy 105'])
    const previous = screen.getByRole('button', { name: /previous/i })
    const next = screen.getByRole('button', { name: /next/i })
    expect(previous).toBeDisabled()
    expect(screen.getByText('Showing issues 1 to 5 of 11')).toBeInTheDocument()

    await user.click(next)
    await waitFor(() =>
      expect(moreList().titles).toEqual(['Busy 106', 'Busy 107', 'Busy 108', 'Busy 109', 'Busy 110']),
    )
    expect(next).toHaveFocus()
    expect(previous).toBeEnabled()
    expect(screen.getByText('Showing issues 6 to 10 of 11')).toBeInTheDocument()

    await user.click(next)
    await waitFor(() => expect(moreList().titles).toEqual(['Busy 111']))
    expect(next).toBeDisabled()
    // The pressed button turned disabled, so focus moves to the other one instead of getting lost.
    expect(previous).toHaveFocus()

    await user.click(previous)
    await waitFor(() => expect(moreList().titles[0]).toBe('Busy 106'))
  })

  it('hides the page controls when everything fits on one page', () => {
    window.history.replaceState(null, '', '/?repo=acme%2Ffast-java')
    render(<PickScreen catalog={catalog} />)
    expect(moreList().titles).toHaveLength(2)
    expect(screen.queryByRole('button', { name: /next/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /previous/i })).not.toBeInTheDocument()
  })

  it('starts again at page 1 when another repo is chosen', async () => {
    const user = userEvent.setup()
    const other = { ...BUSY_REPO, fullName: 'acme/busy-two', score: 94 }
    window.history.replaceState(null, '', '/?repo=acme%2Fbusy')
    render(<PickScreen catalog={{ ...catalog, repos: [BUSY_REPO, other] }} />)
    await user.click(screen.getByRole('button', { name: /next/i }))
    await waitFor(() => expect(moreList().titles[0]).toBe('Busy 106'))

    await user.click(screen.getByRole('button', { name: 'List' }))
    await user.click(screen.getByRole('button', { name: /acme\/busy-two/ }))
    await waitFor(() => expect(screen.getByRole('complementary', { name: 'Best match' })).toHaveTextContent('acme/busy-two'))
    await waitFor(() => expect(moreList().titles[0]).toBe('Busy 101'))
    expect(screen.getByRole('button', { name: /previous/i })).toBeDisabled()
  })
})
