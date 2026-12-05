import { Copy, Pencil } from 'lucide-react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'

export function QuestionHeader({
  eyebrow,
  question,
  onEdit,
}: {
  eyebrow: string
  question: string
  onEdit?: () => void
}) {
  return (
    <div>
      <p className="text-meta font-medium tracking-[0.08em] text-ink-2 uppercase">
        {eyebrow}
      </p>
      <div className="mt-2 flex items-start justify-between gap-3">
        <h2 className="text-question font-semibold">{question}</h2>
        <div className="flex flex-none gap-1 pt-1">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Edit question"
            className="text-ink-3"
            onClick={() =>
              onEdit
                ? onEdit()
                : toast('Edit arrives in Phase 2', {
                    description: 'Re-running from an edited question forks the chat.',
                  })
            }
          >
            <Pencil />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Copy question"
            className="text-ink-3"
            onClick={() => {
              void navigator.clipboard?.writeText(question)
              toast('Question copied')
            }}
          >
            <Copy />
          </Button>
        </div>
      </div>
      <div className="mt-4 border-b border-border" />
    </div>
  )
}
