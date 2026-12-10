/**
 * The floating status pill's brief: 3–4 student-plain words for the
 * teacher's current stage, present tense.
 *
 * The input is the exchange's stored status line, which is only ever set
 * from real backend events — agent stage events (lib/agentStages labels),
 * retrieval progress callbacks, and the context event — plus the client's
 * own send-time line. Nothing here is timed or decorative: every mapping
 * below names the real event family it comes from, and a status this map
 * does not recognise yields null (no pill) rather than a guessed brief.
 * The in-flow status row in Exchange stays as the visible surface for
 * those, so a real status is never shown twice and never lost.
 */
export function statusBrief(
  statusText: string,
  passageCount: number | null,
): string | null {
  const t = statusText.trim().replace(/…$/, '').trim()
  if (!t) return null

  // The context event: "Reading 12 passages · 3 diagrams…" — the count is
  // the real signal, so the brief carries it.
  if (passageCount !== null && /^Reading\s+\d+\s+passages/.test(t)) {
    return passageCount === 1 ? 'Reading 1 passage' : `Reading ${passageCount} passages`
  }

  switch (t) {
    // Send-time line (client) and the backend's identical planning event.
    case 'Preparing your evidence search':
      return 'Preparing your evidence search'
    // Agent stage labels (lib/agentStages.stageLabel).
    case 'Searching the notes':
    case 'Searching the web':
    case 'Searching the PYQ bank':
    case 'Finding similar PYQs':
    case 'Working out the plan':
    case 'Checking the evidence':
    case 'Preparing your practice set':
    case 'Creating a practice question':
    case 'Reading a page':
      return t
    case 'Writing the answer':
      return 'Writing your answer'
    // Fallback-path progress messages (jeeguru/webapp.py, advanced_retrieve.py).
    case 'Writing the explanation':
      return 'Writing your explanation'
    case 'Searching the local index':
    case 'Expanding queries and searching the index':
      return 'Searching the notes'
    case 'Checking evidence':
      return 'Checking the evidence'
    default:
      break
  }

  // Reading progress carries the real page: "Reading page 32",
  // "Reading page 32 too", "Looking at page 32 closely".
  const page = /(?:Reading page|Looking at page)\s+(\d+)/.exec(t)
  if (page) return `Reading page ${page[1]}`
  if (t.startsWith('Ranking') && t.includes('candidate passages'))
    return 'Ranking the passages'
  // The agent's evidence check reports its round: "Checking evidence · round 2".
  if (/^Checking evidence · round \d+$/.test(t)) return 'Checking the evidence'
  if (t.startsWith('Evidence is limited')) return 'Refining the search'
  return null
}
