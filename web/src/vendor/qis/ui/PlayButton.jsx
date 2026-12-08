import Icon from './Icon';
import { useStore } from './store';

// store: { face: { icon, label } | null, disabled }. React owns `disabled` here: nothing else writes it.
const PlayButton = ({ store, player, engine }) => {
  const { face, disabled } = useStore(store);
  return (
    <button className="l5-play" disabled={disabled} onClick={() => player.toggle()}>
      {face ? (
        <>
          <Icon spec={face.icon} />
          {face.label}
        </>
      ) : (
        engine.t('player', 'play')
      )}
    </button>
  );
};

export default PlayButton;
