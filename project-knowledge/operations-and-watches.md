# Operations and Watches

Jeerag's recurring, scheduled operations. Each one runs on its own clock,
does its check, and follows the same rule: **stay silent when nothing
changed; speak only on the event it exists for.** All times IST.

| Watch | Clock | Speaks when |
|---|---|---|
| Teacher-lane watch | Hourly | A lane qualifies and the swap is proven (or a proven swap fails live) |
| Question-bank download watch | Every 2 hours | The source answers normally and the queue resumes; or the saved session dies |
| Database backup | Daily ~07:27 | Only on failure |
| Vercel usage check | Daily ~10:49 | A usage metric crosses 50% / 75% / 90%, jumps sharply, or reads fail twice running |
| Supabase usage check | Daily ~10:45 | Same threshold rules, for the iso-clean project |

---

## 1. Teacher-lane watch (hourly)

**Job:** `fubrione-lane-watch`, under the jeerag goal. Log:
`~/workspace/goals/jeerag-local-setup-and-improvements/hidden_files/fubrione-watch.log`.

**What it does.** Jeerag's teacher runs on one model lane. Three spare free
lanes exist, all shared public pools, all carrying the same model
(`deepseek-v4.1-flash-free`):

1. `100milionseek.top`
2. `100miliongrok.top`
3. `fubrione.xyz`

Every hour the watch probes the three lanes **in that order** with a real
teaching-size call — a full Gauss's-law teaching prompt with the notes
passages attached, 2,200-token allowance. Small test calls do not count;
only the real-size call predicts whether a lane can carry a lesson.

**Pass rule.** A probe passes on HTTP 200 with a complete answer of at
least 800 characters and no broken connection. Each lane is probed
**twice** in a run; a lane qualifies only if **both** probes pass. Probing
stops at the first qualifying lane.

**If a lane qualifies — the swap, in order:**

1. Re-read jeerag's current master ref and current Vercel env values
   (the fallback for a revert is the present gateway configuration).
2. Set the production env (`JEERAG_LLM_BASE_URL`, `JEERAG_LLM_MODEL`,
   `JEERAG_LLM_API_KEY`) to the qualifying lane, redeploy, and check the
   health endpoint shows the model configured.
3. **Live proof (the deciding step):** on the real site, with a fresh
   throwaway account, ask "Explain Gauss's law with a derivation" and
   require a complete, real answer — plus the photosynthesis question,
   which must return the honest not-covered message.
4. Proof passes → the swap is reported in the main chat and **the watch
   removes itself**. Proof fails → the env is reverted to the gateway,
   redeployed, health re-verified, the failure is reported, and the watch
   keeps running.

**If no lane qualifies:** one log line per lane (time + failure kind) is
appended to the watch log and the run ends silently. No message.

**Status: no swap has happened.** Every hourly run since 2026-12-08 06:52
has ended "no lane qualified". The recurring failure shapes in the log:
100milionseek's connection breaks mid-answer (occasionally one probe of a
pair passes, never both); 100miliongrok closes the connection without
responding; FubriOne answers HTTP 403 `discord_membership_required`. The
latest logged run is 2026-12-09 09:46, all three lanes failing. Jeerag's
teacher remains on the gateway lane throughout.

Lane keys live in protected files under `~/workspace/agent-harness/`
(0600); no key value is ever printed or logged.

---

## 2. Question-bank download watch (every 2 hours)

**Job:** `spidr-wall-watch`, under the jeerag goal, anchored 2026-12-09
00:02 IST. The download queue it guards is
`~/workspace/spidr-pyq-import/work/run_all.sh` (drives `download_all.py`;
the Unique PYQs bank is first in the queue; everything already fetched is
saved under `~/workspace/spidr-pyq-import/`).

**Each run:**

1. If a download is already running, end silently.
2. Otherwise make **one** gentle probe — a single chapter-meta request
   for the Unique PYQs bank's Physics chapter, using the saved session.
3. **Probe answers 428** (the source's automated-access check is still
   up): record one line in the daily memory and end, no message.
4. **Probe answers 200** (normal service resumed): launch the queue
   detached, wait a few minutes, and confirm from the download logs that
   questions are actually landing. Then message the main chat: service
   resumed, queue running at its gentle pace, Unique PYQs first, with the
   first verified counts.
5. **Probe answers 401** (the saved session has expired): message the
   main chat that the session is dead and the queue waits on a fresh
   normal sign-in. The watch never attempts a login itself.
6. If a later run finds the queue **complete** (a clean finish in the
   download state file and no process running): message the completion
   summary with per-bank counts, and note the watch can be removed.

