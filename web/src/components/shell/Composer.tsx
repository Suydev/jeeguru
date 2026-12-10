// web/src/components/shell/Composer.tsx
import {
  ArrowUp,
  BookOpen,
  Footprints,
  Lightbulb,
  Mic,
  MoreHorizontal,
  Search,
  Square,
  Telescope,
  X,
  Zap,
} from 'lucide-react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react'

import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { VoiceBar } from '@/components/voice/VoiceBar'
import { imageFilesFromTransfer } from '@/lib/imageAttach'
import { useSpeechInput } from '@/lib/speechInput'
import { cn } from '@/lib/utils'

const BorderBeam = lazy(async () => ({
  default: (await import('border-beam')).BorderBeam,
}))
const VoiceBeam = lazy(async () => ({
  default: (await import('voice-glow')).VoiceBeam,
}))
const ComposerAskMenu = lazy(() => import('./ComposerAskMenu'))
const ComposerPlusMenu = lazy(() => import('./ComposerPlusMenu'))

export type Mode = 'quick' | 'adaptive' | 'deep'
export type Scope = 'notes' | 'notes-pyq' | 'pyq'
/** Thinking effort — the provider's real levels; auto sends nothing. */
export type Effort = 'auto' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'

const MODE_SHORT: Record<Mode, string> = {
  quick: 'Quick',
  adaptive: 'Adaptive',
  deep: 'Deep',
}

const pressIcon =
  'transition-transform duration-[120ms] [transition-timing-function:var(--ease-out-expo)] active:scale-90 motion-reduce:transition-none motion-reduce:active:scale-100'
const pressText =
  'transition-transform duration-[120ms] [transition-timing-function:var(--ease-out-expo)] active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100'

