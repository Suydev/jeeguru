import { ArrowUp, Square } from 'lucide-react'
import type { RefObject } from 'react'
import { BorderBeam } from 'border-beam'
import { VoiceBeam } from 'voice-glow'

import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'

export type Mode = 'quick' | 'adaptive' | 'deep'
export type Scope = 'notes' | 'notes-pyq'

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
  inputRef?: RefObject<HTMLTextAreaElement | null>
}

/**
 * Docked composer (DESIGN-DIRECTION §2): raised surface with the solid
 * interactive border as its boundary — never floating, never a shadow.
 * While the pipeline runs, a gold border-beam frames it; voice-glow wraps
 * it as the future Listen surface, inactive in the shell.
 *
 * Both controls stay reachable on a phone: the mode group keeps its full
 * labels on wide screens and short ones below `sm`, and the scope group is
 * never hidden — losing Notes vs Notes + PYQ silently changes what the
 * answer is grounded in.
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
        >
          <ToggleGroupItem value="quick" className="aria-pressed:bg-highlight aria-pressed:text-on-highlight aria-pressed:font-semibold data-[state=on]:bg-highlight data-[state=on]:text-on-highlight data-[state=on]:font-semibold data-pressed:bg-highlight data-pressed:text-on-highlight">Quick</ToggleGroupItem>
          <ToggleGroupItem value="adaptive" className="aria-pressed:bg-highlight aria-pressed:text-on-highlight aria-pressed:font-semibold data-[state=on]:bg-highlight data-[state=on]:text-on-highlight data-[state=on]:font-semibold data-pressed:bg-highlight data-pressed:text-on-highlight">Adaptive</ToggleGroupItem>
          <ToggleGroupItem value="deep" className="aria-pressed:bg-highlight aria-pressed:text-on-highlight aria-pressed:font-semibold data-[state=on]:bg-highlight data-[state=on]:text-on-highlight data-[state=on]:font-semibold data-pressed:bg-highlight data-pressed:text-on-highlight">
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
        >
          <ToggleGroupItem value="notes" className="aria-pressed:bg-highlight aria-pressed:text-on-highlight aria-pressed:font-semibold data-[state=on]:bg-highlight data-[state=on]:text-on-highlight data-[state=on]:font-semibold data-pressed:bg-highlight data-pressed:text-on-highlight">Notes</ToggleGroupItem>
          <ToggleGroupItem value="notes-pyq" className="aria-pressed:bg-highlight aria-pressed:text-on-highlight aria-pressed:font-semibold data-[state=on]:bg-highlight data-[state=on]:text-on-highlight data-[state=on]:font-semibold data-pressed:bg-highlight data-pressed:text-on-highlight">
            <span className="hidden sm:inline">Notes + PYQ</span>
            <span className="sm:hidden">+ PYQ</span>
          </ToggleGroupItem>
        </ToggleGroup>

        <div className="flex-1" />

        {busy && onStop ? (
          <Button
            onClick={onStop}
            size="sm"
            variant="outline"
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
              aria-label="Teach me step by step"
            >
              Teach me step by step
            </Button>
            <Button
              onClick={() => onSend()}
              disabled={!canSend}
              size="sm"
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
        <VoiceBeam active={false}>
          {busy ? (
            <BorderBeam colorVariant="gold" active={busy}>
              {box}
            </BorderBeam>
          ) : (
            box
          )}
        </VoiceBeam>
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
