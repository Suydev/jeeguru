# Walk player (QIS) — knowledge page

Last updated: 2026-12-11. Parent: `CLAUDE.md`.

The walk is the Interactive Solution: the solution hand-written on a
digital whiteboard as it goes — board never clears, voice (Neerja)
leads the pen, "your turn" gates pause for the student, stuck detours
return to the exact line. No notes/transcript artefact inside the walk.

- Generation: `jeeguru/walk.py` builds steps/gates/detours/diagrams;
  result caches (`walk_cache.py`, records in `walk_records.py`).
  Generation completes server-side even if the student leaves.
- Streaming: heartbeat lines keep the stream alive while the model
  writes; client auto-reconnects on drops; cancel + re-press joins the
  running build or serves cache — never restarts, never "unavailable"
  while the server works. Plain-words errors + Try again.
  Silent-vanish fix (2026-12-12, live: 3 min of Planning, then no
  board/gate/error): idle read timeouts let a slow-drip model stream
  pass the client 180 s abort and the platform kill. Every walk call
  now carries the total budget left as a TOTAL stream deadline
  (`llm_total_timeout`, enforced in the provider, passed through
  manager + BYO — dropped-key trap), chunk/strategy retries never
  start with <15 s left, the route turns ANY exception into an error
  event, the panel never renders nothing for a live request, and
  stage updates broadcast to remounted panels. End state is always
  board or plain error + Try again, inside the budget.
- Vanish + strip fix (2026-12-12, Suyash + cloud proof): the player
  first reports fullscreen {on:false} before its lesson modal opens;
  the mount treated that as close and threw the student back — walk
  flashed and never came. Only explicit {request:false} (or on:false
  after the modal was seen) closes now. Building/voice/error states
  are a full-board skeleton (board tokens, gate card, caption dock),
  never a thin strip above the composer. Generation: low reasoning
  effort (structured rewrite of a given answer), total budget 240 s
  inside Vercel 300, client cap 270 s, first-event 60 s — heavy
  reasoning at max effort timed out to Teacher unavailable twice.
- Player: `web/src/components/qis/` mounts the player;
  `web/src/components/solution/` holds walk UI, gates, detours;
  `web/src/lib/walkApi.ts`, `walkVoice.ts`, `walkRecord.ts` wire API,
  voice clips, progress. Voice clips fetched ahead and cached on
  device; clip failure degrades to captions, never kills the walk.
- Quality bars: gate options typeset maths like the board; proper
  headings (no telegraphic labels); formulas checked before serving;
  detours in short bullet lines + real diagrams, never walls of text;
  concepts never empty/mirrored; rolling/incline walks must carry a
  drawn figure; citations stripped from narration; voice↔writing sync
  (offset beyond ~0.3s/line is a defect).
- Studio QIS artefacts (lecture series) reuse this player and must
  self-check: screenshot the rendered board, inspect figures, fix,
  re-render, then deliver.

- Live teacher slices 2-6 modules live in
  `web/src/components/qis/live/` (engine, gates, speak, draw,
  figureCheck, photo, session; tests `web/tests/qis-live/`).
  They are pure logic behind today's walk — player/server stream
  wiring, real-phone mic, Ember vision test, photo picking/OCR and
  server counting are the owed next layers. See
  `docs/knowledge/qis-live-teacher/SPEC.md`.

- Voice layers (2026-12-11): spoken script ≠ caption. The model writes
  narration fresh (walk.py VOICE RULE V4) as a teacher explaining;
  board text/captions keep the written form (JEE, PYQ, H2SO4, reaction
  arrows). Pronunciation lives in `jeeguru/speech.py`
  `pronounce_for_voice` (JEE→"J E E", PYQ→"P Y Q", NCERT→"N C E R T",
  formulas spaced, arrow "gives") and is applied to narration/hints/
  explanations at serve time in `_strip_walk_citations`, and to every
  Listen unit in `linearise`. `spoken_units` returns both `text`
  (spoken) and `caption` (written, empty for voice-only frame/
  check-ins); `web/src/lib/tts.ts` carries `caption` and follow-along
  maps by caption length. Never run captions/board text through the
  pronunciation layer. Tests: `tests/test_speech.py`
  SpokenVsCaptionTests.

