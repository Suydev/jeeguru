import Icon from './Icon';
import { startHidden } from './refs';
import { useStore } from './store';

// The notes shelf under the question. The engine keeps the motion (entrance, the pile's `wait`, `laid` and `fan`, the page hand-over),
// so those are not props and a render never undoes them.
const NotesShelf = ({ store, player, engine }) => {
  const { count, label, src } = useStore(store);
  const p = (key) => engine.t('player', key);
  return (
    // a sheet opens the notes at its page; anywhere else on the shelf opens the first page
    <section
      ref={startHidden}
      className="l5-saved"
      aria-label={p('notesShelfAria')}
      onClick={() => player.openShelfNotes()}
    >
      <button type="button" className="l5-nb-open" aria-label={label ?? p('notesShelf')}>
        <span className="l5-nb-stack" aria-hidden="true">
          <i className="l5-nb-pg" />
          <i className="l5-nb-pg" />
          <span className={`l5-nb-pg l5-nb-top${src ? ' real' : ''}`}>
            <img alt="" width="66" height="93" hidden={!src} src={src} />
          </span>
        </span>
        <span className="l5-nb-h">
          <b>{p('notesShelf')}</b>
          <small>{p('notesShelfSub')}</small>
          <span className="l5-nb-cta">
            {p('notesOpen')}
            <Icon spec={engine.iconSpec('arrow', 14)} />
            <em className="l5-nb-n">{count}</em>
          </span>
        </span>
      </button>
    </section>
  );
};

export default NotesShelf;
