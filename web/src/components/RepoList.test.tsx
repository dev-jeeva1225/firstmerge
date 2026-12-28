import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { LIST_PAGE_SIZE, RepoList } from '@/components/RepoList'
import { repo } from '@/test/fixtures'

const many = Array.from({ length: 45 }, (_, i) => repo(`org/r${i}`))
const rows = () => screen.getAllByRole('rowheader').map((h) => h.textContent?.split(',')[0])

describe('RepoList', () => {
  it('shows every repo, a page at a time', () => {
    render(<RepoList repos={many} onSelect={() => {}} />)
    expect(rows()).toHaveLength(LIST_PAGE_SIZE)
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(rows()).toEqual(['org/r40', 'org/r41', 'org/r42', 'org/r43', 'org/r44'])
    expect(screen.getByText('Showing repos 41 to 45 of 45')).toBeInTheDocument()
    // The Next button is now disabled, so focus moves to Previous.
    expect(screen.getByRole('button', { name: 'Previous' })).toHaveFocus()
  })

  it('opens on the page that holds the selected repo', () => {
    render(<RepoList repos={many} selected={many[25]} onSelect={() => {}} />)
    expect(rows()[0]).toBe('org/r20')
  })

  it('has no pager when one page is enough', () => {
    render(<RepoList repos={many.slice(0, 3)} onSelect={() => {}} />)
    expect(screen.queryByRole('navigation')).toBeNull()
  })
})
