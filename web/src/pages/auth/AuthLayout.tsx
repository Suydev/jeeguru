import type { ReactNode } from 'react'

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'

export interface AuthLayoutProps {
  title: string
  description: string
  children: ReactNode
  footer: ReactNode
}

export function AuthLayout({ title, description, children, footer }: AuthLayoutProps) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-background px-4 py-8">
      <div className="w-full max-w-sm">
        <a
          href="/"
          className="mb-6 inline-flex items-center gap-2 text-ui font-semibold text-foreground outline-none focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring"
          aria-label="JEE Guru home"
        >
          <img src="/icons/icon.svg" alt="" className="size-7 rounded-md" />
          JEE Guru
        </a>
        <Card className="gap-6 rounded-xl border border-border bg-panel py-6 shadow-none ring-0">
          <CardHeader className="gap-2 px-6">
            <CardTitle className="text-question font-semibold">
              <h1>{title}</h1>
            </CardTitle>
            <CardDescription className="text-ui text-ink-2">
              {description}
            </CardDescription>
          </CardHeader>
          <CardContent className="px-6">{children}</CardContent>
          <div className="border-t border-border px-6 pt-5 text-center text-ui text-ink-2">
            {footer}
          </div>
        </Card>
      </div>
    </main>
  )
}
