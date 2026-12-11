import { createStore, useStore } from './store';

// Slice 1 dock extras (2026-12-11): Photo and Speak are present but honest —
// they arrive with the live teacher (slices 3/5), so tapping says so in
// plain words instead of pretending to work. Question toggles the phone
// question sheet through the engine's own fold switch. One shared note
// store so the three buttons speak with one voice above the dock.
const noteStore = createStore({ text: null, seq: 0 });
let noteTimer = null;
const showNote = (text) => {
  noteStore.set({ text, seq: noteStore.get().seq + 1 });
  if (noteTimer) clearTimeout(noteTimer);
  noteTimer = setTimeout(() => noteStore.set({ text: null }), 4200);
};

const stroke = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
};

const MicIcon = () => (
  <svg viewBox="0 0 24 24" width="20" height="20" {...stroke}>
    <rect x="9" y="2" width="6" height="12" rx="3" />
    <path d="M5 10a7 7 0 0 0 14 0" />
    <path d="M12 19v3" />
  </svg>
);

const PhotoIcon = () => (
  <svg viewBox="0 0 24 24" width="20" height="20" {...stroke}>
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <circle cx="8.5" cy="10" r="1.6" />
    <path d="m21 15-5-5L5 21" />
  </svg>
);

const QuestionIcon = () => (
  <svg viewBox="0 0 24 24" width="20" height="20" {...stroke}>
    <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" />
    <path d="M14 3v6h6" />
    <path d="M9 14h6M9 17h4" />
  </svg>
);

export const PhotoButton = () => (
  <button
    className="l5-dock-btn l5-dock-photo"
    type="button"
    aria-label="Attach a photo"
    title="Attach a photo"
    onClick={() =>
      showNote('Photo doubts come with the live teacher — soon. For now, tap ? if you are stuck on a line.')
    }
  >
    <PhotoIcon />
  </button>
);

export const SpeakButton = () => (
  <button
    className="l5-dock-speak"
    type="button"
    aria-label="Speak to the teacher"
    onClick={() =>
      showNote('Speaking to the teacher comes with the live teacher — soon. For now, tap ? if you are stuck on a line.')
    }
  >
    <MicIcon />
    <span>Speak</span>
  </button>
);

export const QuestionButton = ({ player }) => (
  <button
    className="l5-dock-btn l5-dock-question"
    type="button"
    aria-label="Question"
    title="Question"
    onClick={() => player.qToggle()}
  >
    <QuestionIcon />
  </button>
);

export const DockNote = () => {
  const { text, seq } = useStore(noteStore);
  if (!text) return null;
  return (
    <div key={seq} className="l5-dock-note" role="status">
      {text}
    </div>
  );
};
