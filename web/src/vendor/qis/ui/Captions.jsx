import { useLayoutEffect, useRef } from 'react';
import { useStore } from './store';

// The caption strip's words. Groups light up as the voice reaches them (i: the word he is on); `plain` shows instead of them while it is set
// (a replayed step's words, a line with no voice). store: { seq, groups: [{ t, a, b }], i, sent, plain }
const Captions = ({ store }) => {
  const { seq, groups, i, sent, plain } = useStore(store);
  const ref = useRef(null);

  // a long line: its window follows him, so the bar never changes height
  useLayoutEffect(() => {
    const box = ref.current,
      at = box?.querySelector(':scope > span.now');
    if (at) box.scrollTop = at.offsetTop - box.offsetTop;
  }, [seq, i, plain]);

  return (
    <div ref={ref} className={sent ? 'l5-say sent' : 'l5-say'}>
      {plain != null
        ? plain
        : (groups || []).map((g, k) => (
            <span
              key={`${seq}-${k}`}
              className={g.b < i ? 'said' : i >= g.a && i <= g.b ? 'now' : i === -2 ? undefined : ''}
            >
              {g.t}
            </span>
          ))}
    </div>
  );
};

export default Captions;
