const STEPS = ['Pick', 'Understand', 'Build', 'Merge'] as const

export default function App() {
  return (
    <main className="mx-auto max-w-5xl px-6 py-16">
      <p className="font-mono text-xs uppercase tracking-[0.2em] text-mint">FirstMerge · Phase 0</p>
      <h1 className="mt-3 text-4xl font-extrabold tracking-tight">
        Find an issue where{' '}
        <span className="bg-gradient-to-r from-mint via-sky to-merge bg-clip-text text-transparent">
          someone will actually reply.
        </span>
      </h1>
      <ol className="mt-8 flex flex-wrap gap-3">
        {STEPS.map((step, i) => (
          <li key={step} className="rounded-full border border-line bg-card px-4 py-2 text-sm text-soft">
            {i + 1}. {step}
          </li>
        ))}
      </ol>
    </main>
  )
}
