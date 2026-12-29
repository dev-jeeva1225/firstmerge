import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { UnderstandScreen } from '@/screens/UnderstandScreen'
import { briefJson, keywordJson } from '@/test/fixtures'

// Colours are covered in highlight.test.ts; here the plain text is enough.
vi.mock('@/lib/highlight', () => ({ tokenize: async (lines: string[]) => lines.map((content) => [{ content }]) }))

function serve(status: number, body?: unknown, keyword?: unknown) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url.includes('/keyword/'))
        return keyword === undefined ? new Response(null, { status: 404 }) : new Response(JSON.stringify(keyword))
      return new Response(body === undefined ? null : JSON.stringify(body), { status })
    }),
  )
}

function renderTour() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <UnderstandScreen repo="acme/fast-java" issue={11} />
    </QueryClientProvider>,
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('UnderstandScreen', () => {
  it('walks through the cited files with real line numbers', async () => {
    serve(200, briefJson())
    const user = userEvent.setup()
    renderTour()
    expect(await screen.findByRole('heading', { level: 1, name: 'Quiet issue' })).toBeInTheDocument()
    const code = screen.getByRole('region', { name: 'Code' })
    expect(within(code).getByText('src/main/java/acme/UploadQueue.java')).toBeInTheDocument()
    expect(code).toHaveTextContent('6 public Item next() {')
    expect(screen.getByText('Stop 1 of 2')).toBeInTheDocument()
    expect(screen.getByText('Stop 1 of 2: src/main/java/acme/UploadQueue.java')).toHaveAttribute('aria-live', 'polite')
    expect(screen.getByRole('link', { name: /UploadQueue\.java L6–8/ })).toHaveAttribute(
      'href',
      `https://github.com/acme/fast-java/blob/${'a'.repeat(40)}/src/main/java/acme/UploadQueue.java#L6-L8`,
    )

    await user.click(screen.getByRole('button', { name: /next stop/i }))
    expect(screen.getByText('Stop 2 of 2')).toBeInTheDocument()
    expect(code).toHaveTextContent('21 show(queue.next());')
    expect(screen.queryByRole('button', { name: /next stop/i })).not.toBeInTheDocument()

    await user.keyboard('{ArrowLeft}')
    expect(screen.getByText('Stop 1 of 2')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /UploadScreen\.java/ }))
    expect(screen.getByText('Stop 2 of 2')).toBeInTheDocument()
  })

  it('shows the flow, the plan, and leads on to the Build step', async () => {
    serve(200, briefJson())
    renderTour()
    const flow = await screen.findByRole('region', { name: 'How the code flows' })
    expect(within(flow).getAllByRole('listitem')).toHaveLength(2)
    const plan = screen.getByRole('region', { name: 'Your plan' })
    expect(within(plan).getAllByRole('listitem')).toHaveLength(3)
    expect(within(plan).getByRole('link', { name: /next: claim it and build/i })).toHaveAttribute(
      'href',
      '/build/acme/fast-java/11',
    )
    expect(within(plan).getByRole('link', { name: /open the issue on github/i })).toHaveAttribute(
      'href',
      'https://github.com/acme/fast-java/issues/11',
    )
  })

  it('renders text from the brief as text, never as HTML', async () => {
    serve(200, briefJson({ summary: '<img src=x onerror=alert(1)> summary' }))
    const { container } = renderTour()
    expect(await screen.findByText('<img src=x onerror=alert(1)> summary')).toBeInTheDocument()
    expect(container.querySelector('img')).toBeNull()
  })

  it('names the tab after the issue and restores the old title on leave', async () => {
    serve(200, briefJson())
    document.title = 'Before'
    const view = renderTour()
    await screen.findByRole('heading', { level: 1 })
    expect(document.title).toBe('#11 acme/fast-java · Understand · FirstMerge')
    view.unmount()
    expect(document.title).toBe('Before')
  })

  it('says plainly when an issue has no tour yet', async () => {
    serve(404)
    renderTour()
    expect(await screen.findByRole('heading', { name: 'No tour for this issue yet' })).toBeInTheDocument()
    // The journey goes on to Build instead of leaving the site.
    expect(screen.getByRole('link', { name: /start on this issue/i }).getAttribute('href')).toMatch(/^\/build\//)
  })

  it('falls back to an honest keyword page when there is no AI tour', async () => {
    serve(404, undefined, keywordJson({ issue: 11 }))
    renderTour()
    expect(await screen.findByText(/no ai tour for this issue yet/i)).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'The closest keyword match' })).toBeInTheDocument()
    expect(screen.getByText('upload')).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Code' })).toHaveTextContent(/L3–5.*public class UploadQueue \{/)
    expect(screen.queryByRole('region', { name: 'How the code flows' })).not.toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Before you start' })).toBeInTheDocument()
    expect(screen.getByText(/no ai was used for this page/i)).toBeInTheDocument()
  })

  it('treats an HTML answer for a missing file as "no tour", like a dev server gives', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<!doctype html>', { status: 200, headers: { 'content-type': 'text/html' } })),
    )
    renderTour()
    expect(await screen.findByRole('heading', { name: 'No tour for this issue yet' })).toBeInTheDocument()
  })

  it('refuses a tour that does not belong to this issue', async () => {
    serve(200, briefJson({ issue: 12 }))
    renderTour()
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load this tour')
  })
})
