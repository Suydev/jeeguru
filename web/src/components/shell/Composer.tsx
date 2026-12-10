// web/src/components/shell/Composer.tsx
import { ArrowUp, Image as ImageIcon, MoreHorizontal, Plus, Square, X } from 'lucide-react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { lazy, Suspense, useRef, useState, type ReactNode, type RefObject } from 'react'

import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { imageFilesFromTransfer } from '@/lib/imageAttach'
import { cn } from '@/lib/utils'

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
 * The ••• menu now carries BOTH control groups at EVERY size (Suyash,
 * 2026-12-09 — the two pill rows were deleted). It stays lazy so the
 * dropdown primitive never lands in the entry chunk; the Suspense
 * fallback below renders a pixel-match of its trigger meanwhile, so the
 * resting bar looks finished before the chunk arrives.
 */
const ComposerAskMenu = lazy(() => import('./ComposerAskMenu'))

const MODE_SHORT: Record<Mode, string> = {
  quick: 'Quick',
  adaptive: 'Adaptive',
  deep: 'Deep',
}

/*
 * Press feedback shared by the bar's controls: a quick scale that settles
 * on the app's state curve. Pure CSS (no per-button Motion state) so the
 * resting bar does zero extra React work and the glass stays one static
 * pass; under Reduce Motion the scale is removed entirely, honouring
 * Apple's "no elastic flex" rule.
 */
const pressIcon =
  'transition-transform duration-[120ms] [transition-timing-function:var(--ease-out-expo)] active:scale-90 motion-reduce:transition-none motion-reduce:active:scale-100'
const pressText =
  'transition-transform duration-[120ms] [transition-timing-function:var(--ease-out-expo)] active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100'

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

