import { useEffect, useRef } from 'react';
import Icon from './Icon';
import { useStore } from './store';

const SPEEDS = [
  ['0.75', '0.75×'],
  ['0.9', '0.9×'],
  ['1', '1×'],
  ['1.25', '1.25×'],
  ['1.5', '1.5×'],
];

// The gear and its speed menu. The engine owns the speed and closes the menu on Escape.
// refocus: a count; each new one gives the keyboard back to the gear
const SettingsMenu = ({ store, player, engine }) => {
  const { open, speed, refocus } = useStore(store);
  const wrapRef = useRef(null);
  const buttonRef = useRef(null);
  const p = (key) => engine.t('player', key);

  useEffect(() => {
    if (refocus) buttonRef.current?.focus();
  }, [refocus]);

  // a press anywhere else in the lesson closes it
  useEffect(() => {
    const modal = wrapRef.current?.closest('.l5-modal');
    if (!open || !modal) return undefined;
    const onDown = (event) => {
      if (!event.target.closest('.l5-set')) store.set({ open: false });
    };
    modal.addEventListener('mousedown', onDown);
    return () => modal.removeEventListener('mousedown', onDown);
  }, [open, store]);

  return (
    <div
      ref={wrapRef}
      className="l5-set"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !open) return;
        event.stopPropagation();
        event.preventDefault();
        store.set({ open: false, refocus: refocus + 1 });
      }}
    >
      <button
        ref={buttonRef}
        className="l5-set-btn"
        type="button"
        title={p('settings')}
        aria-label={p('settings')}
        aria-haspopup="menu"
        aria-expanded={open ? 'true' : 'false'}
        onClick={() => store.set({ open: !open })}
      >
        <Icon spec={engine.iconSpec('gear', 20)} />
      </button>
      <div className="l5-dd-menu l5-set-menu" role="menu" hidden={!open}>
        <div className="l5-set-row">
          <span>{p('speed')}</span>
          <div className="l5-seg" role="radiogroup" aria-label={p('speed')}>
            {SPEEDS.map(([value, label]) => (
              <button
                key={value}
                type="button"
                role="radio"
                data-speed={value}
                aria-checked={value === speed}
                onClick={() => {
                  player.setSpeed(+value);
                  store.set({ speed: value });
                }}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};

export default SettingsMenu;
