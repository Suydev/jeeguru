import { Component, createElement, type ReactNode } from 'react'

import { recordAppError } from './errorLog.ts'
import { claimAutoReload } from './freezeWatch.ts'

/**
 * The app shell's render-error boundary (mounted in main.tsx around
 * <App/>). Until now a throw anywhere in the tree unmounted the whole
 * app to a blank page and left no trace anywhere: the student saw
 * nothing and the error log heard nothing. The boundary does the two
 * things a shell boundary should:
 *
 * - records the failure (kind 'render', surface 'App') into the same
 *   on-device log as every other error, so it can be read afterwards
 *   in Settings → Error log;
 * - shows an honest fallback with one way out — reload — instead of
 *   the blank page. Student data lives outside the shell (device
 *   stores + Supabase), so the reload loses nothing.
 *
 * Written with createElement rather than JSX (the lazyWithReload
 * precedent) so the web tests can import and exercise the class
 * directly under node.
 */
export class AppErrorBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false }

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true }
  }

  componentDidCatch(error: Error): void {
    recordAppError('App', 'render', error?.message || 'Render error')
    // Self-recovery (Suyash, 2026-12-13): a UI bug reloads the app
    // immediately instead of leaving the student on a fallback —
    // once, under the shared guard (freezeWatch.ts), so a crash
    // that repeats on every load lands back here with the button.
    try {
      if (claimAutoReload('render')) {
        setTimeout(() => window.location.reload(), 600)
      }
    } catch {
      /* fallback screen stays in charge */
    }
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children
    return createElement(
      'div',
      {
        className:
          'flex min-h-dvh flex-col items-center justify-center gap-3 bg-background p-6 text-center text-foreground',
        role: 'alert',
      },
      createElement(
        'p',
        { className: 'text-body font-semibold' },
        'Something went wrong in the app.',
      ),
      createElement(
        'p',
        { className: 'max-w-md text-ui text-muted-foreground' },
        'Your chats, notebook and progress are saved — reloading brings the app back.',
      ),
      createElement(
        'button',
        {
          type: 'button',
          className:
            'mt-2 inline-flex min-h-11 items-center justify-center rounded-lg bg-primary px-4 text-ui font-medium text-primary-foreground',
          onClick: () => window.location.reload(),
        },
        'Reload JEE Guru',
      ),
    )
  }
}
