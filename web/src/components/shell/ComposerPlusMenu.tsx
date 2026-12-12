// web/src/components/shell/ComposerPlusMenu.tsx
import {
  Camera,
  FileUp,
  Footprints,
  Image as ImageIcon,
  Images,
  Lightbulb,
  Plus,
  Puzzle,
} from 'lucide-react'
import { useRef, useState, type CSSProperties } from 'react'

import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import { useMenuFit } from '@/lib/autoResize'

/**
 * The composer's + menu (Suyash, 2026-12-10, ChatGPT-clean bar):
 * Camera / Photos / Files attach a photo question, Plugins opens the
 * @ picker, Think harder raises effort, Teach step by step is the
 * guided send, Find figures searches the corpus. Every row ≥44px;
 * the panel is the kit glass menu with the readability backing.
 */
export interface ComposerPlusMenuProps {
  onCamera: () => void
  onPhotos: () => void
  onFiles: () => void
  onPlugins: () => void
  onThinkHarder: () => void
  thinkHarderOn: boolean
  onGuidedSend: () => void
  guidedDisabled: boolean
  onFindFigures?: () => void
  findFiguresDisabled: boolean
}

function Row({
  icon: Icon,
  name,
  desc,
  current,
  disabled,
  onPick,
}: {
  icon: typeof Camera
  name: string
  desc: string
  current?: boolean
  disabled?: boolean
  onPick: () => void
}) {
  return (
    <DropdownMenuItem
      onClick={onPick}
      disabled={disabled}
      aria-current={current || undefined}
      className={cn(
        'min-h-11 items-center gap-3 rounded-lg px-3 py-2',
        current && 'bg-highlight/12',
      )}
    >
      <span className="flex size-9 flex-none items-center justify-center rounded-full bg-raised text-ink-2">
        <Icon className="size-4.5" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className={cn('block text-body leading-snug', current && 'font-semibold')}>
          {name}
        </span>
        <span className="block text-ui leading-snug text-ink-2">{desc}</span>
      </span>
    </DropdownMenuItem>
  )
}

export default function ComposerPlusMenu(props: ComposerPlusMenuProps) {
  const [open, setOpen] = useState(false)
  const anchorRef = useRef<HTMLSpanElement | null>(null)
  const fit = useMenuFit(open, anchorRef)
  const pick = (fn: () => void) => () => {
    setOpen(false)
    fn()
  }
  return (
    <span ref={anchorRef} className="inline-flex">
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-lg"
            aria-label="Add to your question"
            title="Add"
            className={cn(
              'size-10 flex-none rounded-full text-ink-2 transition-transform duration-[120ms] [transition-timing-function:var(--ease-out-expo)] hover:text-foreground active:scale-90 max-sm:size-11 motion-reduce:transition-none motion-reduce:active:scale-100',
              open && 'rotate-45 text-foreground',
            )}
            data-testid="composer-plus"
          />
        }
      >
        <Plus aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        side={fit.side}
        sideOffset={10}
        style={{ '--jg-menu-available-height': `${fit.maxHeight}px` } as CSSProperties}
        className="max-h-[var(--jg-menu-available-height,min(70dvh,34rem))] w-[19rem] max-w-[calc(100vw-24px)] overflow-y-auto overscroll-contain"
      >
        <Row icon={Camera} name="Camera" desc="Photograph a question" onPick={pick(props.onCamera)} />
        <Row icon={Images} name="Photos" desc="Pick a photo of a question" onPick={pick(props.onPhotos)} />
        <Row icon={FileUp} name="Files" desc="Attach an image file" onPick={pick(props.onFiles)} />
        <Row icon={Puzzle} name="Plugins" desc="Modes and sources — or type @" onPick={pick(props.onPlugins)} />
        <Row
          icon={Lightbulb}
          name="Think harder"
          desc="Maximum thinking effort"
          current={props.thinkHarderOn}
          onPick={pick(props.onThinkHarder)}
        />
        <Row
          icon={Footprints}
          name="Teach me step by step"
          desc="Guided walk through the solution"
          disabled={props.guidedDisabled}
          onPick={pick(props.onGuidedSend)}
        />
        {props.onFindFigures ? (
          <Row
            icon={ImageIcon}
            name="Find figures"
            desc="Search note figures for this question"
            disabled={props.findFiguresDisabled}
            onPick={pick(props.onFindFigures)}
          />
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
    </span>
  )
}
