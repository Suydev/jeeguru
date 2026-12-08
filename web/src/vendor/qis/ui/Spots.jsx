import { useRef } from 'react';
import Icon from './Icon';
import { useStore } from './store';

// The circled answers on the board (an ask answered on the board, and the intro's demo of it). The engine places them (left/top/size and
// the key's place: styles, never props); `keep`: after a pick only that spot stays.
// store: { view: { kind, seq, keep, items: [{ key, path, tried, delay, aria }], hot (index), marks: { [i]: { ok, dim } }, away: { [i]: bool }, pick, onHot } | null }
const Spot = ({ item, i, v, engine }) => {
  const down = useRef(null);
  const ask = v.kind === 'ask';
  const hot = (on) => () => v.onHot(i, on);
  const mark = v.marks?.[i] || null;
  const dim = !mark && Object.values(v.marks || {}).some((m) => m.dim);
  const cls = [
    'l5-spot',
    item.tried && 'tried',
    v.away?.[i] && 'away',
    !mark && v.hot === i && 'hot',
    dim && 'dim',
    mark && (mark.ok ? 'ok' : 'bad'),
  ];
  return (
    <button
      className={cls.filter(Boolean).join(' ')}
      type="button"
      tabIndex={ask ? undefined : -1}
      aria-label={item.aria}
      disabled={item.tried || v.keep === i ? true : undefined}
      style={{ animationDelay: `${item.delay}ms`, '--rd': `${item.delay + 260}ms` }}
      {...(ask && {
        onPointerDown: (event) => {
          down.current = { x: event.clientX, y: event.clientY };
        },
        // a press that turns into a drag (moving the board) isn't a pick
        onClick: (event) => {
          const d = down.current;
          down.current = null;
          const moved = d && event.clientX && Math.hypot(event.clientX - d.x, event.clientY - d.y) > 10;
          if (!moved) v.pick(i);
        },
        onPointerEnter: hot(true),
        onPointerLeave: hot(false),
        onFocus: hot(true),
        onBlur: hot(false),
      })}
    >
      <svg viewBox="-50 -50 100 100" aria-hidden="true">
        <circle className="l5-spot-glow" r="47" />
        <circle className="l5-spot-fill" r="40" />
        <path className="l5-spot-ring" d={item.path} />
      </svg>
      <span className="l5-spot-key">
        {mark ? <Icon spec={engine.iconSpec(mark.ok ? 'check' : 'x', 12)} /> : item.key}
      </span>
    </button>
  );
};

const Spots = ({ store, engine }) => {
  const { view: v } = useStore(store);
  return (
    <div className="l5-spots" role="group" aria-label={engine.t('player', 'answerOnBoard')}>
      {v &&
        v.items.map((item, i) =>
          v.keep == null || v.keep === i ? (
            <Spot key={`${v.seq}-${i}`} item={item} i={i} v={v} engine={engine} />
          ) : null,
        )}
    </div>
  );
};

export default Spots;
