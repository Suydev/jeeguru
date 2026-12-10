# PYQ Drill Round 0 Contracts

Round 0 freezes the data contracts for PYQ Drill. It is spec only: no app code is changed. The contract is grounded in the three sample paper files under `bank/papers/`, plus `bank/meta.json` and `bank/marking.json`. No field below is invented without a mapping note.

Approved Suyash decisions baked in:

- Attempt history v1 is device-local under `jeeguru:pyq-drill:v1`. Cloud sync is Round 8 as a new Track 8 cloud category named `drill_attempts`, approved by Suyash on 2026-12-07. Attempts are first-class records and must never be hidden inside settings or chats.
- Gap records, meaning no option text, no correct option, no published answer, or unaligned official key, are excluded from scored drills by default. In browse/search they show an `Unscored` badge. A student is never marked wrong when the bank lacks a key.
- Mixed mode default is last 5 years, JEE Main + JEE Advanced, all subjects, medium difficulty first, then adaptive.

## 1. Question payload

The drill question payload is the display and checking record for one question. V1 may include `correct` and `answer` in the client payload because jeeguru is a study app, not a secure test. If Round 3 chooses server checking, the server still uses these same fields and may omit them from the browser response.

| Field | Type | Required | Source |
|---|---|---:|---|
| `qid` | string | yes | bank record `id` |
| `exam` | string enum | yes | bank record `exam` |
| `sourceExam` | string | yes | bank record `sourceExam` |
| `paperKey` | string | yes | bank record `paperKey`; also joins `meta.json.exams.*.papers[].key` |
| `paperTitle` | string | yes | bank record `paperTitle`; should match `meta.json` paper title where present |
| `year` | number | yes | bank record `year` |
| `date` | ISO string or null | yes | bank record `date` |
| `shift` | number or null | yes | bank record `shift` |
| `session` | number or null | yes | bank record `session` |
| `paper` | number or null | yes | bank record `paper` |
| `number` | number | yes | bank record `number` |
| `subject` | `physics` / `chemistry` / `mathematics` | yes | bank record `subject` |
| `chapter` | string | yes | bank record `chapter` |
| `chapterId` | string | yes | bank record `chapterId`; later full-bank check must match `meta.json` chapters |
| `topic` | string | yes | bank record `topic` |
| `topicId` | string | yes | bank record `topicId`; later full-bank check must match `meta.json` topics |
| `type` | `mcq` / `mcqm` / `integer` / `numerical` | yes | bank record `type` |
| `difficulty` | `easy` / `medium` / `hard` or null | yes | bank record `difficulty` |
| `marks` | number or null | yes | bank record `marks` |
| `negMarks` | number or null | yes | bank record `negMarks`; stored positive in sample records and resolved to negative score by scorer |
| `stemHtml` | string | yes | bank record `content`, sanitized by implementation |
| `stemText` | string | yes | derived: strip HTML tags from `content`, decode entities, collapse whitespace |
| `options` | array of `{id:string,text:string}` | yes | bank record `options`; option text may contain HTML and `img/<id>.webp` |
| `correct` | string[] | yes for checkable MCQ/MCQM payload | bank record `correct`; empty on typed questions and some gap records |
| `answer` | string/null | yes for typed payload | bank record `answer` |
| `answerSpec` | object/null | yes | bank record `answerSpec`; sample verifies `exact`, full bank must verify `range`, `set`, `ranges`, `text` |
| `solutionHtml` | string | yes | bank record `solution`, sanitized by implementation |
| `imageRefs` | string[] | yes | derived: every canonical `img/<id>.webp` found in `content`, `solution`, and option text |
| `gapFlags` | string[] | yes | derived: taxonomy in section 6 |

## 2. Session object

Stored under `jeeguru:pyq-drill:v1` in v1. Round 8 syncs attempt/session data under `drill_attempts`, with account isolation, after Track 8 owns the cloud work.

| Field | Type | Required | Source/rule |
|---|---|---:|---|
| `sessionId` | string | yes | derived UUID; local prefix allowed |
| `mode` | `chapter` / `paper` / `exam` / `mixed` / `retry` | yes | selected drill mode |
| `filters` | object | yes | concrete filter object from section 7 |
| `seed` | number | yes | derived random seed for reproducible ordering |
| `questionIds` | string[] | yes | ordered qids returned by drill query or retry list |
| `currentIndex` | number | yes | zero-based current question index |
| `status` | `active` / `finished` / `abandoned` | yes | derived from runner state |
| `startedAt` | ISO string | yes | client timestamp |
| `lastSeenAt` | ISO string | yes | client timestamp, updated on activity |
| `summary.attempted` | number | yes | derived from scored and unscored check events, excluding pure skips if product chooses so |
| `summary.correct` | number | yes | derived from attempts with scorer `status:correct` |
| `summary.marks` | number | yes | sum of numeric `score`, excluding `unscored` |
| `summary.timeSpentMs` | number | yes | sum of active solving time |

