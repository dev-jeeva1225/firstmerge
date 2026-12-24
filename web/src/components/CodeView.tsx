import { useQuery } from '@tanstack/react-query'
import type { CitedLines } from '@/lib/brief'

/**
 * One cited snippet with real line numbers. Plain text shows at once; colours arrive when
 * the highlighter chunk has loaded. Every token is a text node, never HTML.
 */
export function CodeView({ file, cacheKey }: { file: CitedLines; cacheKey: string }) {
  const tokens = useQuery({
    queryKey: ['tokens', cacheKey, file.path, file.startLine],
    queryFn: async () => (await import('@/lib/highlight')).tokenize(file.snippet, file.path),
    staleTime: Infinity,
  })
  const lines = tokens.data ?? file.snippet.map((content) => [{ content, color: undefined, italic: false }])
  const width = String(file.startLine + lines.length - 1).length
  const cut = file.endLine - file.startLine + 1 > file.snippet.length

  return (
    // Focusable, so keyboard users can scroll long lines; the tour's ← → keys leave it alone.
    <div
      tabIndex={0}
      role="region"
      aria-label={`Lines ${file.startLine} to ${file.endLine} of ${file.path}`}
      data-code-scroller
      className="panel-scroll min-h-0 flex-1 overflow-auto py-3 font-mono text-[13px] leading-[1.75] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-mint"
    >
      <pre className="m-0 min-w-max">
        <code>
          {lines.map((line, i) => (
            <span key={i} className="code-line block pr-4 whitespace-pre">
              <span
                aria-hidden
                className="inline-block pr-4 text-right text-[#4a5a8f] select-none"
                style={{ width: `${width + 3}ch` }}
              >
                {file.startLine + i}
              </span>
              {line.length === 0 || (line.length === 1 && line[0].content === '')
                ? ' '
                : line.map((t, j) => (
                    <span key={j} style={{ color: t.color, fontStyle: t.italic ? 'italic' : undefined }}>
                      {t.content}
                    </span>
                  ))}
            </span>
          ))}
        </code>
      </pre>
      {cut && (
        <p className="mt-2 px-4 font-sans text-xs text-mute">
          Showing the first {file.snippet.length} of {file.endLine - file.startLine + 1} cited lines. The full range is on
          GitHub.
        </p>
      )}
    </div>
  )
}
