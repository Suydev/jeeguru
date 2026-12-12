import { ArrowLeft } from 'lucide-react'
import { motion } from 'motion/react'

import { Button } from '@/components/ui/button'
import type { SolutionLanguage, StuckDetour } from './types'

export function StuckBranchView({ branch, language, onClose }: {
  branch: StuckDetour
  language: SolutionLanguage
  onClose: () => void
}) {
  const title = language === 'hi' ? branch.titleHi ?? branch.title : branch.title
  const body = language === 'hi' ? branch.bodyHi ?? branch.body : branch.body
  return <motion.section role="dialog" aria-modal="true" data-stuck-detour
    initial={{ opacity: 0, filter: 'blur(5px)' }}
    animate={{ opacity: 1, filter: 'blur(0px)' }}
    exit={{ opacity: 0 }} transition={{ duration: 0.128 }}
    className="absolute inset-x-3 bottom-3 z-30 rounded-xl border border-border-interactive bg-[color:var(--bg-2)] p-4 shadow-lg">
    <p className="text-meta font-semibold uppercase tracking-[0.12em] text-ink-3">Stuck here? A simpler way</p>
    <h3 className="mt-1 font-serif text-body">{title}</h3>
    <p className="mt-2 text-ui leading-relaxed text-ink-2">{body}</p>
    <Button size="sm" variant="outline" className="mt-4" onClick={onClose}>
      <ArrowLeft data-icon="inline-start" /> Back to the solution
    </Button>
  </motion.section>
}
