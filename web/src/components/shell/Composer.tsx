import { ArrowUp, Image as ImageIcon, MoreVertical, Square } from 'lucide-react'
import { lazy, Suspense, type ReactNode, type RefObject } from 'react'

import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'

/*
 * The two composer effects are decorative and never needed for the first
 * paint: the gold beam only runs while the pipeline is generating, and the
 * voice glow is inactive until Listen exists. Statically imported they put
 * border-beam (62 KB raw) + voice-glow (54 KB raw) into the entry chunk,
 * which is the bulk of its excess over the Round 3 budget. Loading them
 * lazily keeps both effects exactly where REACT-PWA-PLAN puts them while
 * the student's first view pays nothing for them.
 */
const BorderBeam = lazy(async () => ({
  default: (await import('border-beam')).BorderBeam,
}))
const VoiceBeam = lazy(async () => ({
  default: (await import('voice-glow')).VoiceBeam,
}))
/*
 * Phone-only overflow for the mode/scope groups (see ComposerAskMenu):
 * lazy so the menu primitive stays out of the entry chunk, the same
 * treatment PhoneMore gets in the top bar.
 */
const ComposerAskMenu = lazy(() => import('./ComposerAskMenu'))

const MODE_SHORT: Record<Mode, string> = {
  quick: 'Quick',
  adaptive: 'Adaptive',
  deep: 'Deep',
}

const MODE_TITLE: Record<Mode, string> = {
  quick: 'Fast keyword search of your notes — no AI planning.',
  adaptive:
    'The AI plans the search and checks what it finds. Best for most questions.',
  deep: 'The widest search — many angles, re-ranked and re-checked. Slowest, most thorough.',
}

/** Renders the composer unchanged until the effect chunk has loaded. */
function Effects({
  busy,
  children,
}: {
  busy: boolean
  children: ReactNode
}) {
  return (
    <Suspense fallback={children}>
      <VoiceBeam active={false}>
        {busy ? (
          <BorderBeam colorVariant="gold" active={busy}>
            {children}
          </BorderBeam>
        ) : (
          children
        )}
      </VoiceBeam>
    </Suspense>
  )
}

/** Same look as the real phone trigger while its chunk loads. */
function AskMenuFallback({ mode }: { mode: Mode }) {
  return (
    <Button
      variant="outline"
      size="sm"
      aria-label={`Answer mode: ${MODE_SHORT[mode]}. Change mode and sources`}
      className="h-9 gap-1.5 sm:hidden"
      data-testid="composer-ask-menu"
    >
      <MoreVertical />
      {MODE_SHORT[mode]}
    </Button>
  )
}

export type Mode = 'quick' | 'adaptive' | 'deep'
export type Scope = 'notes' | 'notes-pyq' | 'pyq'

export interface ComposerProps {
  value: string
  onValueChange: (v: string) => void
  mode: Mode
  onModeChange: (m: Mode) => void
  scope: Scope
  onScopeChange: (s: Scope) => void
  busy: boolean
  onSend: () => void
  onGuidedSend: () => void
  onStop?: () => void
  /** #40 — search corpus figures for the drafted question. */
  onFindFigures?: () => void
  inputRef?: RefObject<HTMLTextAreaElement | null>
}

/**
 * Docked composer (DESIGN-DIRECTION §2): raised surface with the solid
 * interactive border as its boundary — never floating, never a shadow.
 * While the pipeline runs, a gold border-beam frames it; voice-glow wraps
 * it as the future Listen surface, inactive in the shell.
 *
 * Both controls stay reachable on a phone: below `sm` the mode and scope
 * groups move into the three-dot ComposerAskMenu (the trigger names the
 * current mode, the panel checks the current mode and scope, and every
 * answer still shows its sources) — together the two groups were wider
 * than a phone screen. From `sm` up both groups stay visible as before.
 */
