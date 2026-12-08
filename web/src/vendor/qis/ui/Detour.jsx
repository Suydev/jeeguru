import Icon from './Icon';
import { useStore } from './store';

// Banner over the board while a help card plays. The engine decides when it shows and fits the words (P.fitBanner).
const Detour = ({ store, player, engine }) => {
  const { open, label, backShort, sayShort, tiTitle } = useStore(store);
  const p = (key) => engine.t('player', key);
  const back = p('detourBack');
  return (
    <div className="l5-detour" role="status" hidden={!open}>
      <div className="l5-detour-txt">
        <small title={sayShort ? p('detour') : undefined}>{sayShort ? p('detourShort') : p('detour')}</small>
        <b title={tiTitle ? label : undefined}>{label}</b>
      </div>
      <button
        className="l5-detour-x"
        type="button"
        aria-label={backShort ? back : undefined}
        title={backShort ? back : undefined}
        onClick={() => player.skipDetour(true)}
      >
        <Icon spec={engine.iconSpec('back', 14)} />
        {backShort ? p('detourBackShort') : back}
      </button>
    </div>
  );
};

// The help chip beside a line that has a simpler explanation
export const HelpChip = ({ store, player, engine }) => {
  const { open } = useStore(store);
  const p = (key) => engine.t('player', key);
  return (
    <button className="l5-help" type="button" hidden={!open} onClick={() => player.chipClick()}>
      <b>
        <Icon spec={engine.iconSpec('help', 15)} />
      </b>
      <span>
        <small>{p('chipAsk')}</small>
        {p('chip')}
      </span>
    </button>
  );
};

export default Detour;
