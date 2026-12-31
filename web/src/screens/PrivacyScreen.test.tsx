import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PrivacyScreen } from '@/screens/PrivacyScreen'

afterEach(() => {
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
  document.cookie = 'fm_signed_in=; Max-Age=0; Path=/'
  document.cookie = 'XSRF-TOKEN=; Max-Age=0; Path=/'
})

const signedIn = () => {
  document.cookie = 'fm_signed_in=1; Path=/'
  document.cookie = 'XSRF-TOKEN=t0k; Path=/'
}

describe('PrivacyScreen', () => {
  it('explains what is kept without calling the API', () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    render(<PrivacyScreen />)
    expect(screen.getByRole('heading', { level: 1, name: /what firstmerge keeps/i })).toBeInTheDocument()
    expect(screen.getByText(/never sees or keeps your github token/i)).toBeInTheDocument()
    expect(screen.getByText(/public pages usually within 5 hours\. We keep no backups of our own yet/i)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /remove my repo/i })).toHaveAttribute(
      'href',
      'https://github.com/dev-jeeva1225/firstmerge/issues/new?template=opt-out.yml',
    )
    expect(screen.queryByRole('button', { name: /delete my data/i })).toBeNull()
    expect(screen.getByText(/sign in first/i)).toBeInTheDocument()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('asks before deleting, starts on Cancel, and cancelling sends nothing', async () => {
    signedIn()
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    render(<PrivacyScreen />)
    await userEvent.click(screen.getByRole('button', { name: /delete my data/i }))
    const dialog = screen.getByRole('dialog', { name: /delete your firstmerge data/i })
    expect(dialog).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus()
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(fetch).not.toHaveBeenCalled()
  })

  it('deletes with the CSRF header and reloads to the confirmation', async () => {
    signedIn()
    const fetch = vi.fn(async () => new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', fetch)
    const assign = vi.fn()
    vi.stubGlobal('location', { ...window.location, assign, search: '' })
    render(<PrivacyScreen />)
    await userEvent.click(screen.getByRole('button', { name: /delete my data/i }))
    const buttons = screen.getAllByRole('button', { name: /delete my data/i })
    await userEvent.click(buttons[buttons.length - 1])
    expect(fetch).toHaveBeenCalledWith(
      '/api/me',
      expect.objectContaining({ method: 'DELETE', headers: expect.objectContaining({ 'X-XSRF-TOKEN': 't0k' }) }),
    )
    expect(assign).toHaveBeenCalledWith('/privacy?deleted=1')
  })

  it('shows the server message when the delete is refused', async () => {
    signedIn()
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json(
          { detail: 'Too many requests. Try again in 5 minutes.' },
          { status: 429, headers: { 'Content-Type': 'application/problem+json' } },
        ),
      ),
    )
    render(<PrivacyScreen />)
    await userEvent.click(screen.getByRole('button', { name: /delete my data/i }))
    const buttons = screen.getAllByRole('button', { name: /delete my data/i })
    await userEvent.click(buttons[buttons.length - 1])
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many requests. Try again in 5 minutes.')
  })

  it('confirms after the reload', () => {
    window.history.replaceState(null, '', '/privacy?deleted=1')
    render(<PrivacyScreen />)
    expect(screen.getByRole('status')).toHaveTextContent(/your data is deleted/i)
    expect(screen.queryByRole('button', { name: /delete my data/i })).toBeNull()
  })
})