function Effects({ busy, children }: { busy: boolean; children: ReactNode }) {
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

function AskMenuFallback({ mode, effort }: { mode: Mode; effort: Effort }) {
  return (
    <Button
      variant="ghost"
      size="sm"
      aria-label={`Answer mode: ${MODE_SHORT[mode]}`}
      className={cn('h-9 gap-1.5 rounded-full px-2.5 text-ink-2 max-sm:h-11', pressText)}
      data-testid="composer-ask-menu"
    >
      <MoreHorizontal className="size-4" aria-hidden />
      <span className="text-ui font-medium max-[560px]:hidden">
        {MODE_SHORT[mode]}
        {effort !== 'auto' ? ` · ${effort[0].toUpperCase()}${effort.slice(1)}` : ''}
      </span>
    </Button>
  )
}

/** Plugins the @ picker offers — our modes/sources as named tools. */
interface Plugin {
  id: string
  name: string
  desc: string
  icon: typeof Telescope
  apply: (c: ComposerProps) => void
  active: (c: ComposerProps) => boolean
}

const PLUGINS: Plugin[] = [
  {
    id: 'deep',
    name: 'Deep research',
    desc: 'Widest search, re-checked',
    icon: Telescope,
    apply: (c) => c.onModeChange('deep'),
    active: (c) => c.mode === 'deep',
  },
  {
    id: 'study',
    name: 'Study',
    desc: 'Adaptive search of notes + PYQ',
    icon: BookOpen,
    apply: (c) => {
      c.onModeChange('adaptive')
      c.onScopeChange('notes-pyq')
    },
    active: (c) => c.mode === 'adaptive' && c.scope === 'notes-pyq',
  },
  {
    id: 'quick',
    name: 'Quick',
    desc: 'Fast keyword search',
    icon: Zap,
    apply: (c) => c.onModeChange('quick'),
    active: (c) => c.mode === 'quick',
  },
  {
    id: 'think',
    name: 'Think harder',
    desc: 'Maximum thinking effort',
    icon: Lightbulb,
    apply: (c) => c.onEffortChange('max'),
    active: (c) => c.effort === 'max',
  },
  {
    id: 'pyq',
    name: 'PYQ only',
    desc: 'Search past-year questions only',
    icon: Search,
    apply: (c) => c.onScopeChange('pyq'),
    active: (c) => c.scope === 'pyq',
  },
  {
    id: 'teach',
    name: 'Teach step by step',
    desc: 'Guided walk through the solution',
    icon: Footprints,
    apply: () => {},
    active: () => false,
  },
]

export interface ComposerProps {
  value: string
  onValueChange: (v: string) => void
  mode: Mode
  onModeChange: (m: Mode) => void
  scope: Scope
  onScopeChange: (s: Scope) => void
  effort: Effort
  onEffortChange: (e: Effort) => void
  busy: boolean
  onSend: () => void
  onGuidedSend: () => void
  onStop?: () => void
  onFindFigures?: () => void
  inputRef?: RefObject<HTMLTextAreaElement | null>
  noMatch?: boolean
  attachments: string[]
  onAddImages: (files: File[]) => void
  onRemoveAttachment: (index: number) => void
}

/**
 * Slim floating composer (Suyash, 2026-12-10 — ChatGPT-clean bar):
 * ONE row pill at rest — + menu, field, mode/effort chip, send. The
 * field grows with the text; attachments sit inside the pill; typing
 * @ opens the plugin picker and the chosen plugin rides as an inline
 * chip in the text line. Teach step by step lives in the + menu and
 * the @ picker. Glass material + violet glow unchanged.
 */
export function Composer(props: ComposerProps) {
  const {
    value,
    onValueChange,
    mode,
    scope,
    effort,
    onEffortChange,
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
  } = props
  const canSend = !busy && (value.trim().length > 0 || attachments.length > 0)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const cameraInputRef = useRef<HTMLInputElement | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const [chip, setChip] = useState<string | null>(null)
  const chipPrev = useRef<{ mode: Mode; scope: Scope; effort: Effort } | null>(null)
  const [pickerForced, setPickerForced] = useState(false)
  const reduceMotion = useReducedMotion()
  const speech = useSpeechInput({ lang: 'en-IN' })
  const voiceBase = useRef('')
  const [pendingVoiceSend, setPendingVoiceSend] = useState<string | null>(null)

  const spoken = [speech.transcript, speech.interim].filter(Boolean).join(' ').trim()
  const settleVoice = () => {
    const combined = [voiceBase.current.trim(), spoken].filter(Boolean).join(' ')
    speech.stop()
    speech.reset()
    onValueChange(combined)
    return combined
  }
  // Voice send: wait until the settled text is the composer's value,
  // then send through the normal path.
  useEffect(() => {
    if (pendingVoiceSend !== null && value === pendingVoiceSend) {
      setPendingVoiceSend(null)
      if (pendingVoiceSend.trim() || attachments.length > 0) onSend()
    }
  }, [pendingVoiceSend, value, attachments.length, onSend])

  // @ picker: an @ at a word boundary near the end opens it; the text
  // after @ filters. Forced open from the + menu's Plugins row.
  const atMatch = /(?:^|\s)@([\w ]*)$/.exec(value)
  const pickerQuery = pickerForced ? '' : (atMatch?.[1] ?? null)
  const pickerOpen = pickerQuery !== null
  const pickerItems = pickerOpen
    ? PLUGINS.filter((p) =>
        p.name.toLowerCase().includes(pickerQuery.trim().toLowerCase()),
      )
    : []

  const pickPlugin = (p: Plugin) => {
    if (atMatch) {
      onValueChange(value.slice(0, value.length - atMatch[0].length) +
        (atMatch[0].startsWith(' ') ? ' ' : ''))
    }
    setPickerForced(false)
    if (p.id === 'teach') {
      if (canSend) onGuidedSend()
      return
    }
    chipPrev.current = { mode, scope, effort }
    p.apply(props)
    setChip(p.name)
    inputRef?.current?.focus()
  }

  const picker = pickerOpen && pickerItems.length > 0 ? (
      <div
        role="listbox"
        aria-label="Plugins"
        data-testid="composer-plugin-picker"
        className="absolute right-2 bottom-full mb-2.5 left-2 z-20 overflow-hidden rounded-2xl border border-border-strong bg-popover/95 shadow-xl backdrop-blur-[18px] backdrop-saturate-150 sm:right-auto sm:w-[19rem]"
      >
        <div className="px-3 pt-2.5 pb-1 text-meta font-medium tracking-[0.08em] text-ink-3 uppercase">
          Plugins
        </div>
        {pickerItems.map((p) => {
          const Icon = p.icon
          return (
            <button
              key={p.id}
              type="button"
              role="option"
              aria-selected={p.active(props)}
              onClick={() => pickPlugin(p)}
              className={cn(
                'flex min-h-11 w-full items-center gap-3 px-3 py-2 text-left outline-none hover:bg-raised focus-visible:bg-raised',
                p.active(props) && 'bg-highlight/12',
              )}
            >
              <span className="flex size-9 flex-none items-center justify-center rounded-full bg-raised text-ink-2">
                <Icon className="size-4.5" aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-body leading-snug">{p.name}</span>
                <span className="block text-ui leading-snug text-ink-2">{p.desc}</span>
              </span>
            </button>
          )
        })}
      </div>
  ) : null

  const box = (
    <motion.div
      layout={!reduceMotion}
      transition={{ layout: { type: 'spring', stiffness: 300, damping: 32 } }}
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
      className="glass-surface glass-shape-bar relative rounded-[1.75rem]"
    >

      {attachments.length > 0 && (
        <div className="flex flex-wrap gap-2 px-3 pt-3" data-testid="composer-attachments">
          <AnimatePresence initial={false}>
            {attachments.map((src, i) => (
              <motion.div
                key={`${src.length}-${src.slice(-24)}`}
                layout={!reduceMotion}
                initial={{ opacity: 0, scale: 0.85 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.85 }}
                transition={{ duration: reduceMotion ? 0 : 0.18, ease: [0.16, 1, 0.3, 1] }}
                className="relative"
              >
                <img
                  src={src}
                  alt={`Attached image ${i + 1}`}
                  className="h-16 w-16 rounded-xl border border-border object-cover"
                />
                <button
                  type="button"
                  onClick={() => onRemoveAttachment(i)}
                  aria-label={`Remove image ${i + 1}`}
                  className="absolute -top-1.5 -right-1.5 flex size-6 items-center justify-center rounded-full border border-border bg-background text-ink-2 hover:text-foreground"
                >
                  <X className="size-3.5" aria-hidden />
                </button>
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
      )}

      <div className="flex items-end gap-0.5 px-1.5 py-1.5 sm:gap-1 sm:px-2">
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
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          aria-hidden
          tabIndex={-1}
          onChange={(e) => {
            const files = Array.from(e.target.files ?? [])
            if (files.length > 0) onAddImages(files)
            e.target.value = ''
          }}
        />
        <Suspense
          fallback={
            <span className="flex size-10 flex-none items-center justify-center text-ink-2 max-sm:size-11" aria-hidden>
              +
            </span>
          }
        >
          <ComposerPlusMenu
            onCamera={() => cameraInputRef.current?.click()}
            onPhotos={() => fileInputRef.current?.click()}
            onFiles={() => fileInputRef.current?.click()}
            onPlugins={() => {
              setPickerForced(true)
              inputRef?.current?.focus()
            }}
            onThinkHarder={() =>
              onEffortChange(effort === 'max' ? 'auto' : 'max')
            }
            thinkHarderOn={effort === 'max'}
            onGuidedSend={onGuidedSend}
            guidedDisabled={!canSend}
            onFindFigures={onFindFigures}
            findFiguresDisabled={value.trim().length < 2}
          />
        </Suspense>

        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5">
          {chip ? (
            <span
              data-testid="composer-plugin-chip"
              className="my-1 inline-flex min-h-8 flex-none items-center gap-1 rounded-full bg-highlight/15 py-0.5 pr-1 pl-2.5 text-ui font-semibold text-highlight"
            >
              {chip}
              <button
                type="button"
                aria-label={`Remove ${chip}`}
                onClick={() => {
                  // Removing the chip undoes what the plugin applied.
                  if (chipPrev.current) {
                    props.onModeChange(chipPrev.current.mode)
                    props.onScopeChange(chipPrev.current.scope)
                    onEffortChange(chipPrev.current.effort)
                    chipPrev.current = null
                  }
                  setChip(null)
                }}
                className="flex size-6 items-center justify-center rounded-full hover:bg-highlight/20"
              >
                <X className="size-3.5" aria-hidden />
              </button>
            </span>
          ) : null}
          <Textarea
            ref={inputRef}
            value={value}
            onChange={(e) => {
              setPickerForced(false)
              onValueChange(e.target.value)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && pickerOpen) {
                setPickerForced(false)
                return
              }
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                if (pickerOpen && pickerItems.length > 0) {
                  pickPlugin(pickerItems[0])
                } else if (canSend) {
                  setChip(null)
                  onSend()
                }
              }
            }}
            placeholder="Ask Physics, Chemistry or Maths…"
            rows={1}
            aria-label="Ask a question"
            className="max-h-40 min-h-11 min-w-[8rem] flex-1 resize-none border-0 bg-transparent px-1.5 py-2.5 text-body shadow-none focus-visible:ring-0 max-sm:text-[15px] md:text-ui"
          />
        </div>

        {speech.supported && !busy ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-lg"
            aria-label="Speak your question"
            data-testid="composer-mic"
            onClick={() => {
              voiceBase.current = value
              speech.reset()
              speech.start()
            }}
            className={cn('size-10 flex-none rounded-full text-ink-2 max-sm:size-11', pressIcon)}
          >
            <Mic aria-hidden />
          </Button>
        ) : null}

        <Suspense fallback={<AskMenuFallback mode={mode} effort={effort} />}>
          <ComposerAskMenu
            mode={mode}
            onModeChange={props.onModeChange}
            scope={scope}
            onScopeChange={props.onScopeChange}
            effort={effort}
            onEffortChange={onEffortChange}
          />
        </Suspense>

        {busy && onStop ? (
          <Button
            onClick={onStop}
            size="icon-lg"
            variant="ghost"
            className={cn('size-10 flex-none rounded-full border border-border-strong text-ink-2 max-sm:size-11', pressIcon)}
            aria-label="Stop generating"
          >
            <Square aria-hidden />
          </Button>
        ) : (
          <Button
            onClick={() => {
              setChip(null)
              onSend()
            }}
            disabled={!canSend}
            size="icon-lg"
            className={cn('size-10 flex-none rounded-full max-sm:size-11', pressIcon)}
            aria-label="Send question"
            title="Ask"
          >
            <ArrowUp aria-hidden />
          </Button>
        )}
      </div>
    </motion.div>
  )

  return (
    <div className="flex-none bg-transparent">
      <div className="mx-auto w-full max-w-[860px] px-3 pt-2 pb-3 sm:px-6 sm:pb-4">
        <div className={cn('composer-glow relative', busy && 'is-busy', dragOver && 'is-dropping')}>
          {picker}
          {speech.state === 'listening' ? (
            <AnimatePresence mode="wait">
              <VoiceBar
                key="voice"
                transcript={speech.transcript}
                interim={speech.interim}
                seconds={speech.seconds}
                levels={speech.levels}
                onDiscard={() => speech.discard()}
                onStop={() => {
                  settleVoice()
                  inputRef?.current?.focus()
                }}
                onSend={() => setPendingVoiceSend(settleVoice())}
                sendDisabled={!spoken && !voiceBase.current.trim() && attachments.length === 0}
              />
            </AnimatePresence>
          ) : (
            <Effects busy={busy}>{box}</Effects>
          )}
          {speech.state === 'error' && speech.error ? (
            <p role="alert" className="mt-2 text-center text-meta text-ink-2">
              {speech.error}
            </p>
          ) : null}
        </div>
        <p className="mt-2 hidden text-center text-meta text-ink-3 sm:block">
          Enter to send · Shift+Enter for a new line · @ for plugins · Ctrl+K for commands —{' '}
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
