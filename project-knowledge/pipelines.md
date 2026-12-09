# Jeerag — Data Pipelines

How jeerag's data moves, end to end. Each pipeline is written as a chain:
**input → step → output**. Everything below describes machinery that exists
and has run; file paths are the real ones on this machine and in the repo
`Suydev/jeerag`.

---

## 1. Bank pipeline — source banks to the staged index

The question bank's road from raw downloads to the database the app reads.

1. **Catalogue → task list.**
   `raw/catalogs.json` (the source's own bank/chapter index) →
   `work/download.py` builds one task per (bank, subject, chapter) →
   a resumable work list; questions already on disk are re-read from the
   output files and skipped.

2. **Chapter-meta first, then questions.**
   Task list → for each chapter, the chapter-meta record is fetched and
   saved verbatim (`raw/meta/*.json`, one record per question: id, topic,
   difficulty, isMustDo, rfCount, tags, …) → then each question's full
   payload is fetched per index and saved untouched, plus four bookkeeping
   fields (`_bank`, `_subject`, `_chapterIndex`, `_qIndex`) →
   `raw/questions_jee_main.jsonl` + `raw/questions_jee_advanced.jsonl`
   (20,572 records, zero gaps). The wider sweep (`work/download_all.py`,
   driven by `work/run_all.sh`) uses the same pattern for the other banks:
   it stops on error statuses, and the wrapper relaunches it after a
   cooldown — up to 60 relaunches.

3. **Convert / normalise.**
   Raw JSONL → `work/convert.py` (per subject, outputs in
   `rounds/<subject>/bank-out/`) → jeerag-shaped paper files. On the way it:
   - normalises question types to the app's vocabulary (the source's
     `singleCorrect` / `Numerical` / … become `mcq` / `integer` / …);
   - parses paper metadata out of the paper title (date, shift, session,
     paper number) and fills missing marks from the modal marks for that
     (exam, year, type) group, measured from the bank itself;
   - repairs damaged maths text: `work/wrap.py` (`wrap_bare_latex`,
     `has_damage`) re-wraps bare LaTeX spans that lost their `$…$`
     delimiters;
   - fetches every referenced image once, renames it to a canonical
     content-hash name (`img/<hash>.webp`), and rewrites the reference;
   - writes records that cannot be made sound to `excluded.jsonl` with a
     reason instead of shipping them (e.g. a record whose own source text
     is corrupt is excluded/marked, never silently shipped).

4. **Merge into the staging bank.**
   The three subject outputs (`rounds/physics|chemistry|mathematics/
   bank-out/`: papers + excluded lists + gap lists) → `merge/merge.py`
   joins them with the solutions extract (`explore/out/solutions.jsonl`,
   joined on the source question id) → ONE staged bank in
   `merge/staging/` with the same on-disk shape the app builds from:
   `pyq-bank/` (796 paper files + `meta.json` + `img/`) and
   `data/index.db`. Nothing from the old bank is merged in.

5. **Gates, then publish.**
   Staged bank → the app's own builder ingests it and the app bank suite
   must pass (9/9) → a render audit runs the real renderer over every
   record (19,216 questions / 77,438 segments) and must report
   **zero visible raw LaTeX and zero visible HTML entities** → the papers
   and bank files are landed on master (see pipeline 6) → the repo's own
   rebuild workflow (pipeline 2) produces the production `data/index.db`.

   Two normalisation layers keep maths clean on this road:
   - at build time, `merge.py` scans for known always-wrong shapes
     (garbled fraction-scripts, HTML entities inside maths, thin-space
     scripts, replacement characters);
   - at render time, `web/src/lib/bankTextNormalise.ts` repairs the
     remaining mechanical shapes in the browser — adjacent inline spans
     that form a `$$` seam are merged (`mergeAdjacentInlineSpans`), a lone
     `$\over$` span is wrapped with its base (`wrapScriptGroupOver`),
     shredded delimiters are restored, entities decoded — and
     `web/src/lib/math.tsx` adds the KaTeX macro layer the bank's notation
     needs. A data-side brace-leak pass also ran over the bank (leaked
     `{`/`}` shapes in stems and options fixed as data, commit `17b8c3d3`).

**End state:** production serves 19,216 questions (Main 15,517 +
Advanced 3,699) from `data/index.db`; runtime code reads only the DB —
the paper files are read only by the build path.

---

## 2. Automatic index rebuild — the `index.yml` workflow

Production's `data/index.db` is not pushed by hand. A GitHub Actions
workflow rebuilds it from whatever is landed on master.

- **Trigger →** any push to master that touches `papers/**`, `pyq-bank/**`,
  or the indexing code (`jeerag/pyq_bank.py`, `jeerag/index.py`,
  `jeerag/retrieve.py`, `jeerag/mcp_server.py`, `jeerag/webapp.py`,
  `jeerag/config.py`, the workflow file itself) — or a manual dispatch.
- **Run →** checkout → Python 3.12 + tesseract/pymupdf installed →
  `python -m jeerag.index --purge-pyq` (drops legacy OCR PYQ rows) →
  `python -m jeerag.pyq_bank --bank-dir pyq-bank` (builds the `questions`
  and `questions_fts` tables from the landed papers; notes papers are
  indexed alongside) → stats printed.
- **Commit →** the workflow itself commits `data/index.db`,
  `data/diagrams/` and `papers/` back to master as `github-actions[bot]`
  ("Build index from JEE PYQ papers (<sha>)") and pushes.

