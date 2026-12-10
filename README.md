# jeeguru — RAG for scanned JEE notes

[![CI](https://github.com/suydev/jeeguru/actions/workflows/ci.yml/badge.svg)](https://github.com/suydev/jeeguru/actions/workflows/ci.yml)

Ask questions over 73 scanned PDFs of **Ambarish Sir**'s IIT-JEE physics &
maths notes (2,279 pages). Works fully offline for retrieval; answers stream
from any OpenAI-compatible endpoint you configure.

```
┌────────────┐   MCP tools    ┌──────────────┐
│ any agent  │◄──────────────►│ jeeguru.index │  SQLite FTS5 + diagram crops
└────────────┘                └──────┬───────┘
┌────────────┐   SSE + LaTeX        │
│ web chat   │◄─────────────────────►│
└────────────┘   http://127.0.0.1:8613
```

## What it does

- **Indexing** (`python -m jeeguru.index`) — reads each PDF's existing OCR text
  layer (falls back to tesseract for blank pages), tags every chunk with
  file/chapter/topic/subject/page, and extracts **only real diagrams**:
  scanner background tiles, blank crops and text strips are rejected
  (word-count check via tesseract).
- **Retrieval** — SQLite FTS5 BM25, topic-name fallback, diagram lookup per hit.
- **Web chat UI** — localhost page with KaTeX-rendered math, Markdown tables,
  inline diagram images, source citations, streaming answers, settings panel
  for your LLM endpoint. Zero-build modular frontend under `jeeguru/static/`
  (HTML + CSS design system + ES modules), fully offline — all libraries
  (KaTeX, marked, DOMPurify, fonts) are vendored in `static/vendor/`.
  Extras: ⌘K command palette, dark/light theme with accent colours, chat
  history persistence, citation chips that open the scanned page, a
  notes/figures/formulas search drawer, SM-2 flashcard review, and a
  study-stats dashboard.
- **MCP server** — 17 tools for any MCP-capable agent: `search_notes`,
  `search_notes_advanced` (agentic loop), `search_pyq`, `search_diagrams`,
  `get_page`, `get_page_context`, `get_diagram`, `harvest_formulas`,
  `list_topics`, `index_stats`, `add_study_card` / `delete_study_card`,
  `study_stats`, `recent_queries`, `evaluate_answer` (RAGAS-style grading),
  `rag_answer` (one-shot retrieve + LLM), `llm_health` (see `AGENTS.md`).

### HTTP API

`GET /api/stats` · `/api/topics?kind=` · `/api/search?q=&kind=` · `/api/pyq?q=&k=` ·
`/api/diagrams?q=` · `/api/formulas?q=&k=` · `/api/page?file=&page=` ·
`/api/cards` · `/api/tracker?days=` · `/api/recent?limit=` ·
`/api/config` · `/api/providers` (LLM endpoint health) · `/api/health`
(liveness + index + LLM state) · `/pdfpage/<file>/<n>.png` · `/diagrams/<path>`

`POST /api/chat` (SSE stream; `status` events report retrieval progress and the
`context` event carries `{passages, diagrams, pyq, method, loops, mode, kind,
query_variants, trace, evidence, elapsed_ms}` — `pyq` is the related
past-year-question / official-answer-key enrichment) · `/api/answer`
(one-shot JSON, same pipeline) · `/api/config` (settings; also accepts
`llm_temperature`, `llm_top_p`, `llm_max_tokens`, `llm_system_prompt`,
`llm_provider`, `llm_providers`) · `/api/cards` (add/grade/delete) ·
`DELETE /api/cards?id=`

### Choose how deeply to search

The chat composer offers three retrieval modes, plus **Auto / Notes only / PYQ
only** source scope. Your selection is remembered on this device.

| Mode | Retrieval behavior |
| --- | --- |
| **Quick** | Local BM25 + domain synonyms; no LLM calls during retrieval. |
| **Adaptive** (default) | Chooses HyDE or multi-query fusion and checks relevance when an LLM is available. |
| **Deep research** | Expands and decomposes complex questions, searches complementary phrasings, fuses results with RRF, then reranks the combined pool. Checks the top passages against the original question and retries weak/empty searches, up to two rounds. |

Deep research reranks at most 24 candidates per round and checks up to five
passages. It makes more calls to your configured endpoint, so expect additional
latency and token usage. Without an endpoint, it falls back to domain expansion
and keyword reranking; evidence is explicitly **Not assessed**, not verified.
Quick mode still uses your LLM to write an answer if one is configured.

Each response includes an expandable **retrieval evidence** panel: queries
explored, elapsed retrieval time, relevance checks, and source excerpts that
open the scanned page. These are search diagnostics, **not model reasoning or
confidence scores**. A relevant passage does not guarantee a correct or complete
answer. The answer prompt uses the same selected passages shown in the UI (with
bounded, sentence-order-preserving context distillation), not a second search.

Both answer endpoints accept the same controls:

```json
{"question": "Compare SHM and general oscillations", "mode": "deep", "kind": "notes"}
```

`mode` is `quick`, `auto`, or `deep`; `kind` is `notes`, `pyq`, or `null` (automatic
routing with related-PYQ enrichment). Explicit scopes are retained on retries.
SSE `status` events have `{stage, message}`; clients may ignore them. `context`
arrives before answer tokens, including when no LLM is configured. A failed
advanced search returns keyword matches with a `warning` rather than silently
claiming that evidence was checked.

### Past-year questions (PYQ) & official answer keys

`papers/` holds the PYQ corpus; official question papers and answer keys are
indexed with `kind='pyq'` so they appear in the PYQ search tab, `/api/pyq`,
and chat answers (the model gets a dedicated `PAST-YEAR QUESTIONS AND
OFFICIAL ANSWER KEYS` context section).

`jeeguru/pyq_sources.py` is the fetcher for **official** sources only
(jeeadv.ac.in, jeemain.nta.nic.in) — coaching-institute "solutions" are
copyrighted and deliberately not included:

```bash
python -m jeeguru.pyq_sources --list --check     # registry + live/Wayback probe
python -m jeeguru.pyq_sources --fetch-verified   # everything verified right now
python -m jeeguru.pyq_sources --fetch adv-2026-final-key-1
python -m jeeguru.pyq_sources --index papers/    # index fetched PDFs (kind=pyq)
```

Dead URLs fall back to the Internet Archive automatically, so keys for past
years (e.g. `--fetch adv-2022-final-keys`) are still recoverable. Official
JEE Advanced key PDFs embed `Answer Q8: ABC` lines which are parsed into
`<pdf>.answers.json` sidecars.

## Web UI layout

```
jeeguru/static/
├── index.html          markup only
├── css/                tokens (themes/accents) · base · components · chat · panels
├── js/                 ui · store · api · markdown · chat · panels · palette · toasts · theme · main
└── vendor/             KaTeX + marked + DOMPurify + fonts (served locally)
```

Shortcuts: `Enter` send · `Shift+Enter` newline · `Ctrl/⌘K` command palette ·
`Ctrl/⌘/` focus composer · `Esc` close topmost panel.

## Install

```bash
pip install jeeguru           # or: python3 install.py (venv + deps + index)
jeeguru web                   # → open http://127.0.0.1:8613
jeeguru ask "cone of static friction"
jeeguru index                 # first run indexes ~73 PDFs (resumable)
```

CLI subcommands: `index` `ask` `web` `mcp` `review` `formulas` `caption` `eval`.

From source (this repo):

```bash
python3 install.py           # venv + deps + index
python3 -m jeeguru.webapp     # → open http://127.0.0.1:8613
python3 ask.py "cone of static friction"
```

Requires Python 3.12+, and `tesseract` on PATH (only used for blank-page OCR
fallback and diagram text-strip rejection).

## LLM endpoint

Open the web UI → ⚙ Settings, or edit `config.json`:

```json
{"llm_base_url": "http://127.0.0.1:8787/v1", "llm_model": "some-model", "llm_api_key": "..."}
```

Any OpenAI-compatible `/v1/chat/completions` works (local proxies, Groq,
OpenAI, Gemini bridges…). With no endpoint set, the UI still shows the top
passages and diagrams — retrieval-only mode.

## MCP registration

```json
{"mcpServers": {"jeeguru": {
  "command": ".venv/bin/python",
  "args": ["-m", "jeeguru.mcp_server"],
  "cwd": "/path/to/jeeguru"}}}
```

## Uninstall

```bash
python3 uninstall.py          # keeps your index
python3 uninstall.py --purge  # deletes index + diagrams too
```

## Notes on quality

The PDFs carry a machine-OCR text layer of handwritten notes: formulas often
arrive garbled (`dy do` → dy/dx). The pipeline therefore pairs every answer
with the page diagram crops and citations `(file, p.N)` so you can always
verify against the original scan.

## Documentation

- `docs/ARCHITECTURE.md` — schema, the diagram-filter story, SSE/MCP design, tradeoffs
- `docs/OPERATIONS.md` — runbook, device hazards, verification suite, incident log
- `docs/IDEAS.md` — ranked roadmap: vision captions, on-demand LaTeX re-OCR, study tools
- `AGENTS.md` — how an AI agent should drive this system (MCP tools + answer policy)
- `HANDOFF.md` — current session state for whoever picks this up next

## Credit

All note content is by **Ambarish Sir** — youtube.com/@ambarishphysics and
youtube.com/@thephysicsshelter. This tool indexes his public notes for
personal study; it is not affiliated with him.
