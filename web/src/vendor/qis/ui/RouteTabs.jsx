import Icon from './Icon';
import { startHidden } from './refs';
import { useStore } from './store';

const Caret = () => (
  <svg className="l5-route-caret" viewBox="0 0 12 12" aria-hidden="true">
    <path d="M2.5 4.5 6 8l3.5-3.5" />
  </svg>
);

// The solution switch in the header: a tab per solution (it scrolls when they do not fit), and on a phone the sheet listing them all.
// The bar's `hidden` and `open` class are the engine's (the intro shows the bar; P.routeSheet opens it).
// store: { of, label, tabs, sheet, demo, onKey }
const RouteTabs = ({ store }) => {
  const { of, label, tabs, sheet, demo, onKey } = useStore(store);
  return (
    <div
      ref={startHidden}
      className="l5-routes"
      role="tablist"
      aria-label={tabs ? label : undefined}
      onKeyDown={onKey && ((event) => onKey(event.nativeEvent))}
    >
      {tabs &&
        tabs.map((t, i) => (
          <button
            key={`${of}-${i}`}
            className={`l5-route${t.on ? ' on' : ''}`}
            type="button"
            role="tab"
            title={t.title || undefined}
            aria-selected={String(t.on)}
            tabIndex={t.on ? 0 : -1}
            data-state={t.state}
            onClick={() => t.pick()}
          >
            <i className="l5-route-ic">
              <Icon spec={t.icon} />
            </i>
            <span className="l5-route-t">{t.name}</span>
            <Caret />
          </button>
        ))}
      {!tabs &&
        demo &&
        demo.map((t, i) => (
          <span key={i} className={t.on ? 'l5-route on' : 'l5-route'}>
            <i className="l5-route-ic">
              <Icon spec={t.icon} />
            </i>
            <span className="l5-route-t">{t.name}</span>
          </span>
        ))}
      {sheet && (
        <div className="l5-routes-sheet">
          {sheet.map((r, i) => (
            <button
              key={i}
              className={r.on ? 'l5-sheet-row on' : 'l5-sheet-row'}
              type="button"
              data-state={r.state}
              onClick={() => r.pick()}
            >
              <i>
                <Icon spec={r.icon} />
              </i>
              <span className="l5-sheet-t">
                <b>{r.name}</b>
                <small>{r.meta}</small>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

export default RouteTabs;
