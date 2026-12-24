/**
 * Syntax colours for tour snippets, done in the browser with Shiki and loaded only when a
 * tour opens (a separate chunk; the Pick screen never downloads it).
 *
 * Shiki returns tokens (text + colour), and the tour renders them as React text nodes.
 * So no HTML from a brief, or from Shiki, is ever injected into the page (DECISIONS D20).
 */
import type { HighlighterCore, ThemeRegistration } from 'shiki/core'

export type Token = { content: string; color?: string; italic?: boolean }

// Extension -> Shiki language, each a lazy import so only the languages a visitor sees load.
const LANGS: Record<string, () => Promise<unknown>> = {
  java: () => import('shiki/langs/java.mjs'),
  kotlin: () => import('shiki/langs/kotlin.mjs'),
  python: () => import('shiki/langs/python.mjs'),
  typescript: () => import('shiki/langs/typescript.mjs'),
  tsx: () => import('shiki/langs/tsx.mjs'),
  javascript: () => import('shiki/langs/javascript.mjs'),
  jsx: () => import('shiki/langs/jsx.mjs'),
  vue: () => import('shiki/langs/vue.mjs'),
  svelte: () => import('shiki/langs/svelte.mjs'),
  go: () => import('shiki/langs/go.mjs'),
  rust: () => import('shiki/langs/rust.mjs'),
  ruby: () => import('shiki/langs/ruby.mjs'),
  php: () => import('shiki/langs/php.mjs'),
  csharp: () => import('shiki/langs/csharp.mjs'),
  c: () => import('shiki/langs/c.mjs'),
  cpp: () => import('shiki/langs/cpp.mjs'),
  swift: () => import('shiki/langs/swift.mjs'),
  scala: () => import('shiki/langs/scala.mjs'),
  dart: () => import('shiki/langs/dart.mjs'),
  shellscript: () => import('shiki/langs/shellscript.mjs'),
}

const BY_EXTENSION: Record<string, string> = {
  java: 'java', kt: 'kotlin', kts: 'kotlin', py: 'python', ts: 'typescript', mts: 'typescript',
  cts: 'typescript', tsx: 'tsx', js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'jsx',
  vue: 'vue', svelte: 'svelte', go: 'go', rs: 'rust', rb: 'ruby', php: 'php', cs: 'csharp', c: 'c',
  h: 'c', cc: 'cpp', cpp: 'cpp', hpp: 'cpp', swift: 'swift', scala: 'scala', dart: 'dart', sh: 'shellscript',
}

/** The Shiki language for a path, or null for plain text. */
export function langFor(path: string): string | null {
  const ext = path.split('.').pop()?.toLowerCase() ?? ''
  return BY_EXTENSION[ext] ?? null
}

// The prototype's code colours (prototype/index.html: .k .s .t .a .c), as a Shiki theme.
const THEME: ThemeRegistration = {
  name: 'firstmerge',
  type: 'dark',
  colors: { 'editor.foreground': '#c9d4f5', 'editor.background': '#00000000' },
  tokenColors: [
    { scope: ['comment', 'punctuation.definition.comment'], settings: { foreground: '#7a87b8', fontStyle: 'italic' } },
    { scope: ['keyword', 'storage', 'storage.type', 'storage.modifier', 'keyword.control'], settings: { foreground: '#ff8fb1' } },
    { scope: ['string', 'string.quoted', 'string.template'], settings: { foreground: '#9af5cd' } },
    {
      scope: ['entity.name.type', 'entity.name.class', 'support.class', 'support.type', 'entity.other.inherited-class'],
      settings: { foreground: '#6cb6ff' },
    },
    { scope: ['entity.name.function', 'support.function', 'meta.function-call'], settings: { foreground: '#c6a8ff' } },
    {
      scope: ['constant.numeric', 'constant.language', 'storage.type.annotation', 'meta.decorator', 'entity.name.tag'],
      settings: { foreground: '#f5b445' },
    },
  ],
}

let highlighter: Promise<HighlighterCore> | undefined

async function getHighlighter(): Promise<HighlighterCore> {
  highlighter ??= (async () => {
    const [{ createHighlighterCore }, { createJavaScriptRegexEngine }] = await Promise.all([
      import('shiki/core'),
      import('shiki/engine/javascript'),
    ])
    // The JavaScript regex engine avoids a 600 kB WebAssembly download.
    return createHighlighterCore({ themes: [THEME], langs: [], engine: createJavaScriptRegexEngine() })
  })()
  // A failed chunk download (flaky network) must not disable colours until a reload.
  highlighter.catch(() => {
    highlighter = undefined
  })
  return highlighter
}

/**
 * Colours the lines of one snippet. Falls back to plain lines for unknown languages or on
 * any error: highlighting is decoration, never a reason to hide code.
 */
export async function tokenize(lines: string[], path: string): Promise<Token[][]> {
  const plain = lines.map((content) => [{ content }])
  let lang = langFor(path)
  // A snippet is a slice of a file. A Vue or Svelte slice that does not start with a tag is
  // almost always inside <script>, which the full-file grammar would read as template text.
  if ((lang === 'vue' || lang === 'svelte') && !lines.find((l) => l.trim())?.trim().startsWith('<')) lang = 'typescript'
  if (!lang) return plain
  try {
    const shiki = await getHighlighter()
    if (!shiki.getLoadedLanguages().includes(lang)) {
      const mod = (await LANGS[lang]()) as { default: Parameters<HighlighterCore['loadLanguage']>[0] }
      await shiki.loadLanguage(mod.default)
    }
    const { tokens } = shiki.codeToTokens(lines.join('\n'), { lang, theme: 'firstmerge' })
    return tokens.map((line) =>
      // Bit 1 of fontStyle is italic in Shiki's FontStyle flags.
      line.map((t) => ({ content: t.content, color: t.color, italic: ((t.fontStyle ?? 0) & 1) === 1 })),
    )
  } catch {
    return plain
  }
}
