import { useLayoutEffect, useRef, useState } from 'react';
import { useStore } from './store';

// One segment per step, a dot where the student is, and a label on hover, drag or focus. The engine keeps the model and keys (P.seekKey).
// store: { segs, k, f, w, time, of, valuetext, peek, tipTitle, tipAt, tipX, locked }
// The dot and label are placed after layout: the rail has gaps and minimum widths.
const pct = (f) => `${(f * 100).toFixed(2)}%`;

export const StepsBar = ({ store, player, engine }) => {
  const { segs, k, f, w, valuetext, peek, tipTitle, tipAt, tipX, locked } = useStore(store);
  const barRef = useRef(null);
  const trackRef = useRef(null);
  const headRef = useRef(null);
  const tipRef = useRef(null);
  const drag = useRef(null);
  const [dragging, setDragging] = useState(false);
  // The lens (the liquid-glass kit's slider gesture, on this rail):
  // while the student drags, a wide glass lens rides the pointer over
  // the segments and stretches with the drag's speed; on release the
  // engine's drop lands on the segment under it — a concept start,
  // never mid-concept (the segments ARE the concepts). The kit's
  // canvas refraction cannot run inside this runtime, so the lens is
  // the same material recipe in CSS (see engine/styles.js).
  const [lens, setLens] = useState(null);
  const lensMove = (event) => {
    const x = xOf(event.clientX);
    const d = drag.current;
    let stretch = 1;
    if (d && d.lensX != null) {
      const now = performance.now();
      const dt = Math.max(1, now - (d.lensT || now));
      const v = Math.abs(x - d.lensX) / dt; // px per ms
      stretch = 1 + Math.min(0.38, v * 0.55);
      d.lensX = x;
      d.lensT = now;
    } else if (d) {
      d.lensX = x;
      d.lensT = performance.now();
    }
    setLens({ x, stretch });
  };

  useLayoutEffect(() => {
    const tr = trackRef.current,
      cur = tr?.children[k],
      head = headRef.current;
    if (!cur || !head) return;
    const x = Math.max(
      tr.offsetLeft + 6,
      Math.min(tr.offsetLeft + tr.offsetWidth - 6, cur.offsetLeft + f * cur.offsetWidth + tr.offsetLeft),
    );
    head.style.transform = `translateX(${x.toFixed(1)}px)`;
  }, [segs, k, f, w]);

  useLayoutEffect(() => {
    const tip = tipRef.current,
      tr = trackRef.current,
      seg = tr?.children[peek];
    if (!tip || tipTitle == null) return;
    let x = tipX;
    if (x == null && seg) x = tr.offsetLeft + seg.offsetLeft + seg.offsetWidth / 2;
    if (x == null) return;
    const W = barRef.current.clientWidth,
      tw = tip.offsetWidth;
    tip.style.transform = `translateX(${Math.max(0, Math.min(W - tw, x - tw / 2)).toFixed(1)}px)`;
  }, [segs, peek, tipTitle, tipAt, tipX, w]);

  const segOf = (cx) => {
    // the segment under (or nearest to) the pointer's x
    let best = 0,
      bd = Infinity;
    [...trackRef.current.children].forEach((el, j) => {
      const r = el.getBoundingClientRect(),
        d = cx < r.left ? r.left - cx : cx > r.right ? cx - r.right : 0;
      if (d < bd) {
        bd = d;
        best = j;
      }
    });
    return best;
  };
  const xOf = (cx) => cx - barRef.current.getBoundingClientRect().left;
  const end = (event, go) => {
    const d = drag.current;
    if (!d || event.pointerId !== d.id) return;
    drag.current = null;
    setDragging(false);
    setLens(null);
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch (x) {
      /* already released */
    }
    player.stepsDrop(go ? d.k : null);
  };

  const n = segs ? segs.length : 0;
  return (
    <div
      ref={barRef}
      className={dragging ? 'l5-steps drag' : 'l5-steps'}
      role="slider"
      tabIndex={locked ? -1 : 0}
      aria-label={engine.t('player', 'stepsLabel')}
      aria-disabled={locked == null ? undefined : String(locked)}
      aria-valuemin={segs ? '1' : undefined}
      aria-valuemax={segs ? String(n) : undefined}
      aria-valuenow={k == null ? undefined : String(k + 1)}
      aria-valuetext={valuetext || undefined}
      hidden={!n}
      onPointerMove={(event) => {
        if (!player.board) return;
        if (event.pointerType === 'touch' && !drag.current) return;
        const j = segOf(event.clientX);
        player.stepsHover(j, xOf(event.clientX));
        if (drag.current) {
          drag.current.k = j;
          lensMove(event);
        }
      }}
      onPointerLeave={() => {
        if (!drag.current) player.stepsLeave();
      }}
      onPointerDown={(event) => {
        if (!player.board || event.button > 0) return;
        event.preventDefault();
        if (!player.canSeek()) return;
        drag.current = { k: segOf(event.clientX), id: event.pointerId };
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch (x) {
          /* not capturable */
        }
        setDragging(true);
        drag.current.lensX = null;
        setLens({ x: xOf(event.clientX), stretch: 1 });
        player.stepsHover(drag.current.k, xOf(event.clientX));
      }}
      onPointerUp={(event) => end(event, true)}
      onPointerCancel={(event) => end(event, false)}
      onFocus={() => player.stepsFocus(true)}
      onBlur={() => player.stepsFocus(false)}
    >
      <div ref={trackRef} className="l5-steps-track">
        {(segs || []).map((s, j) => {
          const cls = ['l5-seg', s.ask && 'l5-seg-ask', j === k && 'on', j < k && 'done', j === peek && 'peek']
            .filter(Boolean)
            .join(' ');
          return (
            <i key={j} className={cls} style={{ flexGrow: String(s.grow) }}>
              <b style={{ width: pct(j < k ? 1 : j > k ? 0 : f) }} />
            </i>
          );
        })}
      </div>
      <span ref={headRef} className="l5-steps-head" aria-hidden="true" />
      {lens && (
        <span
          className="l5-steps-lens"
          aria-hidden="true"
          style={{ transform: `translate(${lens.x.toFixed(1)}px, -50%) translateX(-50%) scaleX(${lens.stretch.toFixed(3)})` }}
        />
      )}
      <div ref={tipRef} className="l5-steps-tip" aria-hidden="true" hidden={tipTitle == null}>
        <b>{tipTitle}</b>
        <span>{tipAt}</span>
      </div>
    </div>
  );
};

// "m:ss / m:ss" in the bar's row; the slider's value says it for a screen reader
export const StepsTime = ({ store }) => {
  const { time, of } = useStore(store);
  return (
    <span className="l5-time" aria-hidden="true">
      {time != null && (
        <>
          <b>{time}</b>
          <span>{of}</span>
        </>
      )}
    </span>
  );
};
