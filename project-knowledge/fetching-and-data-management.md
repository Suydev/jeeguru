# Fetching & Data Management — how jeerag gets and keeps its data

Jeerag's data lives in three places, each with one job: **GitHub carries the
study data** (question bank, notes index, figures, concept cards), **Supabase
carries the people data** (accounts, chats, settings, Doubt Deck), and **the
LLM gateway carries no stored data at all** — it only answers model calls.
This file documents each flow as it exists.

---

## 1. The question bank — one SQLite file, fetched at cold start

**Source of truth:** per-paper JSON files in the repo, `pyq-bank/papers/*.json`
(797 files, one per paper × subject). Each record carries the full question:
stem, options, correct answer, answer spec, solution, chapter/topic/unit,
type, difficulty, marks, and image references. A derived catalogue,
`pyq-bank/meta.json`, lists papers, chapters, topics and counts
(19,216 questions, 273 papers).

**Build:** the bank is not served from those JSONs directly. A GitHub Actions
workflow (`.github/workflows/index.yml`, "Index JEE PYQ papers") fires on
pushes touching the bank or the indexing code, runs the ingest
(`jeerag/pyq_bank.py::ingest()`), and a bot commits the result back to
master: **`data/index.db`** — a single generated SQLite file holding the
`questions` table (35 columns, display fields zlib-packed), an FTS5 index
over stems/solutions/subject/chapter/topic, and a build-stats table.
19,216 questions: JEE Main 15,517 · JEE Advanced 3,699.

**Cold start:** the production server (Vercel) does not ship the database.
On a cold start it downloads `data/index.db` once per instance from GitHub
(`raw.githubusercontent.com/Suydev/jeerag/master/data/index.db`) into local
temp storage and serves every drill/search query from that local copy
(`vercel_app.py`). GitHub is the distribution channel; the running app only
reads its local copy. Warm instances skip the download.

**What else rides inside the same file:** `index.db` is the app's single
data file — the bank shares it with the notes index (§3), the diagram
metadata, and the semantic model. Measured 2026-12-07 at ~73 MB total, of
which the questions table is the largest part (~47 MB).

**Runtime reads:** the drill API (`jeerag/pyq_drill.py`) is pure SQL
filter/count/queue queries over the local `questions` table, with a Python
post-filter stage (unscored/gap filtering, exclusions). Bank full-text
search runs over the same file's FTS5 index.

## 2. Figures — published on the GitHub Pages data site

Question figures and diagrams are image files, not database content.
**11,635 figure files are published on the repo's `data-site` branch**,
served as a static site at **https://suydev.github.io/jeerag/**.

**Why there:** Vercel Blob — the original figure host — is blocked on the
account (403), so figures bypass it entirely and are served from GitHub
Pages instead. The data site also carries the published data exports of the
static/browser architecture (Phase 1: diagrams and data files published
from CI).

**How questions reference them:** a question record stores only references,
never image bytes — `images` in the paper JSONs, `image_refs` (a JSON
array) plus a `has_image` flag in the database (5,792 bank questions carry
image refs). When a full question is served, the backend resolves those
refs into figure URLs on the data site (`get_question()` adds `imageUrls`
/ `resolvedImages` to the payload) and the browser loads the images
straight from GitHub Pages. Notes diagrams follow the same pattern: the
4,240 diagram metadata rows and their caption search index live in
`index.db`; the image files themselves live on the data site.

## 3. The notes index — same file, same pattern

The teacher's notes corpus is indexed into the **same `data/index.db`**:

- **73 notes files → 2,279 pages / chunks** of text, stored as chunk text
  plus full page text, with an FTS5 index over the chunks.
- **4,240 diagram metadata rows** with a caption FTS index (the images
  themselves are on the data site, §2).
- The **semantic layer rides in the file too**: an LSA model (vocabulary,
  idf weights, a 4096-term × 64-dimension components matrix, ~1.1 MB) and
  one 64-dimension vector per chunk (~0.33 MB).

At runtime, notes search is FTS5 BM25 over the chunks fused with the LSA
cosine ranking by Reciprocal Rank Fusion — all computed against the local
copy of the file, no separate search service. Because bank, notes,
diagrams and the semantic model are one file, one cold-start download
(§1) brings the whole retrieval brain with it.

## 4. Concept cards — a shared store on its own branch

Missed Concept Cards (Revise Concept) are **generated once, then shared**:

- Cards live as small files on the repo's dedicated **`concept-cards`
  branch**, one file per subject / chapter / question.
- **Lazy generation:** the first time a student misses a question that has
  no card yet, the card is generated and written to the branch (the server
  writes to the branch using its GitHub token in the Vercel environment).
- **Served across accounts:** every later student who misses the same
  question is served the stored card instantly — no new generation, no
  per-account copies. Cross-account serving and branch persistence are
  live-proven.
- What stays personal is only the per-student state on a card (e.g. Need
  revision / Memorize), which belongs to the student's own account data
  (§5), not to the shared card file.

Landed in commits `4b640ed0` + `98e2e633`.

## 5. User data — Supabase, people data only

The jeerag Supabase project (Postgres 17, Mumbai) holds **only**:

- **Users** — accounts, with passwords stored as **argon2id hashes**
- **Chats** — stored as full text, never summaries
- **Settings**
- **Doubt Deck** — each student's filed doubts/cards revision queue

The server connects directly to the Supabase-hosted Postgres
(`cloud_store.py`, via the `JEERAG_CLOUD_DATABASE_URL` connection string)
and runs the auth and sync SQL itself — signup/login/logout and chat
sync are Python handlers doing argon2id verification and SQL; there is no
Supabase anon/service-role key in the app's design.

**The hard split:** PYQ data is **never** in Supabase. The bank, notes
index, figures and cards all come from GitHub (§1–§4); Supabase is people
data only. The database also exists as code — versioned migrations, a
one-command rebuild, scheduled exports held outside Supabase, and a proven
restore drill.

## 6. The model call — app → gateway, and who holds the key

**Default path:** the browser calls jeerag's own API on Vercel; the Python
server (`vercel_app.py` bridging into `jeerag/webapp.py`) makes the model
call to the **opencode2api gateway** (`https://opencode2api-peach.vercel.app`,
model `deepseek-v4.1-flash-free`, anonymous free lane). The gateway key is
a **server-side environment variable** (`JEERAG_LLM_*`) — it never reaches
the browser. The agent teacher runs on this path by default: it plans,
searches the notes/bank with tools, self-checks, then teaches, streaming
its stages and the answer to the page.

**BYO-model exception:** in Settings a user can bring their own model —
base URL + API key + wire format (OpenAI chat / OpenAI responses /
Anthropic) + a model picked from the provider's list. That key **stays in
the user's browser only**: it is never saved to the cloud, never sent to
jeerag's storage, and never logged.

**Direction of travel (approved design, Phase 1 landed):** the
static/browser architecture moves study data fully onto GitHub (§1–§2 are
its first phase) and reduces the server to a thin proxy for the model
call — browser → Supabase Edge Function proxy → gateway, with the key
hidden inside the proxy — so the gateway key stays server-side even when
retrieval runs in the browser.

---

*Sources: `study/recon-repo.md` (bank build, cold start, drill reads),
`study/recon-data.md` (bank/notes contents of the index),
`~/workspace/jeerag-static-browser/DESIGN.md` (index composition, cold-start
download, auth/store design), `product-features.md` (concept-card store),
project records for the data site and the Supabase storage spec.*
