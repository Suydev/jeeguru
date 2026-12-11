import { memo } from 'react';
import Captions from './Captions';
import { FullButton, TurnHint } from './Bits';
import CheckIn from './CheckIn';
import { DockNote, PhotoButton, QuestionButton, SpeakButton } from './Dock';
import Coach from './Coach';
import Detour, { HelpChip } from './Detour';
import { HeadState, HeadTitle, Stages } from './Header';
import HelpList from './HelpList';
import Icon from './Icon';
import LineMenu from './LineMenu';
import PlayButton from './PlayButton';
import { startDisabled } from './refs';
import QuestionCard from './QuestionCard';
import RouteTabs from './RouteTabs';
import SettingsMenu from './SettingsMenu';
import { Status, Toast } from './Status';
import Spots from './Spots';
import Tray from './Tray';
import { StepsBar } from './StepsBar';
import './slice1.css';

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
          {/* Slice 1: language, start over, feedback, settings and full
              screen live in the header so the bottom dock holds exactly
              Pause, photo, Speak, ? stuck, Question. Same buttons, same
              classes the engine drives — only their home moved. */}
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
          <div className="l5-ctls">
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
            <FullButton store={stores.full} player={player} />
          </div>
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
        <Stages head={stores.head} steps={stores.steps} tray={stores.tray} ci={stores.ci} />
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
        {/* No lesson-notes shelf under the question: the walk makes no notes artefact
            for the student (owner's order, 2026-12-09). */}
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
      {/* Slice 1 dock (2026-12-11): exactly Pause | photo | big Speak |
          ? stuck | Question (phone). Pause is the player's own play/pause,
          ? is its own raise-hand stuck menu, Question rides its fold
          switch; photo/Speak are honest until the live teacher slices.
          The steps seek rail stays above the dock; captions float above. */}
      <footer className="l5-foot l5-dock" role="group" aria-label={p('barLabel')}>
        <StepsBar store={stores.steps} player={player} engine={engine} />
        <DockNote />
        <div className="l5-cap">
          <Captions store={stores.say} />
        </div>
        <PlayButton store={stores.play} player={player} engine={engine} />
        <PhotoButton />
        <SpeakButton />
        <button
          ref={startDisabled}
          className="l5-raise"
          type="button"
          title={p('raiseTitle')}
          aria-label={p('raise')}
          onClick={() => player.raiseHand()}
        >
          <b>{icon('hand', 15)}</b>
          <span>{p('raise')}</span>
        </button>
        <QuestionButton player={player} />
      </footer>
      <TurnHint store={stores.turn} player={player} engine={engine} />
    </div>
  );
});

export default LessonWindow;
