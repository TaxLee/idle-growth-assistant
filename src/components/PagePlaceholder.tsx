import type { ReactNode } from 'react'

interface PagePlaceholderProps {
  title: string
  children: ReactNode
}

export function PagePlaceholder({ title, children }: PagePlaceholderProps) {
  return (
    <section
      aria-labelledby="page-title"
      className="rounded-xl border border-slate-800 border-t-violet-400/50 bg-slate-900 p-5 sm:p-8"
    >
      <p className="mb-2 text-sm font-medium text-sky-300">工程初始化 · M0</p>
      <h1
        id="page-title"
        className="text-2xl leading-tight font-semibold sm:text-3xl"
      >
        {title}
      </h1>
      <div className="mt-4 max-w-prose text-base leading-relaxed text-slate-300">
        {children}
      </div>
    </section>
  )
}
