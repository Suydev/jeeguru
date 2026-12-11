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

// Slice 1 stages (2026-12-11): Read -> Plan -> Solve -> Check -> Done,
// derived from the player's real segment progress (steps store: segs/k/f,
// the same model the seek rail paints) — never a fake Step x of y or clock.
// First segment is the reading, the next is the plan/opening move, the
// last is the check; Done only when the route itself reports done.
const STAGES = ['Read', 'Plan', 'Solve', 'Check', 'Done'];
export const Stages = ({ head, steps, tray, ci }) => {
  const { prog } = useStore(head);
  const { segs, k, time, of } = useStore(steps);
  const trayView = useStore(tray).view;
  const ciCard = useStore(ci).card;
  const n = segs?.length ?? 0;
  // Bands of the lesson's own clock (steps store time/of): reading and
  // the plan live inside the first segment, so segment index alone
  // would sit on Read too long. Segment position can only move the
  // stage forward, never back.
  const secs = (v) => {
    const m = /(\d+):(\d{2})/.exec(v ?? '');
    return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
  };
  const total = secs(of);
  const frac = total > 0 ? secs(time) / total : 0;
  let current = frac < 0.14 ? 0 : frac < 0.26 ? 1 : frac < 0.86 ? 2 : 3;
  if (n > 1 && k >= n - 1) current = Math.max(current, 3);
  else if (k >= 2) current = Math.max(current, 2);
  else if (k === 1) current = Math.max(current, 1);
  if (prog?.state === 'done' || trayView?.kind === 'end' || ciCard) current = 4;
  return (
    <div className="l5-stages" role="list" aria-label={`Stage: ${STAGES[current]}`}>
      {STAGES.map((label, i) => (
        <span
          key={label}
          role="listitem"
          className={i === current ? 'on' : i < current ? 'past' : ''}
          aria-current={i === current ? 'step' : undefined}
        >
          <i aria-hidden="true" />
          {label}
        </span>
      ))}
    </div>
  );
};