## 3. Attempt record

Store every check event, not only the latest question state. `image_missing` is an attempt field because a runtime image fetch can fail even when the bank ref exists.

| Field | Type | Required | Source/rule |
|---|---|---:|---|
| `attemptId` | string | yes | derived UUID |
| `sessionId` | string | yes | session object `sessionId` |
| `qid` | string | yes | question payload `qid` |
| `mode` | string | yes | session `mode` at attempt time |
| `filtersSnapshot` | object | yes | copy of session `filters` at attempt time |
| `picked` | object | yes | `{kind:"option",value:"B"}`, `{kind:"options",value:["B","C"]}`, or `{kind:"numeric",value:"5"}` |
| `correctAnswer` | object/null | yes | derived from `correct`, `answerSpec`, or `answer`; null for unscored missing-key records |
| `isCorrect` | boolean | yes | scorer result |
| `isPartial` | boolean | yes | scorer result |
| `score` | number/null | yes | scorer result; null for `unscored` |
| `maxScore` | number/null | yes | scorer result; null for `unscored` |
| `timeSpentMs` | number | yes | active time from visible question timer, paused when hidden |
| `checkedAt` | ISO string | yes | client timestamp |
| `questionType` | string | yes | question payload `type` |
| `exam` | string | yes | question payload `exam` |
| `year` | number | yes | question payload `year` |
| `paperKey` | string | yes | question payload `paperKey` |
| `subject` | string | yes | question payload `subject` |
| `chapterId` | string | yes | question payload `chapterId` |
| `topicId` | string | yes | question payload `topicId` |
| `gapFlags` | string[] | yes | question payload `gapFlags` at attempt time |
| `image_missing` | boolean | yes | true if any referenced diagram failed to load during this attempt |

## 4. Scorer result

Frozen shape:

```json
{
  "status": "correct|wrong|partial|unscored|skipped",
  "isCorrect": false,
  "isPartial": false,
  "score": null,
  "maxScore": null,
  "correct": null,
  "marking": {}
}
```

`correct` is the resolved key: `{kind:"options",value:[...]}` for MCQ/MCQM, the record `answerSpec` object for typed questions, or null for unscored missing-key records. `marking` records the resolved `full`, `negative`, `partial`, and `mode` values, each with the source path it came from (`record.marks`, `record.negMarks`, or a `marking.json` path), so every score is auditable. `image_missing` is an attempt-record field, not a scorer field.

Status values:

| Status | Meaning | Counts in accuracy? | Score rule |
|---|---|---:|---|
| `correct` | picked answer exactly satisfies the key/spec | yes | full score |
| `wrong` | picked answer is checkable and incorrect | yes | negative score from resolved scheme |
| `partial` | multi-correct picked only correct options but not all correct options | yes | partial score from resolved scheme |
| `unscored` | bank lacks a checkable key/spec or official key alignment is unresolved | no | `score:null`, never wrong |
| `skipped` | student chose skip without checking | no by default | `score:0` if shown in session summary |

Scheme resolution order:

1. Use record `marks` and record `negMarks` when present. `negMarks` is stored as a positive magnitude in the sample records and resolves to a negative score, for example `negMarks:1` → `-1`.
2. For Advanced multi-correct partial credit, read `marking.json[exam].years[year][type]` first, then `marking.json[exam].default[type]`, because record fields do not encode partial-credit arrays or modes.
3. If record fields are missing, use the `marking.json` year+type rule, then exam default.
4. If no checkable answer exists, return `status:unscored`.

Advanced multi-correct partial rule:

