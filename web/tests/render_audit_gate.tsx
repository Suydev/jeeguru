import { createRoot, type Root } from 'react-dom/client'
import { flushSync } from 'react-dom'

import '@/index.css'
import { QuestionText } from '@/components/question/QuestionText'

type Segment = { qid: string; kind: string; text: string }

declare global {
  interface Window {
    renderAuditBatch: (segments: Segment[]) => Promise<void>
  }
}

let root: Root | null = null

window.renderAuditBatch = async (segments: Segment[]) => {
  const host = document.getElementById('root')!
  if (root) {
    flushSync(() => root!.unmount())
    root = null
  }
  host.replaceChildren()
  root = createRoot(host)
  flushSync(() => {
    root!.render(
      <main style={{ width: 358, padding: 0, margin: 0 }}>
        {segments.map((segment, index) => (
          <section
            key={`${segment.qid}:${segment.kind}:${index}`}
            data-audit-segment
            data-qid={segment.qid}
            data-kind={segment.kind}
            style={{ width: 358, overflow: 'visible' }}
          >
            <QuestionText text={segment.text} />
          </section>
        ))}
      </main>,
    )
  })
  await document.fonts.ready
  await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
}
