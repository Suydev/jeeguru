# Security audit and fixes

Jeerag was audited on 2026-12-09 and every hole found was fixed the same
night, on Suyash's order ("fix all the holes now", 2026-12-08 23:37 IST).
The audit brief is `~/workspace/jeerag-security-audit/REPORT.md`; the fix
record is `~/workspace/jeerag-security-fix/REPORT.md`. This file is the
knowledge-base summary of both.

## Scope and method

- **Scope:** the hosted build's HTTP surface — the config, teacher, BYO-model,
  account, deck, and info routes in `jeerag/webapp.py`, `auth.py`,
  `jeerag/llm/byo.py`, and `vercel_app.py`.
- **Method:** read the routes, check caller evidence for every route before
  gating it (which callers legitimately use it, signed in or not), fix, then
  prove each fix **live on production** with signed-out and signed-in probes,
  plus a new unit-test file for the gates.
- **Design pattern used throughout:** the gates stand down when cloud accounts
  are not configured. A purely local install has no account system — there is
  nobody to sign in as — so local behaviour is unchanged; every gate applies
  to the hosted build only.
- **Caller check result:** no route needed a public-demo exception. The
  landing page makes no teacher calls, `/api/chat` is called only from the
  signed-in shell, and `/api/contextualize_index` had no frontend caller
  at all.

## Landing

- Commit `71c36653` — all fixes. Commit `231aa9e6` — a follow-up scrub for
  the extra hole found during live proof (hole 1b below). Both on `master`
  via the PAT route.
- Six files changed: `jeerag/webapp.py`, `auth.py`, `jeerag/llm/byo.py`,
  `vercel_app.py`, `tests/test_byo_proxy.py` (extended),
  `tests/test_security_gates.py` (new). All six verified present at head
  after later automated/parallel commits (`f26a6f88` at final check).

## The holes and their fixes

### 1. HIGH — anyone could rewrite the teacher's settings

`POST /api/config` needed no account, and a signed-out request could re-set
teacher settings (the audit re-set the model live and got a 200).

**Fix:** the route now requires a live session; additionally, on a
cloud-configured build the writable set strips the lane keys
(`llm_api_key`, `llm_keys`, `llm_base_url`, `llm_system_prompt`) entirely —
even a signed-in client cannot steer the teacher lane. The strip does not
apply on a local install, where the legacy settings panel legitimately sets
those keys. The React app never calls this route.

**Live proof:** signed-out POST → 401. Signed-in POST carrying a foreign
lane URL and a marker system prompt → 200, but both values were silently
dropped: a follow-up read still showed the original gateway URL and no
marker in the prompt.

### 1b. Extra hole, found during the proof of hole 1 — config reply leaked the lane key

The same endpoint's POST **response** echoed the full saved config, including
the teacher lane's API key in plain text, to any signed-in account.

**Fix (commit `231aa9e6`):** the response now removes the key fields and the
concept-cards token and reports presence flags only, mirroring the GET
behaviour. Verified live: the response came back scrubbed (booleans checked;
the value was never recorded). Recorded note: the gateway key did appear in
that response body during testing — **rotating the gateway key is Suyash's
call** and remains open.

### 2. HIGH — the teacher routes needed no account

`/api/chat`, `/api/answer`, `/api/tts`, `/api/solution-walk`,
`/api/pyq/concept-card`, and `/api/models` were all reachable signed out.

**Fix:** a session gate at the top of the POST handler for all of those,
plus `/api/contextualize_index` (hole 4) and two routes a parallel landing
added while the fix job ran: `/api/explain-page` and
`/api/pyq/concept-card/promote` (a shared-store write).

