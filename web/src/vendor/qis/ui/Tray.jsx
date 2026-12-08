import { Star } from './Feedback';
import Icon from './Icon';
import { useStore } from './store';

// The answer tray and what it holds. Each view has its own `seq` so it gets fresh elements:
// the engine measures, typesets (MathJax) and marks them after render, and nothing here re-renders them.
// a pick shown on its button (is-ok / is-bad; the intro also puts its tick in the key), and the one a pointer is on (hot)
const marked = (v, i, base) => {
  const m = v.marks?.[i];
  return [base, v.hot === i && 'hot', m && (m.ok ? 'is-ok' : 'is-bad')].filter(Boolean).join(' ');
};

const Choice = ({ keys, i, text, className, marks, ...rest }) => (
  <button className={className} {...rest}>
    <span className="l5-key">{marks?.[i]?.icon ? <Icon spec={marks[i].icon} /> : keys[i]}</span>
    <span className="l5-ct">{text}</span>
  </button>
);

const Ask = ({ v }) => (
  <>
    {/* shown only while answering on the board (css: data-tap="on") */}
    {v.tapHint && (
      <div key={`${v.seq}-tap`} className="l5-tap-hint">
        <Icon spec={v.tapHint.icon} />
        <span>{v.tapHint.text}</span>
      </div>
    )}
    {v.choices.map((c, i) => (
      <Choice
        key={`${v.seq}-${i}`}
        keys={v.keys}
        i={i}
        text={c}
        className={marked(v, i, v.tried[i] ? 'l5-c tried' : 'l5-c')}
        disabled={v.tried[i] ? true : undefined}
        style={{ animationDelay: `${i * 60}ms` }}
        onClick={() => v.onPick(i)}
        {...(v.onHot && {
          onPointerEnter: () => v.onHot(i, true),
          onPointerLeave: () => v.onHot(i, false),
          onFocus: () => v.onHot(i, true),
          onBlur: () => v.onHot(i, false),
        })}
      />
    ))}
    {v.hint != null && (
      <div key={`${v.seq}-foot`} className="l5-tray-foot">
        <button className={v.again ? 'hint again' : 'hint'} onClick={() => v.onHint()}>
          <Icon spec={v.icon} />
          <span>{v.hint}</span>
        </button>
      </div>
    )}
  </>
);

const Left = ({ v }) =>
  v.choices.map((c, i) => (
    <Choice
      key={`${v.seq}-${i}`}
      keys={v.keys}
      i={i}
      text={c}
      className={`l5-c ${i === v.answer ? 'left' : v.tried[i] ? 'tried' : ''}`}
      disabled
    />
  ));

const Intro = ({ v }) =>
  v.choices.map((c, i) => (
    <Choice
      key={`${v.seq}-${i}`}
      keys={v.keys}
      i={i}
      text={c}
      type="button"
      tabIndex={-1}
      marks={v.marks}
      className={marked(v, i, 'l5-intro-choice l5-c')}
      style={{ animationDelay: `${i * 70}ms` }}
    />
  ));

// "Next" on the end card; the whole row is one button
const Next = ({ n }) => (
  <button className="l5-next" type="button" data-qid={n.id} aria-label={n.aria} title={n.aria} onClick={() => n.go()}>
    <span className="l5-next-k">{n.label}</span>
    <span className="l5-next-t">
      <span className="l5-next-q">{n.title}</span> <span className="l5-next-why">{n.why}</span>
    </span>
    <span className="l5-next-go">
      {n.open}
      <Icon spec={n.icon} />
    </span>
  </button>
);

const End = ({ v }) => (
  <div key={v.seq} className={`l5-end${v.next ? ' has-next' : ''}${v.fb ? ' has-fb' : ''}`}>
    <b>{v.title}</b>
    {v.sub ? <small>{v.sub}</small> : null}
    <div className="l5-end-row">
      {v.actions.map((a, j) => (
        <button key={j} className={a.cls || undefined} onClick={() => a.fn()}>
          {a.icon && <Icon spec={a.icon} />}
          {a.label}
        </button>
      ))}
      {v.fb && (
        <button
          className={v.fb.rated ? 'l5-fb-entry rated' : 'l5-fb-entry'}
          type="button"
          aria-haspopup="dialog"
          aria-label={v.fb.aria}
          onClick={(event) => {
            event.stopPropagation();
            v.fb.open(event.currentTarget);
          }}
        >
          <Star size={14} />
          <span className="l5-fb-entry-l">{v.fb.label}</span>
          <span className="l5-fb-entry-s">{v.fb.short}</span>
        </button>
      )}
    </div>
    {v.next && <Next n={v.next} />}
  </div>
);

const VIEWS = { ask: Ask, left: Left, intro: Intro, end: End };

const Tray = ({ store }) => {
  const { view } = useStore(store);
  const View = view && VIEWS[view.kind];
  return <div className="l5-choices">{View && <View v={view} />}</div>;
};

export default Tray;