- Live teacher wiring (2026-12-11): slices 2-6 wired into
  `LiveTeacherPanel.tsx` (Quizrr-look board) from
  `QisPlayerMount.tsx` only with client flag `?qis-live=1` /
  localStorage `jeeguru:qis-live=on`; server
  `POST /api/qis-live/round` (`jeeguru/qis_live.py`, SSE) only
  with env `JEEGURU_QIS_LIVE=1`. Flag off = today's walk untouched.
  Owed: real-phone mic/voice sync, Ember vision, photo OCR,
  server daily counting, Quizrr live login study.

- Neerja sync (2026-12-11): Microsoft free Neerja only; latency is
  allowed, drift is not. Pure logic `web/src/lib/voiceSync.ts`
  (budget `SYNC_BUDGET_MS` 300, `makeSyncSample`,
  `progressFraction`, `captionGroupAt`; tests
  `web/tests/voice_sync_test.ts`). In `web/src/lib/tts.ts`
  `speakText` reveal (onUnit + follow-along highlight) fires from
  the clip's own `playing` event — never at request time, so
  synthesis/buffering latency moves nothing on screen;
  `onUnitProgress` reports audio-clock progress
  (currentTime/duration, animation frames) for pen/caption lock;
  `onSync` reports measured latency vs offset per unit. Live
  teacher (`LiveTeacherPanel.tsx`): board line + caption reveal on
  voice start, next action waits for the voice to finish (no timer
  race); reading-time pause only on voice failure. The vendor QIS
  player already clocks pen/captions from clip currentTime
  (lesson5.js). Owed: real Neerja clip offset on a real phone
  after deploy (test browser cannot play clips).

- Board-hero shell port (2026-12-11): the rebuild shell
  (board hero, question strip/rail, gold detour, your-turn gate,
  one header + one dock) lives in `web/src/vendor/qis/ui/slice1.css`
  scoped to the lesson modal; the mount used to open short and
  inline, so students met a cramped card, not that shell.
  `QisPlayerMount.tsx` now opens full-screen (`fullscreen` initial
  true, place mode `window`, `data-qis-board-hero` marker); closing
  returns to the answer. Stroke pen is the vendor engine's own
  handwriting (hand-moves/hershey, drawn stroke by stroke, never
  pop-in) and Neerja sync is the clip-clock path above
  (`walkVoice.ts` prefetch + player currentTime; `voiceSync.ts`
  300ms budget) — neither was replaced by the dummy shell's timer.
  Gate: `web/tests/check_walk_qis_player.py` QIS-BOARD-HERO.

- Human red pointer (2026-12-11): one shared hand, not geometry —
  `web/src/lib/humanPointer.ts` (wobbly ellipse never a perfect
  circle, wavy underline with flick tail, variable pen width like
  hand pressure, overshoot past the close, glowing tip while
  drawing, hold then VANISH/fade). QIS board
  (`QisPlayerMount.tsx` overlay canvas): new caption line starts
  the gesture (circle the figure, else underline the spoken
  concept), reveal driven by the playing Neerja clip's own clock
  (currentTime/duration), timed fallback only on voice failure.
  Concept Sheet teacher (`SheetTeacherPlay.tsx`): NO pointer
  (Suyash, 2026-12-12 — red pointer in concept notes is slop);
  the block being taught gets a brief soft highlight (about
  1.6s) and she never says "see the highlighted part" aloud.
  The hand stays QIS-board only. Geometry gate:
  `web/tests/human_pointer_test.ts`. Dummy localhost proof:
  ~/workspace/jeeguru-walk-rebuild/human-pointer-dummy/ (local dummy, not in repo)
  (shot-all.png eye-checked). Owed: real-phone Neerja offset +
  dummy drive on production after deploy.

- QIS whiteboard space parity (2026-12-11): the space lesson
  (camera follows the pen, spotlight, red pointer underline,
  gate on the board with hint + wrong pick written on board,
  check-in, feedback chips, confidence ending, rating, steps
  seek, speed, ENG/HIN, stuck detour banner, question fold)
  is the same-to-same feature bar. The real player already
  carries these through the vendor engine/UI (board camera +
  spotlight in `board.js`, CheckIn/Detour/Feedback/StepsBar/
  QuestionCard, gate hint in `lessonAdapter.ts`, confidence
  prompt in the ending); the one missing space control was
  0.75x speed, added to `SettingsMenu.jsx` SPEEDS. Phone
  lesson from the space recording: question panel must fold
  so the board is hero and the camera must stay wide enough
  that board lines are never cropped at the right edge.
