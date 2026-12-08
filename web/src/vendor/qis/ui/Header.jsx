import { useStore } from './store';

// The header's words: the title, the state line beside it (P.fitHeadState picks the form that fits), and the steps of the solution on screen.
// store: { title, state, stateTitle, prog: { show, text, width, state, label, max, now } | null }
export const HeadTitle = ({ store }) => <span className="l5-title">{useStore(store).title}</span>;

export const HeadState = ({ store }) => {
  const { state, stateTitle } = useStore(store);
  return (
    <div className="l5-state" title={stateTitle ?? undefined}>
      {state}
    </div>
  );
};

export const Progress = ({ store }) => {
  const { prog: g } = useStore(store);
  return (
    <div
      className="l5-prog"
      role="progressbar"
      aria-valuemin="0"
      hidden={!g?.show}
      data-state={g?.state}
      aria-label={g?.label}
      aria-valuemax={g ? String(g.max) : undefined}
      aria-valuenow={g ? String(g.now) : undefined}
      aria-valuetext={g?.text}
    >
      <span className="l5-prog-t">{g?.text}</span>
      <span className="l5-prog-bar" aria-hidden="true">
        <i style={g ? { width: g.width } : undefined} />
      </span>
    </div>
  );
};
