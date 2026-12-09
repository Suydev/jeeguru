import { InteractiveSolutionWalk } from './InteractiveSolutionWalk'
import type { InteractiveSolutionWalkData } from './types'

export const WALK_FIXTURE: InteractiveSolutionWalkData = {
  schemaVersion: 2,
  walkId: 'qis-check-walk',
  question: 'A 2 kg block is pulled on a rough horizontal surface. Which force balances its weight?',
  opening: {
    intro: 'Build the free-body diagram first.',
    introHi: 'Pehle free-body diagram banate hain.',
    attemptEcho: 'You marked friction. Let us find where it slips.',
    attempt: { markedAnswer: 'friction', correctAnswer: 'normal reaction', correct: false },
  },
  reading: {
    lines: [
      {
        id: 'read-given',
        role: 'given',
        text: 'A 2 kg block is pulled on a rough horizontal surface.',
        narration: 'A 2 kilogram block is pulled on a rough horizontal surface.',
      },
      {
        id: 'read-find',
        role: 'find',
        text: 'Find which force balances its weight.',
        narration: 'We need the force that balances its weight.',
      },
    ],
  },
  steps: [
    {
      id: 'forces',
      title: 'List the forces',
      lines: [
        {
          id: 'weight-line',
          role: 'given',
          text: 'The weight acts vertically downward.',
          textHi: 'Weight vertically downward lagta hai.',
          tex: 'W = mg',
          narration: 'The weight acts vertically downward.',
        },
      ],
      gate: {
        id: 'balance-gate',
        type: 'your-turn',
        prompt: 'Which force balances the weight?',
        promptHi: 'Weight ko kaunsa force balance karta hai?',
        options: ['Friction', 'Normal reaction'],
        optionsHi: ['Friction', 'Normal reaction'],
        correctIndex: 1,
        hint: 'Listen for the force perpendicular to the surface.',
        wrongExplanation: 'Friction acts along the surface, not vertically.',
        correctExplanation: 'The normal reaction is perpendicular to the surface.',
      },
    },
    {
      id: 'resolve',
      title: 'Resolve vertically',
      lines: [
        {
          id: 'normal-line',
          role: 'derivation',
          text: 'There is no vertical acceleration, so the vertical forces balance.',
          tex: 'N - mg = 0',
          narration: 'There is no vertical acceleration, so the vertical forces balance.',
          referBackLineId: 'weight-line',
        },
        {
          id: 'answer-line',
          role: 'correct',
          text: 'Therefore the normal reaction balances the weight.',
          tex: 'N = mg',
          narration: 'Therefore the normal reaction balances the weight.',
        },
      ],
      stuck: {
        lineId: 'normal-line',
        title: 'Why is vertical acceleration zero?',
        titleHi: 'Vertical acceleration zero kyun hai?',
        body: 'The block stays on the horizontal surface. It does not move up or sink down, so its vertical acceleration is zero.',
        bodyHi: 'Block surface par hi rehta hai. Woh upar ya neeche nahi jaata, isliye vertical acceleration zero hai.',
      },
    },
    {
      id: 'key-point',
      title: 'Key point',
      lines: [
        {
          id: 'key-line',
          role: 'key-point',
          text: 'Balance forces separately along perpendicular directions.',
          narration: 'Balance forces separately along perpendicular directions.',
        },
      ],
      gate: { id: 'clear-gate', type: 'check-in', prompt: 'Clear so far?' },
    },
  ],
  keyPoints: ['Draw the free-body diagram.', 'Resolve forces by direction.'],
  insight: 'Friction acts parallel to the contact surface; normal reaction acts perpendicular to it.',
  evidence: [{ file: 'MECHANICS NOTES.pdf', page: 12 }],
  notes: {
    answer: 'Normal reaction',
    method: 'Draw the free-body diagram and balance vertical forces.',
    keyFormula: 'N = mg',
    keyPoints: ['Weight is vertical.', 'Normal reaction is perpendicular to the surface.'],
    evidence: [{ file: 'MECHANICS NOTES.pdf', page: 12 }],
  },
  ending: { confidencePrompt: 'How sure are you now?' },
}

export function WalkFixturePage() {
  return <InteractiveSolutionWalk walk={WALK_FIXTURE} onOpenNotes={() => undefined} onBackToAnswer={() => undefined} />
}
