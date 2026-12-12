# Rendering — maths, bank questions, concept sheets

How stored text becomes what the student sees, and the rule that
governs every change here: **never show raw TeX**. A formula that
cannot be typeset shows as readable plain words in a muted chip and
is recorded in the on-device error log (`web/src/lib/errorLog.ts`),
so the shape gets fixed at source instead of silently printing code.

## The two roads into KaTeX

1. Bank questions: `normaliseBankText` (`web/src/lib/bankTextNormalise.ts`)
   repairs stored shapes, `convertBankHtml` (same file) turns bank HTML
   into Markdown — tables keep their grid as Markdown tables, list
   items keep markers, every figure shape becomes an image — then
   `rewriteDollarSpans`, `prepareAnswer`
   (`web/src/lib/answerPipeline.ts`, lifts maths out before Markdown),
   and `Tex` (`web/src/lib/math.tsx`).
2. Teacher answers and concept sheets: `prepareAnswer` / sheet
   segments (`web/src/lib/sheetText.ts`, `$…$`, `$$…$$`, `\(…\)`,
   `\[…\]`) straight to `Tex`. Sheet prose, formula labels, symbol
   meanings, callout, Given/Find and gap all render through the same
   rich-text path in `web/src/components/shell/ConceptSheetDialog.tsx`;
   symbol/formula fields may arrive `$…$`-wrapped and are unwrapped in
   `repairTex`.

`Tex` imports KaTeX's mhchem add-on (ships inside the installed
KaTeX package), so `\ce{2H2 + O2 -> 2H2O}` and `\pu{…}`
typeset on both roads. It parses with `throwOnError: true`, retries
once on the raw span, then shows the readable chip (`texToReadableText`)
and logs once per distinct span. `maxSize`/`maxExpand` cap runaway
stored TeX. `trust: false` always.

## Where repairs live

- `web/src/lib/texRepair.ts` — every span, every surface: JSON-escape
  control-character damage (`\frac` as form-feed + `rac`, `\rho` as
  CR + `ho`, `\times` as TAB + `imes`, `\alpha`/`\beta`/`\binom`),
  `\buildrel … \over …` (including `\text{…}` over), `\root`, plain-TeX
  layout debris, doubled scripts, stray `&x;` alignment semicolons,
  stranded `\hline`, Unicode look-alikes (combining arrow/hat/macron,
  prime, subscript digits), siunitx quantity/unit commands, `$…$`-wrapped
  fields, determinant `\A_x` rows, one/two missing closing braces.
- `web/src/lib/bankTextNormalise.ts` — bank-only shapes: prose scripts
  outside any span (`Br_{2}`, `(0.246)^{2}`, `K_{p}`, `120^{o}`,
  `^{1}H`, `[Co(EDTA)]^{1-}`) wrapped into spans with prose guards
  (identifiers like `file_name` and bracketed prose stay prose),
  bracket formulae, absorbed trailing scripts, adjacent-span seams,
  escaped `<source>`/`<picture>` strips, empty `\(\)`, lone-sign
  `<sup>$-$</sup>`, entities inside maths, delimiter recovery only
  where the safe reading is clear (currency untouched).
- `web/src/lib/answerPipeline.ts` — extraction, OCR-placeholder
  detection (a bare `n0` where a symbol belongs; legit `\propto n1/2`
  is not flagged), structurally broken spans become readable chips,
  finished-text delimiter recovery, streaming truncation including a
  half-streamed single-`$` formula.
- `web/src/lib/browserData.ts` — picture-only options fill `textPlain`
  from the option HTML, so Browse/Panels never show blank option rows.
- `jeeguru/browser_export.py` — `repair_sheet_text` fixes the same
  control-character damage and `$…$`-wrapped symbol/formula fields in
  sheet payloads at publish time; the stored sheet JSONs in
  `jeeguru/concept_topics.json` / `jeeguru/maths_concept_sheets.json`
  carry the repair in the data too. The renderer repairs remain as a
  safety net for already-published pieces.

## Gates

`web/tests/bank_normalise_test.ts`, `web/tests/question_render_test.ts`
and `web/tests/sheet_render_test.ts` run in CI (React PWA job) and pin
the audit shapes, the stored sheet corpus (no control characters, every
formula renders after repair) and the table/figure conversion. Change
a repair rule only with a pinned case beside it; a correctly rendering
record must come through byte-identical.