- Exact selected set equals `correct` set → `correct`, full score.
- Selected set is a non-empty strict subset of `correct` and contains no wrong option → `partial`.
- Selected set contains any wrong option → `wrong`, negative score.
- For `mode:"tiered"`, implementation must read the partial array from `marking.json`. Round 0 fixture 04 uses Advanced 2013 qid `A6CuLjAWRZry3KTH`: correct set `[B,C,D]`, picked `[B,C]`, two correct selected, zero wrong, and `marking.json` partial `[3,2,1]`; expected score is `+2`. This fixture freezes selected-correct-count mapping for the 2013 table.
- For the 2017 special case, do not hard-code the year. `marking.json` carries `mode:"per-correct"` and `partial:[1]`; scorer must read the mode and compute from the table.

Known discrepancy to verify in a later round: the Advanced 2013 sample records carry `negMarks:1` on MCQM and integer questions, while `marking.json` says MCQM neg `-2` and integer neg `0` for 2013. The frozen order above makes the record win, so fixtures 05 and 07 expect `-1`. Round 2 must audit record `negMarks` against `marking.json` across the full bank and, if the record values prove to be an ingest artefact, flip step 1 and 2 of the order with a fixture update; until then the order stands as written.

Integer rule:

- `answerSpec.kind:"exact"` compares numeric values after trim/normalisation, so typed `5` equals stored `5.0`.
- Record `negMarks` wins. Advanced 2013 sample qid `u1axB4G55zMhvXeU` is an integer with `marks:4` and `negMarks:1`; never assume integer negative marking is 0.

## 5. Image refs

- Canonical ref: `img/<id>.webp`.
- Config key: `PYQ_IMAGE_BASE_URL`.
- Render URL: `${PYQ_IMAGE_BASE_URL}/img/<id>.webp`.
- Extract refs from the question stem HTML (`content`), solution HTML (`solution`), and every option's HTML text.
- Render diagrams with lazy loading and preserve them in both the question and the solution.
- Missing image behaviour: show an inline warning card saying `Diagram missing: img/<id>.webp. This question may be incomplete.` and set attempt flag `image_missing: true`.

## 6. Gap flags taxonomy

| Flag | Detection from record | Scored drill behaviour | Browse/search behaviour |
|---|---|---|---|
| `no_option_text` | `type` is `mcq`/`mcqm` and `options` is empty, or any option has blank `text` | exclude by default | show `Unscored`; allow solution/deck if available |
| `no_correct_option` | `type` is `mcq`/`mcqm` and `correct` is empty | exclude by default | show `Unscored`; never mark selected option wrong |
| `no_published_answer` | `type` is `integer`/`numerical` and both `answer` and `answerSpec` are missing/blank, or answer is a placeholder such as `Solve it.` | exclude by default | show `Unscored`; allow solution/deck if available |
| `unaligned_key` | not a direct sample-record field; later full-bank join must attach it from the official-key alignment audit | exclude by default | show `Unscored` with key-unresolved wording |

## 7. Mode defaults

All scored modes default to `excludeGapRecords:true`.

```json
{
  "chapter": {
    "mode": "chapter",
    "filters": {
      "exam": ["jee-main", "jee-advanced"],
      "subject": "physics|chemistry|mathematics",
      "chapterId": "<required>",
      "topicId": null,
      "type": ["mcq", "mcqm", "integer", "numerical"],
      "difficulty": null,
      "excludeGapRecords": true
    }
  },
  "paper": {
    "mode": "paper",
    "filters": {
      "exam": ["jee-main"],
      "year": 2013,
      "paperKey": "jee-main-2013-offline",
      "shift": null,
      "paper": null,
      "subjects": ["physics", "chemistry", "mathematics"],
      "excludeGapRecords": true
    }
  },
  "exam": {
    "mode": "exam",
    "filters": {
      "exam": ["jee-main"],
      "sourceExam": null,
      "yearRange": null,
      "subjects": ["physics", "chemistry", "mathematics"],
      "type": ["mcq", "mcqm", "integer", "numerical"],
      "difficulty": null,
      "excludeGapRecords": true
    }
  },
  "mixed": {
    "mode": "mixed",
    "filters": {
      "exam": ["jee-main", "jee-advanced"],
      "yearRange": {"from": 2022, "to": 2026},
      "subjects": ["physics", "chemistry", "mathematics"],
      "type": ["mcq", "mcqm", "integer", "numerical"],
      "difficultyOrder": ["medium", "adaptive"],
      "excludeGapRecords": true
    }
  }
}
```

For the current planning date, the approved mixed default's last 5 years means `2022-2026`.

## 8. Field-mapping audit

Verified in the three sample paper files:

