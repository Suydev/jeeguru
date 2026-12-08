import { memo } from 'react';
import Captions from './Captions';
import { FullButton, NotesBarButton, TurnHint } from './Bits';
import CheckIn from './CheckIn';
import Coach from './Coach';
import Detour, { HelpChip } from './Detour';
import { HeadState, HeadTitle, Progress } from './Header';
import HelpList from './HelpList';
import Icon from './Icon';
import LineMenu from './LineMenu';
import NotesShelf from './NotesShelf';
import PlayButton from './PlayButton';
import { startDisabled } from './refs';
import QuestionCard from './QuestionCard';
import RouteTabs from './RouteTabs';
import SettingsMenu from './SettingsMenu';
import { Status, Toast } from './Status';
import Spots from './Spots';
import Tray from './Tray';
import { StepsBar, StepsTime } from './StepsBar';

// The lesson window inside .l5-modal. Was engine/lesson5.js P.build's second template. Same markup and classes as before (css/lesson5.css,
// the engine and the tools read them).
//
// Rendered ONCE (memo, constant props, no state): the engine still fills and drives what is inside. Each piece with React state is a
// component of its own here (an island with its store), so a re-render of this component, which would undo the engine's work, never happens.
//
// engine: { t(group, key), iconSpec(name, size), langs: [{ code, label, short, on }], assets: { logo, logoDark } }
// player: the engine's Player (its actions); stores: the islands' state (ui/index.jsx lessonWindow)

