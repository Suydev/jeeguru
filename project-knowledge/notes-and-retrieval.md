# Notes Corpus and Retrieval

How jeerag's study notes are stored, and how search over them works.

## The corpus

- **73 notes files**, split into **2,279 pages/chunks**, with **4,240 diagrams**.
- Everything lives in **one SQLite database, `data/index.db`** —
  73,060,352 bytes (≈73 MB). The same file also holds the PYQ question bank.
- Production downloads this file **from GitHub at cold start**: the Vercel app
  fetches `https://raw.githubusercontent.com/Suydev/jeerag/master/data/index.db`
  once per instance. GitHub is the data distribution channel.
- A CI workflow rebuilds `index.db` whenever the bank or notes change.

### What is inside the index (measured 2026-12-07)

| Object | Size | Contents |
|---|---|---|
| `questions` | 47.4 MB | The PYQ bank (all fields, incl. HTML + JSON payloads) |
| `questions_fts_data` | 9.3 MB | FTS5 index over bank stems/solutions |
| `chunks_data` + `chunks_content` | 7.1 MB | FTS5 index + text of the 2,279 notes chunks |
| `pages` | 3.7 MB | Full page text, 2,279 pages |
| `semantic_model` | 1.1 MB | LSA model: vocabulary + idf + components (4,096 terms × 64 dims) |
| `semantic_vectors` | 0.33 MB | One 64-dim vector per notes chunk (2,279) |
| `diagrams` + `diagram_fts_*` | ~2.0 MB | 4,240 diagram metadata rows + caption full-text index |

Notes chunk text totals 2.52 MB. The bank table is the bulk of the file, mostly
because it stores several representations of the same answers (text + HTML +
JSON encodings).

## How retrieval works today (production)

Two rankings are produced for every notes search and then fused:

1. **Keyword search** — SQLite **FTS5 with BM25** over the notes chunks
   (`jeerag/retrieve.py`, `search()`).
2. **Semantic search** — an **LSA model trained on the corpus itself**:
   TF-IDF → truncated SVD, **64 dimensions** (`jeerag/semantic.py`). Each chunk
   has a precomputed 64-dim vector; the query is projected into the same space
   and ranked by cosine similarity. No neural embeddings are used in
   production.

The two rankings are fused by **Reciprocal Rank Fusion (RRF, k=60)**
(`_blend_semantic()` in `retrieve.py`).

Around that core:

- **Advanced retrieval** (`jeerag/advanced_retrieve.py`) wraps the search with
  LLM-driven steps: query rewriting/paraphrases, HyDE, and multi-query fusion.
- **Reranking** (`jeerag/rerank.py`) is done by the LLM itself, scoring
  query/passage pairs 0–5. There is no separate cross-encoder model.
- The **agent teacher** calls the same search as tools: search notes, search
  bank, open page — then checks whether what it found is enough before
  teaching.

## Measured quality

A 12-question evaluation (right page in the top 5 results — hit@5), run in
`~/workspace/jeerag-r5-eval/`:

| Method | hit@5 |
|---|---|
| Keyword (FTS5 lexical) | **5/12** |
| LSA hybrid (production) | **3/12** |
| bge-small hybrid | **6/12** |

Split by question type: on ordinary questions — keyword 3/6, LSA hybrid 1/6,
bge-small 4/6. On paraphrase questions all three scored 2/6. The neural arm
never demoted a question the keyword search already had in its top 5.

## The upgrade path

- **bge-small** (`BAAI/bge-small-en-v1.5`, 384-dim) is the chosen upgrade:
  the **INT8 build (~34 MB)**, bundled with the app, with the existing LSA
  kept as fallback. Corpus vectors are precomputed offline and shipped as
  one binary (2,279 × 384 × int8 ≈ 0.9 MB). bge-base INT8 ties bge-small on
  hit@5 (6/12) but its bundle is too large to ship alongside the app, so
  small is the pick.
- **A reranker over a widened pool is the better next lever.** In the
  bge-base arm of the eval, five gold pages sat at cosine ranks 20–51 —
  inside a cross-encoder reranker's range if the candidate pool widens to
  ~50. Today's LLM reranker already works this way over the fused results.

## The static/browser architecture

The direction set on 2026-12-07 (design: `~/workspace/jeerag-static-browser/DESIGN.md`):

- **Data is published to GitHub Pages** — the index, per-subject bank shards
  (gzip JSON; whole bank without duplicate HTML columns is 11.2 MB gzipped),
  and the LSA payload (model + vectors ≈ 1.4 MB).
- **Retrieval runs in the browser**: the same SQLite file queried over HTTP
  Range requests (only the index pages a query touches are fetched,
  ~100–300 KB per notes search), or the shards for drills. The LSA blend is
  ~146k multiply-adds in JS — the browser reproduces the production ranking
  exactly, with no embedding server.
- **The model call is the one exception**: browser → thin proxy (Supabase
  Edge Function) → the LLM gateway, so the gateway key stays inside the
  proxy. Login follows the same route — Supabase Edge Functions keeping the
  current tables.
- What this removes is the Vercel middleman and its cold starts, not the
  free lane's per-IP rate limits, which apply wherever requests are made
  from.

Phase 1 (diagrams published, full-question display, BYO-model settings) is
complete; the remaining work is the native gzipped shards, the data-publish
workflow, and GitHub Pages enablement.
