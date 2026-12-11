import { useRef } from 'react';
import { useStore } from './store';

// The question beside the board. Its text and options are the question's own HTML. The engine owns the section's `fold` class and
// data-answered, wraps the pictures, typesets the maths and draws its pointer over it; none of that is a prop here.
// store: { seq, folded, answered, text, numeric, mineText, mineRight, correct, opts: [{ key, html, mine, right }] }
const QuestionCard = ({ store, player, engine }) => {
  const q = useStore(store);
  // Slice 1 sheet gesture (phone): tap the 64px peek strip, or drag it
  // up/down, to open/close the question sheet. This rides the engine's
  // own fold switch (player.qToggle), so reading highlights, the
  // student's opened-it-stays-open rule and refold all keep working.
  const dragY = useRef(null);
  const sheetProps = {
    onClick: (e) => {
      if (q.folded && !e.target.closest('button')) player.qToggle();
    },
    onPointerDown: (e) => { dragY.current = e.clientY; },
    onPointerUp: (e) => {
      if (dragY.current == null) return;
      const dy = e.clientY - dragY.current;
      dragY.current = null;
      if (q.folded && dy < -24) player.qToggle();
      else if (!q.folded && dy > 48 && e.target.closest('.l5-q-top')) player.qToggle();
    },
  };
  const p = (key) => engine.t('player', key);
  const correct = engine.t('card', 'correct');
  return (
    <section className="l5-q" {...sheetProps}>
      {q.seq > 0 && (
        <>
          <div key={`${q.seq}-top`} className="l5-q-top">
            <span className="l5-q-label">{p('question')}</span>
            <button className="l5-q-tog" type="button" onClick={() => player.qToggle()}>
              {p(q.folded ? 'showFull' : 'fold')}
            </button>
          </div>
          <div key={`${q.seq}-main`} className="l5-q-main">
            <div className="l5-q-text" dangerouslySetInnerHTML={{ __html: q.text }} />
          </div>
          <ol key={`${q.seq}-opts`} className="l5-q-opts">
            {q.numeric ? (
              <>
                {q.mineText && (
                  <li className={q.answered && !q.mineRight ? 'mine wrong' : 'mine'}>
                    <span className="l5-key">=</span>
                    <span>{q.mineText}</span>
                    <em>{p('marked')}</em>
                  </li>
                )}
                {q.answered && (
                  <li className="right">
                    <span className="l5-key">=</span>
                    <span>{q.correct}</span>
                    <em className="ok">{correct}</em>
                  </li>
                )}
              </>
            ) : (
              q.opts.map((o) => {
                const on = q.answered;
                const cls = [o.mine && 'mine', on && o.right && 'right', on && !o.right && o.mine && 'wrong']
                  .filter(Boolean)
                  .join(' ');
                return (
                  <li key={o.key} className={cls}>
                    <span className="l5-key">{o.key}</span>
                    <span dangerouslySetInnerHTML={{ __html: o.html }} />
                    {o.mine && <em>{p('marked')}</em>}
                    {on && o.right && <em className="ok">{correct}</em>}
                  </li>
                );
              })
            )}
          </ol>
        </>
      )}
    </section>
  );
};

export default QuestionCard;