const LessonWindow = memo(({ engine, player, stores }) => {
  const t = engine.t;
  const p = (key) => t('player', key);
  const icon = (name, size) => <Icon spec={engine.iconSpec(name, size)} />;
  return (
    <div className="l5" role="dialog" aria-modal="true" aria-label={p('product')}>
      {/* The header is three fixed slots (owner, 2026-11-12): what this is on the left (with the state line, when there is
          one, in the room left there), the solution switch in the true centre, the steps and Close on the right. A slot never pushes
          another: the switch stays put whatever the state line says. On a phone the slots dissolve (display: contents) into the old row. */}
      <header className="l5-head">
        <div className="l5-hd-brand">
          <div className="l5-av">
            <img className="l5-logo l5-logo-light" src={engine.assets.logo} alt="Quizrr" />
            <img className="l5-logo l5-logo-dark" src={engine.assets.logoDark} alt="" />
          </div>
          <div className="l5-who">
            <div className="l5-name">
              <HeadTitle store={stores.head} />
            </div>
            <HeadState store={stores.head} />
          </div>
        </div>
        <RouteTabs store={stores.routes} />
        <div className="l5-hd-end">
          <Progress store={stores.head} />
          <button
            className="l5-x"
            title={p('closeTitle')}
            aria-label={p('close')}
            onClick={() => player.requestClose()}
          >
            {icon('x', 16)}
          </button>
        </div>
      </header>
      <div className="l5-stage">
        <svg className="l5-board" xmlns="http://www.w3.org/2000/svg" />
        <button className="l5-follow" hidden onClick={() => player.followTeacher()}>
          {icon('follow', 14)}
          {p('follow')}
        </button>
        <LineMenu store={stores.menu} player={player} />
        <Toast store={stores.toast} />
        {/* "Skip reading" (ADR 0077): over the board's corner while he reads the question, gone when the reading ends (P.paintSkip) */}
        <button className="l5-skip" type="button" hidden onClick={() => player.skipReading()}>
          <span>{p('skipReading')}</span>
          {icon('skip', 16)}
          <i className="l5-skip-bar" aria-hidden="true">
            <b />
          </i>
        </button>
        <Status store={stores.status} />
        <Spots store={stores.spots} engine={engine} />
        <Coach store={stores.coach} player={player} engine={engine} />
        <Tray store={stores.tray} />
        <CheckIn store={stores.ci} engine={engine} />
        <HelpChip store={stores.chip} player={player} engine={engine} />
        <div className="l5-look" aria-hidden="true">
          {icon('eye', 17)}
          <span>{p('look')}</span>
          {icon('arrow', 16)}
        </div>
        <Detour store={stores.detour} player={player} engine={engine} />
      </div>
      <aside className="l5-side">
        <QuestionCard store={stores.q} player={player} engine={engine} />
        {/* the notes, under the question and above "Stuck on a step?", once the lesson is finished (owner, 2026-11-12): a small pile of
            three sheets, the top one the notes' first page when drawn (a generic written page until then), beside what it is and one call to
            open it; the whole card is one button (ADR 0056; P.handOver, P.paintShelf) */}
        <NotesShelf store={stores.shelf} player={player} engine={engine} />
        <section className="l5-paths">
          <div className="l5-paths-h">
            <i>{icon('help', 18)}</i>
            <span>
              {p('stuck')}
              <small className="l5-paths-sub">{p('stuckSub')}</small>
              <small className="l5-paths-end">{p('stuckSubEnd')}</small>
            </span>
          </div>
          <HelpList store={stores.paths} engine={engine} />
        </section>
      </aside>
      {/* The bar (owner, 2026-11-12): what the student sets, left to right (language, start over, "Didn't get it?"), then speed, and
          Play/Pause on the right, where the thumb is. The caption strip is still computed (P.caption) and shown with ?captions=1. */}
      <footer className="l5-foot" role="group" aria-label={p('barLabel')}>
        {/* the steps bar (S23): over the gap above the strip, never in the row, so neither the board nor the row changes size */}
        <StepsBar store={stores.steps} player={player} engine={engine} />
        <div className="l5-langs" role="group" aria-label={p('language')}>
          {engine.langs.map((l) => (
            <button
              key={l.code}
              type="button"
              data-lang={l.code}
              aria-pressed={l.on}
              className={l.on ? 'on' : undefined}
              data-short={l.short}
              onClick={() => player.switchLang(l.code)}
            >
              {l.label}
            </button>
          ))}
        </div>
        <button
          className="l5-restart"
          type="button"
          title={p('restart')}
          aria-label={p('restart')}
          onClick={() => player.replay()}
        >
          {icon('restart', 15)}
          <span>{p('restart')}</span>
        </button>
        <button
          ref={startDisabled}
          className="l5-raise"
          type="button"
          title={p('raiseTitle')}
          onClick={() => player.raiseHand()}
        >
          <b>{icon('hand', 15)}</b>
          <span>{p('raise')}</span>
        </button>
        <div className="l5-cap">
          <Captions store={stores.say} />
        </div>
        <StepsTime store={stores.steps} />
        <div className="l5-ctls">
          {/* the notes page on a phone: in the bar's empty room beside the speed, never over the board (P.fitNotes) */}
          <NotesBarButton store={stores.notesBar} player={player} engine={engine} />
          {/* "Feedback on this step" (ADR 0077): a quiet icon in the bar's own room, never shown by itself (P.flagOn) */}
          <button
            className="l5-flag"
            type="button"
            hidden
            title={t('feedback', 'momentTip')}
            aria-label={t('feedback', 'momentEntry')}
            onClick={() => player.flagAt(null, false)}
          >
            {icon('momentFlag', 17)}
            <span className="l5-flag-l">{t('feedback', 'momentShort')}</span>
            <i className="l5-flag-dot" aria-hidden="true" />
            <span className="l5-flag-tip" aria-hidden="true">
              {t('feedback', 'momentNudge')}
            </span>
          </button>
          <SettingsMenu store={stores.settings} player={player} engine={engine} />
          {/* a phone's full screen: the last of the controls, beside Play, as a video player has it (ADR 0077) */}
          <FullButton store={stores.full} player={player} />
        </div>
        <PlayButton store={stores.play} player={player} engine={engine} />
      </footer>
      <TurnHint store={stores.turn} player={player} engine={engine} />
    </div>
  );
});

export default LessonWindow;