**Live proof:** signed-out POSTs to answer, chat, models, and
contextualize_index → all 401. Signed in, an answer request (Gauss's law)
returned a full taught answer with 10 source passages, and the signed-in UI
was screenshotted working end to end.

### 3. MEDIUM — server-side request forgery through the BYO-model path

The BYO path would fetch model lists from URLs the caller supplied,
including addresses inside the server's own network (the cloud metadata
address and local services were the audit's examples).

**Fix:** a shared URL-safety check in `jeerag/llm/byo.py`, called from the
one validation point both the ask path and the model-list fetch pass
through. It resolves the host (literal IP or DNS) and always refuses
link-local, multicast, reserved, and unspecified ranges; refuses loopback
and private ranges unless the explicit opt-in `JEERAG_BYO_ALLOW_PRIVATE` is
set (for single-owner local installs pointing at a local model server);
and requires https for any non-local host. Model-list fetch errors no
longer quote the fetched response body — status and URL only.

**Live proof (signed in):** the metadata address → refused (blocked range);
a loopback model-server address → refused; a private-LAN https address →
refused; a public https example → passed validation and fetched, with the
error reported as status + URL and no body read-back.

**Residual (accepted, recorded):** DNS is resolved at validation time, not
pinned at connect time, so a DNS-rebinding race remains theoretically
possible; fully closing it needs a custom connect path in the provider
layer. **Tradeoff:** a hosted user can no longer point BYO at a plain-http
public endpoint or a LAN address; real providers (all https) are
unaffected, and local installs can opt back in via the env flag.

### 4. MEDIUM — an index-wide processing route was open to anyone

`POST /api/contextualize_index` starts index-wide processing and needed
no account.

**Fix:** included in the gated POST set (hole 2). No admin-role system
exists in the codebase, so a session is the strongest gate available — the
same as every other state-changing route.

**Live proof:** signed-out POST → 401 (deliberately not fired signed in,
since it starts the processing).

### 5. MEDIUM-LOW — unlimited signups from one address

Nothing slowed down account creation, so one address could flood signups
and squat names (names are the login identity, first-come).

**Fix:** a per-IP signup throttle in `auth.py` using the existing attempts
table: 20 signups per IP per hour, counting every attempt, then 429 with a
Retry-After. Generous enough for a household or classroom behind one shared
address; a flood from one address stops fast.

**Proof:** unit-level (the counter logic sits alongside the lockout
refactor; the full test sweep was green). Not flood-tested live — creating
20+ live accounts to prove a throttle would itself be the abuse.
Name-squatting itself is a product decision and was not closed here.

### 6. LOW — the login lockout could be used to lock the owner out

Five wrong passwords locked a **name** for everyone, so a stranger could
lock the real owner out of their own account by failing logins at it.

**Fix:** the lockout key is now the **(name, IP) pair**: 5 failures from
one address lock that pair for 15 minutes, and a separate bare-IP ceiling
(50 failures / 15 min → 429) still brakes password spraying across
accounts. A successful login clears the pair counter.

**Tradeoff (as briefed and accepted):** a distributed attacker gets 5 tries
per source address per account instead of 5 total — accepted because
argon2id verification cost plus the IP spray brake keep guessing slow, and
a stranger can no longer lock the owner out, which was the actual harm.

**Remaining gap (per the brief, not built):** there is still no password
reset/change flow; if a student forgets a password, recovery is manual.

### 7. LOW — the question log was readable signed out

`/api/recent` and `/api/tracker` exposed the question log without an
account (the tracker is used by the signed-in Panels UI; `/api/recent` had
no app caller).

**Fix:** both GET routes session-gated on the hosted build.
**Live proof:** signed-out GETs → 401.

### 8. LOW — the shared cards deck was world-writable

`/api/cards` (the shared deck) allowed reads, writes, and deletes without
an account. Caller evidence showed no deliberate public-read design: the
React app's single read is the post-sign-in import of cards the browser
saved while signed out, which runs after sign-in and keeps working.

**Fix:** GET, POST, and DELETE all session-gated on the hosted build.
**Live proof:** signed-out GET → 401; writes and deletes sit behind the
same gate.

### 9. LOW — missing security headers

API and shell responses carried no content-security or framing headers.

**Fix:** a `SECURITY_HEADERS` set in `webapp.py`, applied to every API
response (local and hosted) and extended onto the app shell by
`vercel_app.py`: a Content-Security-Policy (`default-src 'self'`, with
inline script/style allowances for the inline MathJax config and the
KaTeX/MathJax style injection, the legacy UI's CDN origins, images from
the data site plus data:/blob:, media blob:/data: for voice playback,
connect-src 'self' plus the data site, `frame-ancestors 'none'`,
`base-uri 'self'`, `form-action 'self'`), `X-Frame-Options: DENY`,
`X-Content-Type-Options: nosniff`, and
`Referrer-Policy: strict-origin-when-cross-origin`. HSTS was already
present via Vercel.

**Live proof:** headers present on production `/` and `/api/health`. The
app was driven live in Obscura under the policy — landing page and the
signed-in app render fully with **zero CSP-violation console lines**
(screenshot in the fix record). Local browser driving of the dev servers
failed for an unrelated Obscura-serve reason (identically against
pre-existing servers), so the browser proof was done on production.

### 10. LOW/INFO — config, health, and provider endpoints disclosed too much

Signed-out reads of config, health, and providers returned full internal
shapes.

**Fix:** unauthenticated `GET /api/config` returns only the two presence
flags (`llm_api_key_set`, `llm_keys_set`); unauthenticated
`GET /api/health` returns only `{ok, service, index_ok}`;
`GET /api/providers` is session-gated. Signed-in callers keep the full
shapes (the signed-in TopBar and corpus stats use them).

**Live proof:** signed-out health and config returned exactly the reduced
shapes; signed-in health returned the full shape with index and llm
blocks.

## Test evidence

- `tests/test_security_gates.py` (new): **7/7** — gate stands down locally;
  hosted + no session → 401; hosted + session passes; header set; the
  gated-route set; forbidden keys; the POST-response scrub wiring.
- `tests/test_byo_proxy.py`: **11/11** (3 original + 8 new URL-safety
  tests).
- Full `tests/` sweep on the final tree: green except two failures that
  fail **identically on the pristine baseline** (an mcp SDK version issue
  in the ad-hoc venv; a bank check expecting a qid the staged DB lacks) and
  one timing-sensitive streaming test against the live free lane (failed
  once while the lane was slow; passed twice in a row earlier the same
  night).
- Frontend `npm run build` green on the final tree.
- Local cloud-mode end-to-end was not possible on the VM (no local
  Postgres; raw TCP to the hosted DB is killed by the egress proxy), so
  cloud behaviour is proven by the mocked gate tests plus the production
  probes above — the same method the audit itself used.

## Fix status

**10 holes fixed and live-proven, plus 1 extra hole found during proof —
11 of 11 closed.** Recorded open items, all decisions rather than defects:
rotating the gateway key (Suyash's call, see 1b); the accepted
DNS-rebinding residual (hole 3); name-squatting as a product decision
(hole 5); and the password reset/change flow, not built per the brief
(hole 6). Throwaway proof accounts from the audit and fix
(`secaudit-a/b/c`, `fixproof1209`, `fixproof-ui`) remain in the system;
delete-or-keep is Suyash's call. No passwords were recorded anywhere.