**Why landings re-read the master ref first:** this bot commits to master
on its own schedule, so master moves under other work. Every landing
therefore (a) blob-diffs the land tree against *current* master, and
(b) re-reads the master ref immediately before the push — and re-verifies
the landed blobs at the head afterwards, including after the bot's
rebuild commit lands. The bank swap used exactly this: commit `0fcaa694`
landed the papers without the 61 MB DB, workflow run 48072459520 rebuilt
it, and the bot's rebuild commit `ac6da703` became the head — verified
byte-identical to the staged DB across all 19,216 rows before the swap
was called live.

---

## 3. Figures pipeline — question images to the data site

- **Extract →** during convert (pipeline 1, step 3), every image a
  question references is downloaded once and stored under a canonical
  content-hash name; the question's HTML is rewritten to the canonical
  ref `img/<hash>.webp`. The staged bank holds the files at
  `merge/staging/pyq-bank/img/` — **11,635 files**.
- **Publish →** the image files are published to the repo's **`data-site`
  branch**, served as the static data site at
  `https://suydev.github.io/jeerag/`. (Branch model: master holds code,
  `data-site` holds the PYQ data site, `concept-cards` holds generated
  cards.)
- **Serve →** at render time, `web/src/components/question/QuestionText.tsx`
  turns canonical `img/<id>.webp` refs into Markdown images pointing at
  the data site; any other `<img>` in question HTML is stripped. Notes
  diagrams ride the index build instead: the rebuild workflow commits
  `data/diagrams/` with the index (pipeline 2).

An earlier route uploaded the same hash-named files to a Vercel Blob
store (`jeerag-pyq-assets-upload/upload_all.py`, `pyq-img/v1/img/…`);
that store is blocked account-side, which is why the data-site branch is
the serving route.

---

## 4. Derived-labels pipeline — Unique PYQs sidecar

`~/workspace/jeerag-upo-derived/build_labels.py` reads the staged bank DB
(13,747 PCM Main + Advanced questions, 2019–2026), groups them by the
bank's own chapter → topic filing (511 groups), splits each group into
concept clusters by cleaned-text similarity (numbers and notation
stripped, TF-IDF fingerprints, threshold fixed in advance), picks the
best question per cluster (must-do preferred) as the representative, and
writes the sidecar that ships in the repo as `jeerag/derived_unique.json`:
per question, a derived class (`derived_unique` / `derived_repeat`) and
its cluster size. Result: 5,036 unique / 8,711 repeats. The app joins the
sidecar onto question payloads and PYQ Practice reads it for the
"Unique PYQs" chip and the `uniqueOnly` drill filter. (The step-by-step
walkthrough lives in the method file of this knowledge base.)

---

## 5. Concept-card pipeline — lazy generation to the shared branch store

Implemented in `jeerag/concept_card.py` (generation) and
`jeerag/concept_card_store.py` (storage), landed in commits `4b640ed0` +
`98e2e633`.

1. **First request → generation.** A student opens a question's Revise
   Concept card → the store looks the question id up → on a **miss**, the
   card is generated on that first request (lazy — nothing is pre-built
   for questions nobody opens).
2. **Immediate local keep.** The generated card is validated, wrapped in
   an envelope (`generationVersion: concept-card-v1`, `generatedAt`,
   card body) → kept in the server's in-memory index **and** written to a
   local spool file (`data/concept-cards-spool`) at once — the student's
   answer never waits on GitHub.
3. **Background push to the branch.** A background worker commits the
   card file to the **`concept-cards` branch** through the GitHub Git
   Data API — one JSON file per card at
   `cards/<subject>/<chapter>/<qid>.json`, so every auto-commit is a few
   KB and a bad card is a one-file delete. The write credential is
   `JEERAG_GITHUB_TOKEN` (fine-grained PAT, this repo, Contents
   read/write), read from the server environment only. Pushes retry
   (3 attempts); unpushed cards are re-queued on later lookups, so a
   failed push loses nothing on a warm instance. Without the token the
   store still reads the public branch and serves from memory/spool.
4. **Shared serve.** Reads never hit GitHub per request: at cold start
   the store bulk-loads the branch's whole card tree into memory; on a
   miss it makes at most one targeted fetch for that question's file
   (throttled to one refresh per 300 s), which bounds staleness across
   Vercel instances. A card generated for one student is therefore served
   to every later student who opens the same question — cross-account
   shared serve, proven live.
5. **Eviction.** Bumping `GENERATION_VERSION` makes every older envelope
   invisible (treated as a miss, regenerated on next open, overwriting
   the same file); a single bad card can be dropped with `invalidate`.

---

## 6. Deploy pipeline — master to production

1. **Land.** Changes are prepared in a land tree → **blob-diffed against
   current master** (every file's blob SHA compared, so nothing a
   parallel job landed is silently dropped or overwritten) → the master
   ref is **re-read immediately before the push** (pipeline 2's bot
   commits on its own schedule) → pushed through the **PAT route**:
   `~/workspace/custom-connectors/custom.github-pat/bin/github_api.py`
   (fine-grained GitHub token scoped to `Suydev/jeerag`, Contents +
   Workflows read/write) using the Git Data API. Large single blobs are
   the known limit of this route — the 61 MB `data/index.db` is never
   pushed through it; the rebuild workflow produces it instead
   (pipeline 2).
2. **Deploy.** A push to master is the deploy: Vercel (project
   `prj_Ug1X8zoHLVY3EhKxPjz0CYsSSl4T`) auto-builds and ships
   https://jeerag.vercel.app; a push touching papers/`pyq-bank` also
   fires the index rebuild (pipeline 2).
3. **Live proof.** No landing is called done from the push alone: the
   production API/site is checked after deploy — e.g. for the bank swap,
   `/api/pyq/meta` totals, a chapter drill, and a named question's full
   payload were verified against the staged DB — and UI work is
   additionally driven in a browser before it is reported live.