**Status:** every probe so far has answered 428, including a manual probe
at 09:22 on 2026-12-09 — so the watch has stayed silent and the queue has
not resumed.

---

## 3. Daily database backup (~07:27)

**Job:** `jeerag-cloud-db-backup`, daily at 07:27. Target: jeerag's cloud
user database (Supabase project `rpxceoxjsvfvfrgntten` — users, chats,
settings, Doubt Deck). Recovery point objective: at most 24 hours of data
loss.

**Each run:**

1. An exporter script pulls every user-data table through the Supabase
   Management API (HTTPS) and writes a new stamped folder containing
   `dump.sql`, per-table CSVs, `manifest.json`, and a `sql-code/`
   subfolder — the database-as-code files (migrations and rebuild/export
   scripts) copied from the repo, so the schema code rides along with the
   data. Sessions and login-attempt tables are excluded by design.
2. The dump, the manifest, and every sql-code file are uploaded to the
   private Drive folder `jeerag-backups/cloud-db/`.
3. Every upload must return a file id. Only the newest 14 stamped folders
   are kept locally; older ones are deleted.

**Reporting:** silent on success. On failure it reports which step failed
and the error, in one or two lines. No credential, token, or DSN is ever
printed — the exporter resolves its own access.

---

## 4. Daily Vercel usage check (~10:49)

**Job:** `vercel-usage-watch`, daily at 10:49, under its own goal
(`goal_88aa9c8f73b5`). Read-only.

**Why it watches the whole account:** all of Suyash's projects — Isotope,
jeerag, opencode2api, the colour previews, Studify — share **one Vercel
Hobby quota pool**, so one project's burn can pause the others. The watch
reads the account, not a single project. Baseline on 2026-12-05: the
highest metric was Fluid Active CPU at ~9%.

**Each run:** open the account usage page ("Last 30 days"), convert each
metric to a percentage of its Hobby limit — Fluid Active CPU (4 h),
Functions Storage (10 GB), Fast Origin Transfer (10 GB), Fluid
Provisioned Memory (360 GB-hours), CDN Requests (1,000,000), Function
Invocations (1,000,000), Fast Data Transfer (100 GB), CDN Request CPU
Duration (1 h) — and compare with the saved state file.

**It reports only when:**

- a metric crosses **50%, 75%, or 90%** of its limit for the first time
  (each crossing is recorded so it is reported once; if the metric later
  falls 5+ points below the threshold, the flag clears so it can alert
  again), or
- any metric **jumps 15 or more percentage points** since the last
  successful read, or
- the read **fails twice in a row** (a single failed read stays silent).

A report names the metric, its percentage and used/limit values, and —
for a large jump — the projects likeliest responsible. Otherwise the run
updates its state file and finishes silently. It never changes a Vercel
setting and never buys anything.

---

## 5. Daily Supabase usage check (~10:45)

**Job:** `supabase-usage-watch`, daily at 10:45, under its own goal
(`goal_80de46820cf8`). Reads only — SELECT statements and size functions;
it never writes and never changes project settings.

**Scope:** one project — **iso-clean** (ref `ifcigxxzyncbacqlewhg`),
Isotope's live database, watched against Supabase Free-plan limits.
(Jeerag's own Supabase project is covered by the daily backup in §3, not
by this watch.) Egress/bandwidth is not readable through the connector
and is a known blind spot.

**Three reads each run:**

| Metric | Free limit | How measured |
|---|---|---|
| Database size | 500 MB | `pg_database_size` |
| Storage size | 1 GB | Sum of object sizes across all buckets |
| Active users (MAU proxy) | 50,000 | Users with a sign-in in the last 30 days |

**It reports only when** a metric crosses 50% / 75% / 90% of its limit
for the first time, jumps 15+ points in a day, or the reads fail twice in
a row — the same rules as the Vercel watch, with state kept in the goal's
`hidden_files/state.json`. Otherwise it updates state and finishes
silently.

---

## The shared pattern

Every watch above follows the same contract:

1. **Scheduled, self-contained, read-first** — each run re-reads its
   state (env values, state files, logs) before acting, because the
   ground moves between runs.
2. **Silent is the default** — a run with nothing to report sends no
   message at all.
3. **Act only on a proven trigger** — the lane watch swaps only after a
   double probe pass *and* a live answer; the download watch launches
   the queue only after a normal probe answer *and* a log check that
   questions are landing; the usage watches alert only on a first
   crossing, a sharp jump, or repeated read failure.
4. **Reversible where it acts** — the one watch that changes production
   (the lane watch) keeps the previous configuration as its revert path
   and restores it automatically if the live proof fails.
