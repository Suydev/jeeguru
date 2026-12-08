import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import Icon from '../Icon';
import { startHidden } from '../refs';
import { useStore } from '../store';

// The notes window (engine/notebook.js open/view), rendered into the engine's .nb-modal, which keeps its classes, motion and the click
// outside. The notes are this lesson's own: the header holds the feature's name, the lesson's title and where it is from, the Short / Full
// switch and the close button; a row of tabs, one per solution, sits under it (only when there is more than one); then the page in view. Each page showing has its own `seq`: fresh elements, as the HTML gave, since the engine measures, scrolls and
// marks them. The view's `hidden` is the engine's.
// store: { view, mode, at, page, busy }

// A tab per solution. With more than fit, the row scrolls sideways and says so: a fade and an arrow button at each edge that has more
// beyond it (the arrows scroll by most of a screenful; a finger or the wheel still scrolls it), and the tab in view is kept in sight.
const Tabs = ({ v, at }) => {
  const row = useRef(null);
  const [more, setMore] = useState({ l: false, r: false });
  const measure = useCallback(() => {
    const el = row.current;
    if (!el) return;
    const l = el.scrollLeft > 2;
    const r = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
    setMore((m) => (m.l === l && m.r === r ? m : { l, r }));
  }, []);
  useEffect(() => {
    const el = row.current;
    if (!el) return undefined;
    measure();
    el.addEventListener('scroll', measure, { passive: true });
    const ro = window.ResizeObserver ? new ResizeObserver(measure) : null;
    if (ro) {
      ro.observe(el);
      [].forEach.call(el.children, (c) => ro.observe(c));
    }
    window.addEventListener('resize', measure);
    return () => {
      el.removeEventListener('scroll', measure);
      window.removeEventListener('resize', measure);
      if (ro) ro.disconnect();
    };
  }, [measure, v.sheets.length]);
  useEffect(() => {
    const on = row.current && row.current.querySelector('.nb-tab.on');
    if (on && on.scrollIntoView) on.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [at]);
  const go = (dir) => {
    const el = row.current;
    if (el) el.scrollBy({ left: dir * Math.max(120, el.clientWidth * 0.7), behavior: 'smooth' });
  };
  return (
    <div className="nb-tabs-wrap" data-l={more.l ? '1' : undefined} data-r={more.r ? '1' : undefined}>
      <div ref={row} className="nb-tabs" role="tablist" aria-label={v.sheetsLabel}>
        {v.sheets.map((s, i) => (
          <button
            key={i}
            type="button"
            role="tab"
            data-i={i}
            className={i === at ? 'nb-tab on' : 'nb-tab'}
            aria-selected={String(i === at)}
            onClick={() => v.onSheet(i)}
          >
            <Icon spec={s.icon} />
            <span>{s.label}</span>
            {s.pages && <small>{s.pages}</small>}
          </button>
        ))}
      </div>
      {more.l && (
        <button
          type="button"
          className="nb-tabs-arrow l"
          tabIndex={-1}
          aria-label="Earlier solutions"
          onClick={() => go(-1)}
        >
          <i className="ph ph-caret-left" aria-hidden="true" />
        </button>
      )}
      {more.r && (
        <button
          type="button"
          className="nb-tabs-arrow r"
          tabIndex={-1}
          aria-label="More solutions"
          onClick={() => go(1)}
        >
          <i className="ph ph-caret-right" aria-hidden="true" />
        </button>
      )}
    </div>
  );
};

// The words with the working: one short reason a step, or his full explanation
const Switch = ({ v, mode }) => (
  <div className="nb-mode" role="radiogroup" aria-label={v.modeLabel}>
    {v.modes.map((m) => {
      const on = mode === m.m;
      return (
        <button
          key={m.m}
          type="button"
          role="radio"
          data-m={m.m}
          aria-checked={String(on)}
          className={on ? 'on' : undefined}
          onClick={() => v.onMode(m.m)}
        >
          <Icon spec={m.icon} />
          <span>{m.label}</span>
        </button>
      );
    })}
  </div>
);

// The sheet in view: page pictures (each with the real link over "View the question"), or the phone's notes, an element
const Page = ({ page, busy, onClick }) => {
  const box = useRef(null);
  const art = page && page.art;
  useLayoutEffect(() => {
    if (!art) return undefined;
    box.current.appendChild(art);
    return () => art.remove();
  }, [art]);
  const cls = `nb-page${page && page.flow ? ' flow' : ''}${busy ? ' busy' : ''}`;
  return (
    <div ref={box} className={cls} onClick={onClick}>
      {page &&
        !page.flow &&
        page.imgs.map((im, i) => {
          const img = <img key={`${page.seq}-${i}`} alt={im.alt} src={im.src} />;
          if (!im.link) return img;
          return (
            <span key={`${page.seq}-${i}`} className="nb-pgwrap">
              <img alt={im.alt} src={im.src} />
              <a className="nb-qlink" href={im.link.href} aria-label={im.link.aria} style={im.link.style} />
            </span>
          );
        })}
    </div>
  );
};

const View = ({ v, st }) => (
  <>
    {v.sheets && (
      <div className="nb-bar">
        <Tabs v={v} at={st.at} />
      </div>
    )}
    <div className="nb-stage">
      <Page page={st.page} busy={st.busy} onClick={(event) => v.onPage(event)} />
    </div>
  </>
);

const NotesWindow = ({ store, words, closeIcon, onClose }) => {
  const st = useStore(store);
  const { view } = st;
  return (
    <div className="nb" role="dialog" aria-modal="true" aria-label={words.title}>
      <header className="nb-head">
        <div className="nb-h">
          <div className="nb-h-top">
            <small className="nb-eyebrow">{words.title}</small>
            {view && view.meta && <span className="nb-meta">{view.meta}</span>}
          </div>
          <b title={view ? view.title : undefined}>{view && view.title}</b>
        </div>
        {view && <Switch v={view} mode={st.mode} />}
        <button type="button" className="nb-x" aria-label={words.close} onClick={() => onClose()}>
          <Icon spec={closeIcon} />
        </button>
      </header>
      <div ref={startHidden} className="nb-view">
        {view && <View key={view.seq} v={view} st={st} />}
      </div>
    </div>
  );
};

export default NotesWindow;
