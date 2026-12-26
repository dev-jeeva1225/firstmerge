import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Header } from './Header'

const wrap = (ui: React.ReactNode) => render(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>)

afterEach(() => {
  vi.unstubAllGlobals()
  document.cookie = 'fm_signed_in=; Max-Age=0; Path=/'
  window.history.replaceState(null, '', '/')
})

describe('Header sign-in', () => {
  it('shows a quiet sign-in link and never calls the API for anonymous visitors', () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    wrap(<Header />)
    expect(screen.getByRole('link', { name: /sign in with github/i })).toHaveAttribute(
      'href',
      '/oauth2/authorization/github',
    )
    expect(fetch).not.toHaveBeenCalled()
  })

  it('says so when GitHub sign-in failed', () => {
    window.history.replaceState(null, '', '/?login=failed')
    wrap(<Header />)
    expect(screen.getByText('Sign-in failed.')).toBeInTheDocument()
  })

  it('shows the signed-in user with an account menu', async () => {
    document.cookie = 'fm_signed_in=1; Path=/'
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ login: 'new-dev', name: 'New Dev', avatarUrl: null })),
    )
    wrap(<Header />)
    const menu = await screen.findByRole('button', { name: /new-dev.*account menu/i })
    expect(menu).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(menu)
    expect(menu).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('link', { name: 'My PRs' })).toHaveAttribute('href', '/merge')
    expect(screen.getByRole('link', { name: 'Profile' })).toHaveAttribute('href', '/u/new-dev')
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('link', { name: 'My PRs' })).toBeNull()
    expect(menu).toHaveFocus()
  })
})
