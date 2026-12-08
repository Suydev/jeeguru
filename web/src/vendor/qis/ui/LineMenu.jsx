import { useLayoutEffect, useRef } from 'react';
import Icon from './Icon';
import { useStore } from './store';

// The board's small menu; the engine keeps the entries and what they do, this renders and places it.
// Placed near the tap (cx, cy) or, with none, centred above the controls.
// store: { open, seq, cx, cy, entries: [{ icon, cls, hint, label }] }
const LineMenu = ({ store, player }) => {
  const { open, seq, cx, cy, entries } = useStore(store);
  const ref = useRef(null);

  useLayoutEffect(() => {
    const menu = ref.current;
    if (!open || !menu) return;
    const st = menu.closest('.l5-stage').getBoundingClientRect();
    const half = menu.offsetWidth / 2 + 8;
    if (cx == null) {
      menu.style.left = `${st.width / 2}px`;
      menu.style.top = `${Math.max(8, st.height - menu.offsetHeight - 12)}px`;
      return;
    }
    menu.style.left = `${Math.max(half, Math.min(st.width - half, cx - st.left))}px`;
    menu.style.top = `${Math.max(8, Math.min(st.height - menu.offsetHeight - 8, cy - st.top + 18))}px`;
  }, [open, seq, cx, cy]);

  return (
    <div ref={ref} className="l5-menu" hidden={!open}>
      {(entries || []).map((en, j) => (
        <button key={`${seq}-${j}`} className={en.cls || undefined} onClick={() => player.menuPick(j)}>
          <b>
            <Icon spec={en.icon} />
          </b>
          <span>
            {en.hint != null && <small>{en.hint}</small>}
            {en.label}
          </span>
        </button>
      ))}
    </div>
  );
};

export default LineMenu;
