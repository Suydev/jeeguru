import Icon from './Icon';
import { startHidden } from './refs';
import { useStore } from './store';

// A phone's full screen button. Its `hidden` is the engine's (it shows only where full screen helps). store: { on, label, icon }
export const FullButton = ({ store, player }) => {
  const { on, label, icon } = useStore(store);
  return (
    <button
      ref={startHidden}
      className="l5-full"
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={on == null ? undefined : String(on)}
      onClick={() => player.toggleFull()}
    >
      {icon && <Icon spec={icon} />}
    </button>
  );
};

// "Turn your phone sideways" over a scaled phone in portrait. store: { open }
export const TurnHint = ({ store, player, engine }) => {
  const { open } = useStore(store);
  if (!open) return null;
  return (
    <div className="l5-turn" role="status">
      <Icon spec={engine.iconSpec('turn', 18)} />
      <span>{engine.t('phone', 'turn')}</span>
      <button
        type="button"
        aria-label={engine.t('phone', 'dismiss')}
        onClick={(event) => {
          event.stopPropagation();
          player.hideTurn();
        }}
      >
        <Icon spec={engine.iconSpec('x', 16)} />
      </button>
    </div>
  );
};

// The notes page in the bar on a phone. Its `hidden` is the engine's; P.fitNotes picks the words that fit (fit: full, short, icon, none).
// store: { fit, text }
export const NotesBarButton = ({ store, player, engine }) => {
  const { fit, text } = useStore(store);
  const label = engine.t('player', 'notesPage');
  return (
    <button
      ref={startHidden}
      className="l5-saved-bar"
      type="button"
      title={label}
      aria-label={label}
      data-fit={fit}
      onClick={(event) => player.notesFromBar(event.currentTarget)}
    >
      <Icon spec={engine.iconSpec('notebook', 16)} />
      <span>{text ?? label}</span>
    </button>
  );
};
