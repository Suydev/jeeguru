import { useCallback, useEffect, useRef, useState } from 'react';
import Icon from './Icon';
import { useStore } from './store';
import usePopover from './usePopover';

// The launch card in the QIS tab; the engine keeps only the model (this.launchSet).
// A section, not a button: a click on it still opens the lesson (tools and tests rely on it), but only the thumbnail, Start and the ways
// react to the pointer; the keyboard and a screen reader get one real button, Start, and one per solution.

// The play mark: a ring and a triangle centred by its area, not its box
const PLAY = (() => {
  const C = 24;
  const H = 17;
  const w = (H * Math.sqrt(3)) / 2;
  const x0 = C - w / 3;
  const f = (v) => +v.toFixed(2);
  return { C, R: 23.25, d: `M${f(x0)} ${f(C - H / 2)}L${f(x0 + w)} ${C}L${f(x0)} ${f(C + H / 2)}Z` };
})();

const PlayMark = () => (
  <svg viewBox="0 0 48 48" aria-hidden="true" focusable="false">
    <circle className="l5-play-ring" cx={PLAY.C} cy={PLAY.C} r={PLAY.R} />
    <path className="l5-play-tri" d={PLAY.d} />
  </svg>
);

// The lesson's own still: candidates tried in order, shown once decoded. Keyed by its candidates, so another lesson starts again from
// the first. Asked for at the default priority (the page has already started it: QisPanel.jsx preloadThumb); onFailed once every
// candidate errored, and only then does the card show its branded board.
const Still = ({ urls, onShown, onFailed }) => {
  const [index, setIndex] = useState(0);
  const [isShown, setIsShown] = useState(false);
  const isOut = index >= urls.length;
  useEffect(() => {
    if (isOut) onFailed();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOut]);
  if (isOut) return null;
  return (
    <img
      className="l5-thumb-still"
      alt=""
      decoding="async"
      hidden={!isShown}
      src={urls[index]}
      onLoad={() => {
        setIsShown(true);
        onShown();
      }}
      onError={() => setIndex((i) => i + 1)}
    />
  );
};

// Another way, as a small chip: its icon and its name. A real button that starts that way.
const Way = ({ row, engine }) => (
  <li className="l5-way-item">
    <button
      type="button"
      className="l5-way"
      title={row.title}
      aria-label={row.aria}
      onClick={(event) => {
        event.stopPropagation(); // the card around it opens the lesson at its start
        row.open();
      }}
    >
      <Icon spec={engine.iconSpec(row.icon, 13)} />
      <span>{row.name}</span>
    </button>
  </li>
);

