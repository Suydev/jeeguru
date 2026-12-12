// Agent app-control tools (Suyash, 2026-12-12): the teacher agent may
// open/control every study part of the app for the student — concept
// sheets, drills, walk, saved, Studio, search, deck, notebook, tools,
// stats, missed, daily challenge, past chats. HARD BLOCK: Settings,
// account, delete, payment — never agent-controlled, no exceptions.
// Pure intent parser; AuthenticatedApp executes with existing openers
// (fingerprint kept, answer keeps running behind the opened page).

export type AgentAppAction =
  | { tool: 'open_concept_sheet'; chapter: string; label: string }
  | { tool: 'open_drill'; chapter: string; label: string }
  | { tool: 'open_walk'; label: string }
  | { tool: 'navigate'; page: string; label: string }
  | { tool: 'blocked'; label: string }

const BLOCKED =
  /\b(settings?|account|delete (my )?account|password|payment|pay|subscription|billing|sign ?out|log ?out|sign me out|log me out|profile|preferences|change (my )?password)\b/i

const PAGES: [RegExp, string, string][] = [
  [/\b(studio)\b/i, 'studio', 'Opening Guru Studio…'],
  [/\b(saved|remembered concepts?)\b/i, 'saved', 'Opening your saved concepts…'],
  [/\b(search|find in app|command palette)\b/i, 'search', 'Opening search…'],
  [/\b(doubt deck|deck|flashcards?)\b/i, 'deck', 'Opening your Doubt Deck…'],
  [/\b(notebook|my notes)\b/i, 'notebook', 'Opening your notebook…'],
  [/\b(tools? page|study tools)\b/i, 'tools', 'Opening study tools…'],
  [/\b(stats|progress|my progress)\b/i, 'stats', 'Opening your progress…'],
  [/\b(missed|mistakes?)\b/i, 'missed', 'Opening missed concepts…'],
  [/\b(daily challenge)\b/i, 'daily', 'Opening today’s challenge…'],
  [/\b(past chats?|chat history)\b/i, 'past-chats', 'Opening past chats…'],
  [/\b(pyq practice|practice pyqs?|question bank)\b/i, 'pyq', 'Opening PYQ practice…'],
  [/\b(concept sheets?|concept notes)\b/i, 'concepts', 'Opening Concept Sheets…'],
]

/** Chapter name after revise/open/practice verbs, cleaned. */
function chapterAfter(text: string): string | null {
  const m = text.match(
    /\b(?:revise|revision of|teach me|teach|explain|open|show me|practice|drill|study|learn)\b\s+(?:me\s+)?(?:the\s+)?(?:chapter\s+)?(.+?)(?:\s+deeply|\s+in depth|\s+fully|\s+sheet|\s+concept sheet|\s+drill|\s+pyqs?|\s+please|[.?!]|$)/i,
  )
  if (!m) return null
  const ch = m[1].replace(/\b(every|all|smallest|concepts?|of|class 12th|class 11th)\b/gi, ' ')
    .replace(/(\s+(chapter|in|deep|deeply|fully)\s*)+$/gi, '')
    .replace(/\s+/g, ' ').trim()
  return ch.length >= 3 && ch.length <= 60 ? ch : null
}

export function parseAgentAppIntent(raw: string): AgentAppAction | null {
  const text = raw.trim()
  if (!text) return null
  const wantsOpen = /\b(open|show|take me|go to|revise|practice|drill|walk|teach me|teach|explain|study|learn)\b/i.test(text)
  if (BLOCKED.test(text) && (wantsOpen || /\b(sign me out|log me out|change (my )?password|delete (my )?account)\b/i.test(text)))
    return { tool: 'blocked', label: 'Settings and account stay in your hands — I can’t open those.' }
  if (/\b(walk|whiteboard|board explanation)\b/i.test(text) && wantsOpen)
    return { tool: 'open_walk', label: 'Opening the walk…' }
  if (wantsOpen && !/\b(revise|revision|teach me|practice|drill)\b/i.test(text)) {
    for (const [re, page, label] of PAGES)
      if (re.test(text)) return { tool: 'navigate', page, label }
  }
  const chapter = chapterAfter(text)
  if (chapter && /\b(practice|drill|pyqs?)\b/i.test(text))
    return { tool: 'open_drill', chapter, label: `Opening ${chapter} drill…` }
  if (chapter && (/\b(revise|revision|open|show me)\b/i.test(text) || (/\b(teach|explain|study|learn)\b/i.test(text) && /\b(deeply|in depth|chapter|every|all concepts?)\b/i.test(text))))
    return { tool: 'open_concept_sheet', chapter, label: `Opening the ${chapter} Concept Sheet for you…` }
  if (wantsOpen) {
    for (const [re, page, label] of PAGES)
      if (re.test(text)) return { tool: 'navigate', page, label }
  }
  return null
}

export const AGENT_APP_TOOLS = [
  'open_concept_sheet', 'open_drill', 'open_walk', 'navigate:studio',
  'navigate:saved', 'navigate:search', 'navigate:deck', 'navigate:notebook',
  'navigate:tools', 'navigate:stats', 'navigate:missed', 'navigate:daily',
  'navigate:past-chats', 'navigate:pyq', 'navigate:concepts',
] as const
