# Jeerag's AI Teacher — How It Works and What Carries It

## The teacher

The agent teacher is jeerag's default ask path (live on production since
2026-12-07). It replaced the old one-shot chatbot pipeline. An ask runs as a
loop, not a single call:

1. **Plan** — the teacher works out what the question needs.
2. **Search with tools** — it searches the notes, opens scanned pages,
   searches the PYQ bank, views diagrams, and can fetch web pages.
3. **Self-check** — it judges whether what it found actually covers the
   question.
4. **Re-search if needed** — weak coverage sends it back to search again.
5. **Teach** — it writes the answer concept-first, grounded in the notes
   passages it found.

Ask modes sit on top of this: Quick (fast keyword search, no AI planning),
Adaptive (the agent teacher, with HyDE/RAG-Fusion fallback), and Deep
Research (the widest, re-ranked search).

**Streaming:** the teacher's stages (planning, searching, checking) stream
live to the thinking orb, and the written answer arrives piece by piece
rather than in one chunk.

**Known limits on record:** web search is built but has no provider
configured, so it is off. Native tool-calling through the gateway is
code-supported but was never live-confirmed — repeated confirmation attempts
met lane 429s, so the teacher still uses its marker protocol.

## What carries it — the current lane

- **Model:** `deepseek-v4.1-flash-free`
- **Route:** jeerag's own opencode2api gateway,
  `https://opencode2api-peach.vercel.app`, configured through jeerag's
  `JEERAG_LLM_*` environment settings.
- **Lane type:** the gateway's anonymous free lane. Its 429 ("free usage
  limit reached") responses are per-IP and per-session, not a shared global
  pool, and the allowance refills on a rolling window. Heavy shared traffic
  burns an IP's allowance; this is the lane's normal failure mode and the
  reason full live-answer proofs have sometimes had to wait for a refill.

## The lane watch

An hourly watch (`fubrione-lane-watch`) tests three alternative free lanes
as possible replacements. Small test calls do not count — a lane only
qualifies on **real teaching-size calls**:

- **Probe:** a full teaching request (long system prompt with notes
  passages, derivation + example asked), run **twice** per lane per run.
- **Pass bar:** HTTP 200, a complete answer of at least 800 characters, and
  the connection must not break mid-answer — on **both** probes.
- **Swap rule:** the first lane to pass both probes gets swapped in via
  jeerag's Vercel environment settings, then must pass a **live proof** — a
  real ask on jeerag.vercel.app returning a complete answer. If the live
  proof fails, the watch reverts to the gateway automatically. On a
  successful swap the watch removes itself.

**The three lanes:**

| Lane | Host | Record so far |
|---|---|---|
| 100milionseek | `100milionseek.top` | Single probes sometimes pass; the second probe has always failed — usually the connection breaking mid-answer. One HTTP 524 timeout (2026-12-09 05:47 IST). |
| 100miliongrok | `100miliongrok.top` | HTTP 403 "Your request was blocked" from the start; later runs mostly connection closed without response. Never passed a probe. |
| FubriOne | `fubrione.xyz` | HTTP 502/504 server errors early on; since 2026-12-08 21:41 IST, HTTP 403 `discord_membership_required`. Was also swapped in once on 2026-12-07 (before the watch) and failed real production asks 3/3, so it was reverted. |

**Status: no swap has ever happened under the watch.** Every hourly run
from 2026-12-08 06:52 IST through the latest logged run (2026-12-09
09:46 IST) ends the same way: no lane qualified, jeerag stays on the
gateway. Full per-run history: `fubrione-watch.log` in the goal's
hidden_files.

## Voice

- **Engine:** Microsoft Edge neural TTS (the `edge-tts` package) — no key,
  no cost. Default voice **en-IN-NeerjaNeural**, switchable in config and
  Settings.
- **Route:** jeerag's backend serves `POST /api/tts`. Audio is synthesised
  in sentence chunks and cached by content hash; if synthesis fails, the
  client falls back to the browser's own speech voice with the same words.
- **Maths-to-speech:** a deterministic lineariser (`jeerag/speech.py`)
  converts LaTeX into spoken English before synthesis — fractions, powers,
  roots, Greek letters, and boxed answers ("the final answer is…") are read
  as words, not symbols.
- **Controls:** a Listen button on answers and other reading surfaces, and
  a voice on/off toggle in Settings (default on, remembered; off hides
  Listen everywhere and stops playback).
- **QIS voice standard:** one shared voice module carries the QIS pacing
  standard across every speaking surface — short server sentence units,
  teacher rests, maths-to-speech, unit prefetch, browser-voice fallback —
  with block-level follow-along highlighting on answers. Listen buttons
  cover answers, Revise Concept cards, concept sheets, Explain-this-page,
  and drill worked solutions (live-proven 2026-12-09, commit `93ed2296`).

## Bring your own model (BYO)

Settings → Model lets a user run the teacher on their own provider instead
of the free lane:

- Fields: base URL, API key, format choice (**OpenAI chat**, **OpenAI
  Responses**, or **Anthropic**), and the model, picked from the provider's
  own model list (fetched live).
- The key stays in the user's browser (localStorage only): it is never
  saved to the cloud, never logged, and travels only in requests to
  jeerag's own backend.
- Clearing the settings restores the free gateway model.
