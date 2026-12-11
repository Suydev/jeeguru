# JEE Guru

[![CI](https://github.com/Suydev/jeeguru/actions/workflows/ci.yml/badge.svg)](https://github.com/Suydev/jeeguru/actions/workflows/ci.yml)

**Free AI study workspace for JEE Main + Advanced 2027 — Physics, Chemistry, Maths.**

**Use it free: https://jeeguru.dpdns.org**
YouTube: https://www.youtube.com/@JEEGuruOfficial

No paid plans. Built browser-first so it stays free to run: search, ranking
and study data run on the student's own device, content is served from free
file shelves (Cloudflare Pages, GitHub fallback), and the server is only a
thin doorway for the teacher model, sign-in and sync.

## What students get

- **Agent teacher** — asks, searches the notes, finds similar PYQs, builds
  practice sets and twin questions, and teaches concept-first with cited
  note passages and diagrams. It never dead-ends at "not covered": if the
  notes miss something, it says so and still finishes with something useful.
  Web search, when needed, runs from the student's browser.
- **Concept Sheets** — 112 chapter sheets (Physics 42, Chemistry 41,
  Maths 29), each built by reading the **whole notes page 1 to end** plus
  every chapter PYQ from 2019–2026 with solutions. Core ideas, formulas
  with conditions, JEE move patterns, remember-traps, NCERT HOTS points
  inside the sheet, and bonus concepts last. Map-first structure, numbered
  ideas and a cover-and-say recall check, based on retrieval-practice
  research. Mark concepts remembered / not yet into **Saved Concepts**.
- **Sheet teacher voice** — tap play and the teacher (Microsoft Edge
  Neerja voice) teaches the sheet segment by segment; captions are exactly
  her words, and a red pointer sweeps the spoken line and circles figures.
- **PYQ drills** — chapter-wise practice from a 21,949-question bank
  (282 papers), not tests: live timer, attempt, submit, solution shows
  immediately, time per question recorded. Wrong ones feed the Doubt Deck.
- **Interactive Solution (whiteboard walk)** — the solution is written by
  hand on a digital board as the voice leads the pen, with "your turn"
  choice gates; if you get stuck, a detour returns to the exact line.
- **Scroll Reels** — slow-story revision reels inside the app: hook, one
  idea per tap, think-poll, reveal, loop-back line. No fake numbers.
- **Guru Studio** — an agent workspace for study artefacts: custom PDFs,
  tests, PYQ selection with reasons, written explanations and explainer
  lecture series, with a visible plan and background steps.
- **Universal search** — PYQs, sheets, notes, diagrams, deck, cards and
  chats, grouped by source, from a liquid-glass sidebar (Apple-design
  theme, phone-first PWA, auto-updates with data preserved).

## GuruRank Tiny — our own ranking model

Search ranking runs **in the browser** with GuruRank Tiny, a 5.2 MB model
we fine-tuned ourselves on JEE notes/PYQ pairs (TinyBERT-L2 cross-encoder,
int8). Current shipped version **v6** scores **792/1000** on a fresh
held-out set across four jobs: notes search, teacher passages, similar
PYQs and Concept Sheet picking. Weak or data-saver devices skip the model
and fall back to keyword search.

Model card: https://huggingface.co/Suyashprabhuu/gururank-tiny

Honest limits: a later v7 trained on more data did **not** beat v6
(787 vs 791 in the same run — sheet job up, similar-PYQ job down), so v6
stays shipped. First-stage search recall, not a bigger model, is the next
lever. No score is claimed without a measured run.

## How quality is checked — dummy-student loops

Concept Sheets are tested the way a student meets them: fresh dummy
students with **only the Concept Sheets** (no outside knowledge) solve
30 PYQs per chapter — 10 tough / 10 medium / 10 low, JEE Advanced all
papers + JEE Main 2025–26 — writing detailed solutions before seeing keys.
Where a dummy gets stuck because the sheet is missing a concept, that
concept is added from the PYQ solutions and the chapter is retested.
Loops 1–15 are done; clean chapters are left unchanged. Recent samples:
Maths Definite Integration 29/30, Chemistry Ionic Equilibrium 29/30,
Physics Rotation 22/30 before its angular-momentum additions.

Notes themselves are OCR'd locally (Tesseract) and page-proofed:
PDF pages = page pictures = stored text = index, chapter by chapter
(Maths 2,286 · Chemistry 2,856 · Physics 1,941 pages).

## For AI agents and search engines

- `llms.txt` / `llm.txt` / `llms-full.txt` — a curated map of JEE Guru
  for AI models; public pages may be read and cited.
- `robots.txt` explicitly allows Google, ChatGPT, Claude, Perplexity,
  Bing, DuckDuckGo, Apple and other named search/AI crawlers.
- `sitemap.xml`, canonical https://jeeguru.dpdns.org, share cards and
  structured data (free educational app).

## Repo guide

- `docs/knowledge/` — detailed docs per feature and setup: what is in
  which file, how it was built, where to change it. Read the page before
  changing a feature; update it in the same change.
- `skills/website/` — our website skill book: spacing system and the
  nine app laws every screen is checked against.
- `AGENTS.md` / `CLAUDE.md` — rules for AI agents working in this repo.
- Data (notes index, PYQ bank, diagrams, model pieces) is published to
  the `data-site` branch and synced to Cloudflare shelves; only changed
  files upload, checked by fingerprint.

## Run locally (developers)

```bash
python3 install.py           # venv + deps + index
python3 -m jeeguru.webapp     # → open http://127.0.0.1:8613
python3 ask.py "cone of static friction"
```

Requires Python 3.12+ and `tesseract` on PATH for OCR fallback. The web
app lives under `web/`; the teacher model endpoint is configured by
environment variables (see `docs/knowledge/setup/`).

## Principles

- Free for students; cost means free-tier headroom, never cutting quality.
- Every claim proven: hand-tested as a real user before anything is
  called done; "should work" is banned.
- Student screens use simple words; mechanism stays invisible.
- No fake numbers, no guaranteed-rank claims, anywhere.
