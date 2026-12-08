import Icon from './Icon';
import { useStore } from './store';

// The first-time intro's two layers (the dim with its spotlight, then the ring, the hand, the demo menu and the card). The engine drives
// all the motion (positions, off/in/swap/low/hand-on/press/hold/pop/bye, the dots' fill), none of it a prop here.
// store: { n, hand, skip, scene: { i, icon, tone, title, of } | null, menu: { seq, items: [{ icon, small, text }] } | null }
const IntroLayer = ({ store }) => {
  const { n, hand, skip, scene, menu } = useStore(store);
  const i = scene ? scene.i : -1;
  return (
    <>
      <div className="l5-intro">
        <div className="l5-intro-spot off" />
      </div>
      <div className="l5-intro-top">
        <div className="l5-intro-ring off" />
        <div className="l5-intro-hand" aria-hidden="true">
          <Icon spec={hand} />
          <b />
        </div>
        <div className="l5-menu l5-intro-menu" hidden={!menu}>
          {menu &&
            menu.items.map((it, j) => (
              // keyed per opening: MathJax typesets their words after render
              <button key={`${menu.seq}-${j}`} type="button" tabIndex={-1}>
                <b>
                  <Icon spec={it.icon} />
                </b>
                <span>
                  {it.small && <small>{it.small}</small>}
                  {it.text}
                </span>
              </button>
            ))}
        </div>
        <div className="l5-intro-card" aria-live="polite" data-tone={scene?.tone}>
          <div className="l5-intro-ic">{scene && <Icon spec={scene.icon} />}</div>
          <div className="l5-intro-txt">
            <b>{scene?.title}</b>
            <small>{scene?.of}</small>
          </div>
          <button className="l5-intro-skip" type="button">
            {skip}
            <kbd>Esc</kbd>
          </button>
          <div className="l5-intro-bar" aria-hidden="true">
            {Array.from({ length: n }, (_, k) => (
              <i key={k} className={k < i ? 'done' : k === i ? 'now' : ''}>
                <s />
              </i>
            ))}
          </div>
        </div>
      </div>
    </>
  );
};

export default IntroLayer;
