import { readFileSync } from 'node:fs'
import { fileURLToPath, URL } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// `vite preview` serves the production security headers from vercel.json, so the CSP is
// checked in a real browser before deploy (D27). The dev server stays without them: Vite's
// hot reload injects inline scripts that a strict CSP would block.
const vercel = JSON.parse(readFileSync(new URL('./vercel.json', import.meta.url), 'utf8')) as {
  headers: { source: string; headers: { key: string; value: string }[] }[]
}
const productionHeaders = Object.fromEntries(
  vercel.headers.flatMap((rule) => rule.headers).map((header) => [header.key, header.value]),
)

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // The API (Spring Boot on :8080) behind the same origin, as the Vercel rewrite does in
  // production, so the session cookie is first-party (D22).
  server: {
    proxy: {
      '/api': 'http://localhost:8080',
      '/oauth2': 'http://localhost:8080',
      '/login/oauth2': 'http://localhost:8080',
    },
  },
  preview: { headers: productionHeaders },
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
})
