import Icon from './Icon';
import { useStore } from './store';

// What the QIS tab shows instead of the launch card; the words come from guides/language.json.

// No lesson the player can play
export const NoLesson = ({ store, engine }) => {
  const { title, sub } = useStore(store);
  return (
    <div className="l5-none" role="status">
      <Icon spec={engine.iconSpec('clock', 20)} />
      <div>
        <b>{title}</b>
        <small>{sub}</small>
      </div>
    </div>
  );
};

// Same arrow path as the engine's Retry buttons (engine.retryPath)
export const RetryIcon = ({ path }) => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d={path} />
  </svg>
);

// The player failed to load; Retry asks again
export const LoadFailed = ({ store, engine, onRetry }) => {
  const { text, retry } = useStore(store);
  return (
    <div className="gs-loadfail">
      <p>{text}</p>
      <button type="button" className="gs-retry" aria-label={retry} onClick={onRetry}>
        <RetryIcon path={engine.retryPath} />
        <span>{retry}</span>
      </button>
    </div>
  );
};