// The other ways in one row under Start, after "Or go straight to". With more than fit, the row scrolls sideways and says so, as the
// notes tabs do (notebook/NotesWindow.jsx Tabs): a fade and an arrow at each edge that has more beyond it. The arrows are for the
// pointer only (the chips are real buttons, and a focused chip scrolls itself into view).
const Ways = ({ ways, engine, labelId }) => {
  const row = useRef(null);
  const [more, setMore] = useState({ l: false, r: false });
  const measure = useCallback(() => {
    const el = row.current;
    if (!el) return;
    const l = el.scrollLeft > 2;
    const r = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
    setMore((m) => (m.l === l && m.r === r ? m : { l, r }));
  }, []);
  const count = ways.rows.length;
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
    document.fonts?.ready?.then(measure);
    return () => {
      el.removeEventListener('scroll', measure);
      window.removeEventListener('resize', measure);
      if (ro) ro.disconnect();
    };
  }, [measure, count]);
  const go = (event, dir) => {
    event.stopPropagation(); // the card around it opens the lesson
    const el = row.current;
    const isReduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (el) el.scrollBy({ left: dir * Math.max(120, el.clientWidth * 0.7), behavior: isReduced ? 'auto' : 'smooth' });
  };
  return (
    <div className="l5-ways" data-count={count}>
      <small className="l5-ways-h" id={labelId}>
        {ways.jump}
      </small>
      <div className="l5-ways-wrap" data-l={more.l ? '1' : undefined} data-r={more.r ? '1' : undefined}>
        <ul ref={row} className="l5-ways-row" aria-labelledby={labelId}>
          {ways.rows.map((r) => (
            <Way key={r.id} row={r} engine={engine} />
          ))}
        </ul>
        {more.l && (
          <button type="button" className="l5-ways-arrow l" tabIndex={-1} aria-hidden="true" onClick={(e) => go(e, -1)}>
            <i className="ph ph-caret-left" aria-hidden="true" />
          </button>
        )}
        {more.r && (
          <button type="button" className="l5-ways-arrow r" tabIndex={-1} aria-hidden="true" onClick={(e) => go(e, 1)}>
            <i className="ph ph-caret-right" aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
};

const LaunchCard = ({ store, player, engine }) => {
  const card = useStore(store);
  const hid = `l5-h-${String(player.q.id).replace(/\W/g, '')}`;
  const [stillFor, setStillFor] = useState(null); // the candidates whose still has shown (the card's has-still)
  const [failedFor, setFailedFor] = useState(null); // the candidates that all failed (the branded board then)
  const infoRef = useRef(null);
  const infoWrapRef = useRef(null);
  const focusInfo = useCallback(() => infoRef.current?.focus(), []);
  const [isInfoOpen, setIsInfoOpen] = usePopover(infoWrapRef, focusInfo);
  // text that can hold maths is typeset once it is on the page; keyed by its text, so new words are a new node to typeset
  const typeset = useCallback((node) => node && engine.mathIn(node), [engine]);
  const stills = card.stills || [];
  const stillsKey = stills.join();
  const hasStill = stills.length > 0 && stillFor === stillsKey;
  // a thumbnail is on its way: a neutral block until it decodes, never the branded board first
  const awaitsStill = Boolean(card.stillExpected) && stills.length > 0 && !hasStill && failedFor !== stillsKey;
  const ways = card.ways;
  const rows = ways?.rows || [];

  return (
    <section
      className={`l5-launch${card.started ? ' started' : ''}${hasStill ? ' has-still' : ''}${awaitsStill ? ' awaits-still' : ''}${rows.length ? ' has-ways' : ''}`}
      aria-labelledby={hid}
      data-mode={card.mode}
      onClick={() => player.open()}
    >
      <div className="l5-vid">
        <div className="l5-thumb">
          {/* a branded board when there is no still; a neutral block while one loads */}
          <span className="l5-thumb-plain" aria-hidden="true">
            <span key={card.thumbTitle} ref={typeset} className="l5-thumb-title">
              {card.thumbTitle}
            </span>
          </span>
          <span className="l5-thumb-wait" aria-hidden="true" />
          <Still
            key={stillsKey}
            urls={stills}
            onShown={() => setStillFor(stillsKey)}
            onFailed={() => setFailedFor(stillsKey)}
          />
          <span className="l5-thumb-shade" aria-hidden="true" />
          {/* same action as Start for the pointer; named for a screen reader's browse mode */}
          <button type="button" className="l5-thumb-play" tabIndex={-1} aria-label={card.playLabel}>
            <PlayMark />
          </button>
          <span className="l5-thumb-progress" hidden={!card.progress?.shown}>
            <i style={card.progress ? { width: `${card.progress.width}%` } : undefined} />
          </span>
        </div>
      </div>
      <div className="l5-launch-body">
        <div className="l5-about-wrap">
          <h3 key={card.about} ref={typeset} className="l5-about-h" id={hid}>
            {card.about}
          </h3>
          {/* an unseen question says nothing about what the student did */}
          <p className="l5-hook">
            {card.hook?.head && (
              <>
                <b>{card.hook.head}</b>{' '}
              </>
            )}
            {card.hook?.body}
          </p>
        </div>
        <div className="l5-launch-actions">
          <button type="button" className="l5-open">
            <span>{card.startLabel}</span>
            <Icon spec={engine.iconSpec('arrow', 16)} />
          </button>
          {/* every other way, one tap each: one row that scrolls sideways when they do not fit */}
          {rows.length > 0 && <Ways ways={ways} engine={engine} labelId={`${hid}-ways`} />}
        </div>
      </div>
      {/* what this product is lives behind the (i) */}
      <span
        ref={infoWrapRef}
        className={`l5-info-wrap${isInfoOpen ? ' open' : ''}`}
        onClick={(event) => {
          event.stopPropagation(); // the card around it starts the lesson
          if (event.target.closest('.l5-info')) setIsInfoOpen(!isInfoOpen);
        }}
      >
        <button
          ref={infoRef}
          type="button"
          className="l5-info"
          aria-expanded={isInfoOpen}
          aria-controls={`${hid}-about`}
          aria-label={card.infoLabel}
          title={card.infoLabel}
        >
          <Icon spec={engine.iconSpec('info', 18)} />
        </button>
        <span className="l5-info-pop" id={`${hid}-about`} role="region">
          <b>{card.aboutTitle}</b>
          <span className="l5-about">{card.aboutText}</span>
        </span>
      </span>
    </section>
  );
};

export default LaunchCard;
