import Icon from './Icon';
import { useStore } from './store';

// The check-in card, the tappable step boxes and the choice. The engine places the boxes and the choice every frame
// and marks the picked one (style, `on`, `away`, aria-pressed), so none of those is a prop.
const CheckIn = ({ store, engine }) => {
  const { card, left, lines, act } = useStore(store);
  const c = (key) => engine.t('checkin', key);
  const icon = (name) => <Icon spec={engine.iconSpec(name, 13)} />;
  return (
    <>
      <div className="l5-ci-lines" role="group" aria-label={c('hint')}>
        {lines &&
          lines.aria.map((aria, k) => (
            <button
              key={`${lines.seq}-${k}`}
              className="l5-ci-line"
              type="button"
              aria-pressed="false"
              aria-label={aria}
              onClick={() => lines.onPick(k)}
            />
          ))}
      </div>
      <div className="l5-ci-act" role="group" hidden={!act}>
        {act && (
          <>
            <button key={`${act.seq}-go`} className="l5-ci-go" type="button" onClick={() => act.go()}>
              {icon('restart')}
              <span>{c('explain')}</span>
            </button>
            {act.side != null && (
              <button key={`${act.seq}-side`} className="l5-ci-side" type="button" onClick={() => act.toSide()}>
                {icon('help')}
                <span>
                  <small>{c('stuck')}</small>
                  {act.side}
                </span>
              </button>
            )}
            <button key={`${act.seq}-no`} className="l5-ci-cancel" type="button" onClick={() => act.cancel()}>
              {c('cancel')}
            </button>
          </>
        )}
      </div>
      <section
        className="l5-ci"
        role="region"
        aria-live="polite"
        aria-label={c('aria')}
        data-state={card?.state}
        hidden={!card}
      >
        {card?.state === 'card' && (
          <>
            <div className="l5-ci-h">{c('title')}</div>
            <div className="l5-ci-row">
              <button className="l5-ci-yes" type="button" onClick={() => card.yes()}>
                {c('yes')}
              </button>
              <button className="l5-ci-no" type="button" onClick={() => card.unclear()}>
                {c('unclear')}
              </button>
            </div>
            {card.timed && (
              <div className="l5-ci-auto">
                <i className="l5-ci-bar">
                  <b />
                </i>
                <span className="l5-ci-left">{left}</span>
              </div>
            )}
          </>
        )}
        {card && card.state !== 'card' && (
          <>
            <div className="l5-ci-h">{c('hint')}</div>
            <div className="l5-ci-row">
              <button className="l5-ci-never" type="button" onClick={() => card.never()}>
                {c('never')}
              </button>
            </div>
          </>
        )}
      </section>
    </>
  );
};

export default CheckIn;
