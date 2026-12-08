import { useRef, useState } from 'react';
import Icon from './Icon';

// Before a lesson starts: the language ("Use for all lessons") and, with more than one solution, which one. Rendered into the engine's
// .l5-choose box. The engine starts the lesson (onStart(i, all)) and keeps the language picked (onLang).
const Chooser = ({ id, many, pick: first, words, langs, opts, onLang, onStart }) => {
  const [pick, setPick] = useState(first);
  const allRef = useRef(null);
  return (
    <div className="l5-choose-card">
      <div className="l5-choose-lang">
        <span id={`${id}-l`}>{words.language}</span>
        <div className="l5-langs l5-choose-langs" role="radiogroup" aria-labelledby={`${id}-l`}>
          {langs.map((l) => (
            <button
              key={l.code}
              type="button"
              role="radio"
              data-lang={l.code}
              aria-checked={String(l.code === pick)}
              className={l.code === pick ? 'on' : undefined}
              onClick={(event) => {
                event.stopPropagation();
                setPick(l.code);
                onLang(l.code);
              }}
            >
              {l.label}
            </button>
          ))}
        </div>
        <label className="l5-choose-all">
          <input ref={allRef} type="checkbox" /> <span>{words.all}</span>
        </label>
      </div>
      {many && <h2 id={id}>{words.title}</h2>}
      <div
        className="l5-choose-list"
        role="group"
        aria-label={words.aria}
        onKeyDown={(event) => {
          const bs = [...event.currentTarget.children],
            k = bs.indexOf(document.activeElement);
          if (k < 0 || !/^Arrow(Up|Down|Left|Right)$/.test(event.key)) return;
          event.preventDefault();
          bs[(k + (/Up|Left/.test(event.key) ? bs.length - 1 : 1)) % bs.length].focus();
        }}
      >
        {opts.map((o, i) => (
          <button
            key={i}
            className={o.alt ? 'l5-choose-opt l5-alt' : 'l5-choose-opt'}
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onStart(i, !!allRef.current?.checked);
            }}
          >
            <i className="l5-choose-ic">
              <Icon spec={o.icon} />
            </i>
            <span>
              <b>{o.name}</b>
              {o.sub && <small>{o.sub}</small>}
            </span>
            <i className="l5-choose-go">
              <Icon spec={o.go} />
            </i>
          </button>
        ))}
      </div>
    </div>
  );
};

export default Chooser;