export function Composer({
  value,
  onValueChange,
  mode,
  onModeChange,
  scope,
  onScopeChange,
  busy,
  onSend,
  onGuidedSend,
  onStop,
  onFindFigures,
  inputRef,
}: ComposerProps) {
  const canSend = !busy && value.trim().length > 0

  const box = (
    <div className="rounded-lg border border-input bg-raised transition-colors duration-state focus-within:border-highlight focus-within:ring-2 focus-within:ring-highlight/20">
      <Textarea
        ref={inputRef}
        value={value}
        onChange={(e) => onValueChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            if (canSend) onSend()
          }
        }}
        placeholder="Ask a Physics, Chemistry or Maths question…"
        rows={2}
        aria-label="Ask a question"
        className="max-h-40 min-h-[52px] resize-none border-0 bg-transparent text-body shadow-none focus-visible:ring-0 md:text-ui"
      />

      <div className="flex flex-wrap items-center gap-1.5 px-2 pb-2 sm:gap-2">
        {/* Below sm the two toggle groups move into the three-dot menu —
            together they were wider than a phone screen and wrapped the
            composer to two rows. From sm up they stay visible as before. */}
        <Suspense fallback={<AskMenuFallback mode={mode} />}>
          <ComposerAskMenu
            mode={mode}
            onModeChange={onModeChange}
            scope={scope}
            onScopeChange={onScopeChange}
          />
        </Suspense>

        <ToggleGroup
          variant="outline"
          size="sm"
          spacing={0}
          value={[mode]}
          onValueChange={(v) => {
            const next = (v as string[])[0]
            if (next) onModeChange(next as Mode)
          }}
          aria-label="Retrieval depth"
          className="max-sm:hidden"
        >
          <ToggleGroupItem value="quick" title={MODE_TITLE.quick} className="aria-pressed:bg-highlight aria-pressed:text-on-highlight aria-pressed:font-semibold data-[state=on]:bg-highlight data-[state=on]:text-on-highlight data-[state=on]:font-semibold data-pressed:bg-highlight data-pressed:text-on-highlight max-sm:h-9">Quick</ToggleGroupItem>
          <ToggleGroupItem value="adaptive" title={MODE_TITLE.adaptive} className="aria-pressed:bg-highlight aria-pressed:text-on-highlight aria-pressed:font-semibold data-[state=on]:bg-highlight data-[state=on]:text-on-highlight data-[state=on]:font-semibold data-pressed:bg-highlight data-pressed:text-on-highlight max-sm:h-9">Adaptive</ToggleGroupItem>
          <ToggleGroupItem value="deep" title={MODE_TITLE.deep} className="aria-pressed:bg-highlight aria-pressed:text-on-highlight aria-pressed:font-semibold data-[state=on]:bg-highlight data-[state=on]:text-on-highlight data-[state=on]:font-semibold data-pressed:bg-highlight data-pressed:text-on-highlight max-sm:h-9">
            <span className="hidden sm:inline">Deep research</span>
            <span className="sm:hidden">Deep</span>
          </ToggleGroupItem>
        </ToggleGroup>

        <ToggleGroup
          variant="outline"
          size="sm"
          spacing={0}
          value={[scope]}
          onValueChange={(v) => {
            const next = (v as string[])[0]
            if (next) onScopeChange(next as Scope)
          }}
          aria-label="Source scope"
          className="max-sm:hidden"
        >
          <ToggleGroupItem value="notes" className="aria-pressed:bg-highlight aria-pressed:text-on-highlight aria-pressed:font-semibold data-[state=on]:bg-highlight data-[state=on]:text-on-highlight data-[state=on]:font-semibold data-pressed:bg-highlight data-pressed:text-on-highlight max-sm:h-9">Notes</ToggleGroupItem>
          <ToggleGroupItem value="notes-pyq" className="aria-pressed:bg-highlight aria-pressed:text-on-highlight aria-pressed:font-semibold data-[state=on]:bg-highlight data-[state=on]:text-on-highlight data-[state=on]:font-semibold data-pressed:bg-highlight data-pressed:text-on-highlight max-sm:h-9">
            <span className="hidden sm:inline">Notes + PYQ</span>
            <span className="sm:hidden">+ PYQ</span>
          </ToggleGroupItem>
          {/* #23 — PYQ-only was a real legacy scope, not a variant of
              Notes + PYQ: it asks the bank alone. */}
          <ToggleGroupItem value="pyq" className="aria-pressed:bg-highlight aria-pressed:text-on-highlight aria-pressed:font-semibold data-[state=on]:bg-highlight data-[state=on]:text-on-highlight data-[state=on]:font-semibold data-pressed:bg-highlight data-pressed:text-on-highlight max-sm:h-9">
            <span className="hidden sm:inline">PYQ only</span>
            <span className="sm:hidden">PYQ</span>
          </ToggleGroupItem>
        </ToggleGroup>

        <div className="flex-1" />

        {onFindFigures ? (
          <Button
            onClick={onFindFigures}
            disabled={value.trim().length < 2}
            size="icon-sm"
            variant="ghost"
            aria-label="Find figures for this question"
            title="Find figures for this question"
            className="text-ink-2 max-sm:size-8"
            data-testid="composer-figures"
          >
            <ImageIcon />
          </Button>
        ) : null}

        {busy && onStop ? (
          <Button
            onClick={onStop}
            size="sm"
            variant="outline"
            className="max-sm:h-9"
            aria-label="Stop generating"
          >
            <Square data-icon="inline-start" />
            Stop
          </Button>
        ) : (
          <>
            <Button
              onClick={onGuidedSend}
              disabled={!canSend}
              size="sm"
              variant="outline"
              className="max-sm:h-9"
              aria-label="Teach me step by step"
            >
              Teach me step by step
            </Button>
            <Button
              onClick={() => onSend()}
              disabled={!canSend}
              size="sm"
              className="max-sm:h-9"
              aria-label="Send question"
            >
              <ArrowUp data-icon="inline-start" />
              Ask
            </Button>
          </>
        )}
      </div>
    </div>
  )

  return (
    <div className="flex-none border-t border-border bg-background">
      <div className="mx-auto w-full max-w-[860px] px-3 pt-3 pb-2 sm:px-6">
        <Effects busy={busy}>{box}</Effects>
        <p className="mt-2 hidden text-center text-meta text-ink-3 sm:block">
          Enter to send · Shift+Enter for a new line · Ctrl+K for commands —
          grounded in the available sources. Always check the cited
          scan.
        </p>
        <p className="mt-2 text-center text-meta text-ink-3 sm:hidden">
          Grounded in the available sources. Always check the cited scan.
        </p>
      </div>
    </div>
  )
}