| Contract field | Verified where |
|---|---|
| `qid`/`id` | all three sample paper files |
| `exam`, `sourceExam`, `paperKey`, `paperTitle`, `year`, `date`, `shift`, `session`, `paper`, `number` | all three sample paper files; `paper` is `1` in Advanced 2013 and null in Main/AIEEE samples |
| `subject`, `chapter`, `chapterId`, `chapterGroup`, `unit`, `topic`, `topicId` | all three sample paper files |
| `type` | `mcq` and `mcqm` in AIEEE/Main samples; `integer`, `mcq`, `mcqm` in Advanced 2013 sample |
| `difficulty` | all selected fixture records |
| `marks`, `negMarks` | all selected fixture records; Advanced 2013 integer qid `u1axB4G55zMhvXeU` verifies integer `negMarks:1` |
| `stemHtml`/`content`, `solutionHtml`/`solution` | all selected fixture records |
| `options` with `{id,text}` | selected MCQ/MCQM records in AIEEE 2002 and Advanced 2013 |
| `correct` | selected MCQ/MCQM records; AIEEE 2002 qid `PVj9lnQsnNNTeGT1` verifies empty correct list for `no_correct_option` |
| `answer`, `answerSpec.kind:"exact"` | Advanced 2013 integer qids `u1axB4G55zMhvXeU` and `NsCYJitWTAAPyjgQ` |
| `imageRefs` from stem | AIEEE 2002 qid `Rzw8UTlKrlh1v0gh`, ref `img/f29a362490277ec4.webp` |
| `imageRefs` from solution | AIEEE 2002 qid `PlmdyG2bKwMy7oRx`, ref `img/947a90255d3214e1.webp` |
| `imageRefs` from option | AIEEE 2002 qid `0Suq8v7ysInTEviK`, refs in all four options |
| `meta.json` paper catalogue | local `meta.json`: `jee-main` has 202 papers / 15,200 questions, `jee-advanced` has 79 papers / 3,900 questions |
| `marking.json` Main defaults | `jee-main.default`: MCQ +4/-1, numerical/integer +4/0 |
| `marking.json` Advanced 2013 MCQM | `jee-advanced.years.2013.mcqm`: full 4, neg -2, partial `[3,2,1]`, mode `tiered` |
| `marking.json` Advanced 2017 special | `jee-advanced.years.2017.mcqm`: full 4, neg -2, partial `[1]`, mode `per-correct` |

UNVERIFIED — not in the 3 sample papers:

| Field/rule | Why not verified in samples | Later verification required |
|---|---|---|
| `type:"numerical"` | the three sample papers contain no numerical records | Round 2/3 must add at least one full-bank numerical fixture |
| `answerSpec.kind:"range"`, `set`, `ranges`, `text` | sample papers only expose typed `exact` specs | Round 2/3 must add fixtures for each kind before numerical scorer ships |
| `no_option_text` real gap | no sample record has missing/blank option text | full-bank gap audit must attach one of the known 3 MCQs |
| `no_published_answer` real gap | no sample typed record lacks answer/spec | full-bank gap audit must attach real qids from the known 170 typed gaps |
| `unaligned_key` | not present in per-question sample record fields | full-bank/key-audit join must define how the 10 unaligned key files mark affected records |
| Recent Main shifts for mixed default | samples include AIEEE 2002/Main 2013/Advanced 2013, not 2022-2026 Main shifts | Round 3 API tests must include recent Main `shift` values from full `meta.json` |
| Cloud `drill_attempts` schema | approved, but Round 8 owns it | Track 8 must add migration/contract and sync-isolation test |

Numerical coverage note: required fixture 8 has no true numerical range/set source in the three sample papers. The fixture `08-no-numerical-range-or-set-closest-real-typed.json` therefore uses real integer qid `NsCYJitWTAAPyjgQ` as the closest typed-answer substitute and labels the substitution in `covers`.

## 9. Example and fixture index

Machine-readable examples live in `contracts/examples/`:

- `question-payload.example.json`
- `session.example.json`
- `attempt.example.json`
- `scorer-correct.example.json`
- `scorer-wrong.example.json`
- `scorer-partial.example.json`
- `scorer-unscored.example.json`

Round 0 fixtures live in `fixtures/` and are traceable to `bank/papers/*.json` by qid. The set covers MCQ correct, MCQ wrong, MCQM full, MCQM partial, MCQM wrong, integer normalisation, integer `negMarks:1`, typed-answer substitute for missing numerical range/set sample, stem image, solution image, option image, and a real no-correct-option gap record.
