import Icon from './Icon';
import { useStore } from './store';

// "Stuck on a step?" list: one button per help card. Keyed by `seq` because the engine typesets the maths
// and marks the open one (aria-current) after render.
const HelpList = ({ store, engine }) => {
  const { seq, list } = useStore(store);
  const icon = (name) => <Icon spec={engine.iconSpec(name, 14)} />;
  return (
    <div className="l5-paths-list">
      {(list || []).map((x) => (
        <button
          key={`${seq}-${x.id}`}
          className={x.isNew ? 'l5-path new' : 'l5-path'}
          data-side={x.id}
          style={{ '--i': x.i }}
          aria-current={x.current ? 'true' : undefined}
          onClick={(event) => x.open(event.currentTarget)}
        >
          <b>{icon('help')}</b>
          <span>{x.label}</span>
          {(x.step || x.first) && (
            <em className="l5-path-peek">
              {x.step && <i className="l5-path-step">{x.step}</i>}
              {x.first && <span className="l5-path-first">{x.first}</span>}
            </em>
          )}
          {icon('arrow')}
        </button>
      ))}
    </div>
  );
};

export default HelpList;
