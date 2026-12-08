import Icon from './Icon';
import { useStore } from './store';

// First-time hint beside the answer spots. The engine places it (left/top, data-side, --co), so they are not props.
const Coach = ({ store, player, engine }) => {
  const { open } = useStore(store);
  const p = (key) => engine.t('player', key);
  return (
    <div className="l5-coach" role="dialog" aria-label={p('coachLabel')} hidden={!open}>
      {open && (
        <>
          <div className="l5-coach-ic">
            <Icon spec={engine.iconSpec('tap', 20)} />
          </div>
          <div className="l5-coach-txt">
            <small>{p('coachNew')}</small>
            <b>{p('coachTitle')}</b>
            <span>{p('coachText')}</span>
          </div>
          <button type="button" className="l5-coach-ok" onClick={() => player.closeCoach(true)}>
            {p('coachOk')}
          </button>
          <i className="l5-coach-caret" aria-hidden="true" />
        </>
      )}
    </div>
  );
};

export default Coach;
