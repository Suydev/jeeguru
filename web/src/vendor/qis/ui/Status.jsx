import { RetryIcon } from './MountCards';
import { useStore } from './store';

// The board's status card: loading (with a spinner), slow, stopped or failed (with Retry, and the lesson's words to read when there is
// no board). store: { view: { kind, words, retry, retryPath, read: { title, rows } | null, onRetry } | null }
export const Status = ({ store }) => {
  const { view: v } = useStore(store);
  return (
    <div className="l5-status" role="status" hidden={!v} data-kind={v?.kind}>
      {v && (
        <>
          {v.words && <p>{v.words}</p>}
          {v.kind === 'loading' ? (
            <div className="l5-status-spin" />
          ) : (
            <button className="gs-retry" type="button" aria-label={v.retry} onClick={() => v.onRetry()}>
              <RetryIcon path={v.retryPath} />
              <span>{v.retry}</span>
            </button>
          )}
          {v.kind !== 'loading' && v.read && (
            <div className="l5-status-read">
              <h4>{v.read.title}</h4>
              {v.read.rows.map((row, i) => (
                <p key={i}>{row}</p>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
};

// store: { msg, open }
export const Toast = ({ store }) => {
  const { msg, open } = useStore(store);
  return (
    <div className="l5-toast" hidden={!open}>
      {msg}
    </div>
  );
};