/** Pixel-match of the real ••• trigger while its chunk loads. */
function AskMenuFallback({ mode }: { mode: Mode }) {
  return (
    <Button
      variant="ghost"
      size="sm"
      aria-label={`Answer mode: ${MODE_SHORT[mode]}. Change answer mode and sources`}
      className={cn(
        'h-9 gap-1.5 rounded-full px-3 text-ink-2 max-sm:h-11 max-sm:px-2',
        pressText,
      )}
      data-testid="composer-ask-menu"
    >
      <MoreHorizontal className="size-4" aria-hidden />
      <span className="text-ui font-medium max-[340px]:hidden">{MODE_SHORT[mode]}</span>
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
  /**
   * The latest finished answer found no matching passages. The footer
   * then drops its grounding claim — the app never claims a grounding
   * the last answer does not have.
   */
  noMatch?: boolean
  /** Images staged for this question (data URLs, device-downscaled). */
  attachments: string[]
  /** Files picked, dropped or pasted — the parent downscales + stages. */
  onAddImages: (files: File[]) => void
  onRemoveAttachment: (index: number) => void
}

/**
 * Floating Liquid Glass composer (Suyash, 2026-12-09 — replaces the docked
 * rectangle and the two pill rows he rejected).
 *
 * The bar is ONE pill-soft capsule of the app's shared glass material
 * (.glass-surface + the wide-bar lens map .glass-shape-bar), detached from
 * the screen edges with a margin below and to the sides — the floating
 * control layer Apple's rules reserve glass for (WWDC25 session 219:
 * glass only on controls that float above content; never on the answer
 * body). It holds only the essentials: the field, `+` (attach), the •••
 * menu (both the answer mode and the source scope live behind it at every
 * size), Find figures, a quiet "Teach me" (the guided-walk send — a
 * primary action, kept visible but understated), and Ask / Stop.
 *
 * The violet brand glow Suyash likes is kept and refined in index.css
 * (.composer-glow): a fine specular rim hugging the glass edge plus a
 * gentle wide falloff — one static layer, no neon ring — that deepens on
 * focus-within and drag-over, and goes static under Reduce Motion. The
 * glow wraps OUTSIDE the Effects element so the gold busy beam still
 * frames the capsule and the falloff is never clipped.
 *
 * Every behaviour from the docked composer is preserved: the props
 * contract, attach via `+`, drag-drop (rim turns to a "drop here" state),
 * paste, the thumbnail row with its pop animations, multiline growth to
 * max-h-40 on the box's layout spring, Enter to send / Shift+Enter for a
 * newline, Stop while busy, and Find figures disabled under two chars.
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
  noMatch,
  attachments,
  onAddImages,
  onRemoveAttachment,
}: ComposerProps) {
  const canSend =
    !busy && (value.trim().length > 0 || attachments.length > 0)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const reduceMotion = useReducedMotion()

  const box = (
    <motion.div
      layout={!reduceMotion}
      transition={{
        layout: { type: 'spring', stiffness: 300, damping: 32 },
      }}
      data-testid="composer-box"
      onDragOver={(e) => {
        e.preventDefault()
        setDragOver(true)
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setDragOver(false)
        const files = imageFilesFromTransfer(e.dataTransfer)
        if (files.length > 0) onAddImages(files)
      }}
      onPaste={(e) => {
        const files = imageFilesFromTransfer(e.clipboardData)
        if (files.length > 0) {
          e.preventDefault()
          onAddImages(files)
        }
      }}
      // The material + its own rim; the violet glow and the focus/drag
      // deepening live on the .composer-glow wrapper outside Effects.
      className="glass-surface glass-shape-bar relative overflow-hidden rounded-[1.75rem]"
    >
      {attachments.length > 0 && (
        <div
          className="flex flex-wrap gap-2 px-4 pt-4"
          data-testid="composer-attachments"
        >
          <AnimatePresence initial={false}>
            {attachments.map((src, i) => (
              <motion.div
                key={`${src.length}-${src.slice(-24)}`}
                layout={!reduceMotion}
                initial={{ opacity: 0, scale: 0.85 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.85 }}
                transition={{
                  duration: reduceMotion ? 0 : 0.18,
                  ease: [0.16, 1, 0.3, 1],
                }}
                className="relative"
              >
                <img
                  src={src}
                  alt={`Attached image ${i + 1}`}
                  className="h-16 w-16 rounded-md border border-border object-cover"
                />
                <button
                  type="button"
                  onClick={() => onRemoveAttachment(i)}
                  aria-label={`Remove image ${i + 1}`}
                  className="absolute -top-1.5 -right-1.5 flex size-5 items-center justify-center rounded-full border border-border bg-background text-ink-2 hover:text-foreground"
                >
                  <X className="size-3" aria-hidden />
                </button>
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
      )}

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
        placeholder="Ask Physics, Chemistry or Maths…"
        rows={1}
        aria-label="Ask a question"
        className="max-h-40 min-h-[46px] resize-none border-0 bg-transparent px-5 pt-4 text-body shadow-none focus-visible:ring-0 max-sm:px-4 max-sm:text-[15px] md:text-ui"
      />

      <div className="flex items-center gap-1 px-2 pt-1 pb-2.5 sm:gap-2 sm:px-3">
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          aria-hidden
          tabIndex={-1}
          onChange={(e) => {
            const files = Array.from(e.target.files ?? [])
            if (files.length > 0) onAddImages(files)
            e.target.value = ''
          }}
        />
        <Button
          onClick={() => fileInputRef.current?.click()}
          size="icon-lg"
          variant="ghost"
          aria-label="Attach an image"
          title="Attach an image"
          className={cn('rounded-full text-ink-2 max-sm:size-11', pressIcon)}
          data-testid="composer-attach"
        >
          <Plus />
        </Button>

        {/* Both control groups (answer mode + source scope) now live here,
            behind one ••• button, at every screen size. The trigger quietly
            names the current mode so the selection stays glanceable without
            opening the menu. */}
        <Suspense fallback={<AskMenuFallback mode={mode} />}>
          <ComposerAskMenu
            mode={mode}
            onModeChange={onModeChange}
            scope={scope}
            onScopeChange={onScopeChange}
          />
        </Suspense>

        <div className="flex-1" />

        {onFindFigures ? (
          <Button
            onClick={onFindFigures}
            disabled={value.trim().length < 2}
            size="icon-lg"
            variant="ghost"
            aria-label="Find figures for this question"
            title="Find figures for this question"
            className={cn('rounded-full text-ink-2 max-sm:size-11 max-[400px]:hidden', pressIcon)}
            data-testid="composer-figures"
          >
            <ImageIcon />
          </Button>
        ) : null}

        {busy && onStop ? (
          <Button
            onClick={onStop}
            size="sm"
            variant="ghost"
            className={cn(
              'h-9 rounded-full border border-border-strong px-3.5 text-ink-2 max-sm:h-11',
              pressText,
            )}
            aria-label="Stop generating"
          >
            <Square data-icon="inline-start" />
            Stop
          </Button>
        ) : (
          <>
            {/* Guided walk: a real send, kept visible but quiet — a text
                button on the material, never a pill competing with Ask.
                It drops to the icon-free short label on a phone so the
                row never overflows 390px. */}
            <Button
              onClick={onGuidedSend}
              disabled={!canSend}
              size="sm"
              variant="ghost"
              className={cn(
                'h-9 rounded-full px-3 text-ui font-medium text-ink-2 hover:text-foreground max-sm:h-11 max-sm:px-2.5',
                pressText,
              )}
              aria-label="Teach me step by step"
            >
              <span className="max-sm:hidden">Teach me step by step</span>
              <span className="sm:hidden max-[340px]:hidden">Teach me</span>
              <span className="min-[341px]:hidden">Teach</span>
            </Button>
            {/* The one tinted element on the bar — Apple's "tint on the
                primary action only". Round, finger-shaped, 44px on touch. */}
            <Button
              onClick={() => onSend()}
              disabled={!canSend}
              size="icon-lg"
              className={cn(
                'size-10 rounded-full max-sm:size-11',
                pressIcon,
              )}
              aria-label="Send question"
              title="Ask"
            >
              <ArrowUp />
            </Button>
          </>
        )}
      </div>
    </motion.div>
  )

  return (
    // No top border, no filled strip: the bar floats over the thread, so
    // only the column padding separates it from the content behind.
    <div className="flex-none bg-transparent">
      <div className="mx-auto w-full max-w-[860px] px-3 pt-2 pb-3 sm:px-6 sm:pb-4">
        {/* The refined violet glow: a fine rim + a wide soft falloff, one
            static layer in index.css. It wraps Effects so the gold busy
            beam still frames the capsule and the falloff is never clipped
            by the bar's own overflow-hidden. */}
        <div
          className={cn(
            'composer-glow',
            busy && 'is-busy',
            dragOver && 'is-dropping',
          )}
        >
          <Effects busy={busy}>{box}</Effects>
        </div>
        <p className="mt-2 hidden text-center text-meta text-ink-3 sm:block">
          Enter to send · Shift+Enter for a new line · Ctrl+K for commands —
          {noMatch
            ? 'the last answer found no matching passages in your notes, so it is not grounded in them.'
            : 'grounded in the available sources. Always check the cited scan.'}
        </p>
        <p className="mt-2 text-center text-meta text-ink-3 sm:hidden">
          {noMatch
            ? 'No matching passages in your notes for the last answer — it is not grounded in them.'
            : 'Grounded in the available sources. Always check the cited scan.'}
        </p>
      </div>
    </div>
  )
}
