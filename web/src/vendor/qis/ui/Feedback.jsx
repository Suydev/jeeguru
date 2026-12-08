import { useStore } from './store';

const STAR_PATH = 'M12 3.4l2.65 5.37 5.93.86-4.29 4.18 1.01 5.9L12 16.92l-5.3 2.79 1.01-5.9-4.29-4.18 5.93-.86z';

export const Star = ({ size = 22 }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" focusable="false">
    <path d={STAR_PATH} />
  </svg>
);

const Cross = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
    <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" fill="none" />
  </svg>
);

const Tick = ({ size }) => (
  <div className="l5-fb-tick" aria-hidden="true">
    <svg viewBox="0 0 24 24" width={size} height={size} focusable="false">
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  </div>
);

// The rating sheet at a lesson's end or close. The engine keeps the rating, saving and keys (engine/feedback.js); the backdrop and its
// motion are the engine's too. store: { rating, hover, done }
export const RatingDialog = ({ store, id, noteMax, note, words: w, onRate, onHover, onStarKey, onClose, onSend }) => {
  const { rating, hover, done } = useStore(store);
  const shown = hover ?? rating;
  return (
    <div className="l5-fb-dlg" role="dialog" aria-modal="true" aria-labelledby={`${id}-h`} aria-describedby={`${id}-d`}>
      <button type="button" className="l5-fb-close" aria-label={w.close} onClick={onClose}>
        <Cross />
      </button>
      <div className="l5-fb-form" hidden={done}>
        <h2 className="l5-fb-h" id={`${id}-h`}>
          {w.title}
        </h2>
        <p className="l5-fb-lead" id={`${id}-d`}>
          {w.lead}
        </p>
        <div className="l5-fb-rate">
          <div className="l5-fb-stars" role="radiogroup" aria-label={w.stars} onMouseLeave={() => onHover(null)}>
            {[1, 2, 3, 4, 5].map((i) => (
              <button
                key={i}
                type="button"
                role="radio"
                className={`l5-fb-star${i <= shown ? ' on' : ''}${hover != null && i <= shown ? ' hover' : ''}`}
                data-n={i}
                aria-checked={String(rating === i)}
                tabIndex={(rating ? rating === i : i === 1) ? 0 : -1}
                aria-label={w.starAria[i - 1]}
                onClick={() => onRate(i)}
                onMouseEnter={() => onHover(i)}
                onKeyDown={(event) => onStarKey(event.nativeEvent, i)}
              >
                <Star />
              </button>
            ))}
          </div>
          <span className="l5-fb-word" aria-live="polite">
            {shown ? w.starWords[shown - 1] || '' : ''}
          </span>
        </div>
        <div className="l5-fb-rest">
          <label className="l5-fb-note">
            <span>{w.noteLabel}</span>
            <textarea rows="4" maxLength={noteMax} placeholder={w.notePlaceholder} defaultValue={note} />
          </label>
          <div className="l5-fb-foot">
            <button type="button" className="l5-fb-cancel" onClick={onClose}>
              {w.cancel}
            </button>
            <button type="button" className="l5-fb-send" disabled={!rating} onClick={onSend}>
              {w.submit}
            </button>
          </div>
        </div>
      </div>
      <div
        className={done ? 'l5-fb-done show' : 'l5-fb-done'}
        role="status"
        tabIndex={-1}
        hidden={!done}
        onClick={onClose}
      >
        {done && (
          <>
            <Tick size="30" />
            <p className="l5-fb-th">{w.thanks}</p>
            <div className="l5-fb-dstars" aria-hidden="true">
              {[1, 2, 3, 4, 5].map((i) => (
                <span key={i} className={i <= rating ? 'l5-fb-ds on' : 'l5-fb-ds'} style={{ '--i': i }}>
                  <Star />
                </span>
              ))}
            </div>
            <p className="l5-fb-ts">{w.thanksSub}</p>
            <button type="button" className="l5-fb-ok" onClick={onClose}>
              {w.done}
            </button>
          </>
        )}
      </div>
    </div>
  );
};

// "Feedback on this step": what was wrong (chips), a note, Send. store: { picked: { [id]: true }, done }
export const FlagDialog = ({ store, id, noteMax, reasons, words: w, onPick, onClose, onSend }) => {
  const { picked, done } = useStore(store);
  return (
    <div
      className="l5-fb-dlg l5-mf-dlg"
      role="dialog"
      aria-modal="true"
      aria-labelledby={`${id}-h`}
      aria-describedby={`${id}-d`}
    >
      <button type="button" className="l5-fb-close" aria-label={w.close} onClick={onClose}>
        <Cross />
      </button>
      <div className="l5-fb-form" hidden={done}>
        <h2 className="l5-fb-h" id={`${id}-h`}>
          {w.title}
        </h2>
        <p className="l5-fb-lead" id={`${id}-d`}>
          {w.lead}
        </p>
        <div className="l5-mf-chips" role="group" aria-label={w.chips}>
          {reasons.map((r) => (
            <button
              key={r.id}
              type="button"
              className={picked[r.id] ? 'l5-mf-chip on' : 'l5-mf-chip'}
              aria-pressed={String(!!picked[r.id])}
              data-id={r.id}
              onClick={() => onPick(r.id)}
            >
              {r.label}
            </button>
          ))}
        </div>
        <label className="l5-fb-note">
          <span>{w.note}</span>
          <textarea rows="3" maxLength={noteMax} />
        </label>
        <div className="l5-fb-foot">
          <button type="button" className="l5-fb-cancel" onClick={onClose}>
            {w.cancel}
          </button>
          <button type="button" className="l5-fb-send" disabled={!Object.keys(picked).length} onClick={onSend}>
            {w.send}
          </button>
        </div>
      </div>
      <div
        className={done ? 'l5-fb-done l5-mf-done show' : 'l5-fb-done l5-mf-done'}
        role="status"
        tabIndex={-1}
        hidden={!done}
      >
        {done && (
          <>
            <Tick size="26" />
            <p className="l5-fb-th">{w.thanks}</p>
          </>
        )}
      </div>
    </div>
  );
};
