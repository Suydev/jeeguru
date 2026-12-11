# GuruRank Tiny v2 — on-device rerank model

These two files are the small model JEE Guru runs in the student's own
browser to re-order the top notes-search results (see
`docs/knowledge/browser-search.md`). They live in the repo so every
automatic data publish carries them: `.github/workflows/index.yml`
exports with `--gururank-dir models/gururank-tiny`, and the pieces are
published content-addressed under `idx/gururank/<sha16>/` on the
data-site. Removing the pieces from the published manifest (or the
`--gururank-dir` flag from the workflow) switches GuruRank off with no
app deploy.

## Files

- `model_quantized.onnx` — 4,493,487 bytes, int8 (small) ONNX.
  sha256 `9bef64d7676405d1df99e5342e70d3bb8493fee8a68927a3184bdf1ae1f32a82`
- `tokenizer.json` — 711,396 bytes, WordPiece tokenizer.
  sha256 `d241a60d5e8f04cc1b2b3e9ef7a4921b27bf526d9f6050ab90f9267a1f9e5c66`

The third published piece, the onnxruntime-web engine `.wasm`, is NOT
stored here: it comes from the exact version pinned in
`web/package.json` (installed by the publish workflow), so the engine
can never drift from the app code that loads it.

## Licence and base model

Base model: `cross-encoder/ms-marco-TinyBERT-L2-v2`, licensed
Apache-2.0. This file is a fine-tuned, int8-quantized derivative of
that base, redistributed under the same Apache-2.0 licence.

## Training note (v2, 2026-12-11)

V2 recipe (v3-synth-strict-lr2e5): clean question/page pairs from JEE
Guru's own notes and PYQ bank + English synthetic questions + strict
hard negatives (only wrong pages both earlier models already ranked
below the right page), slow learning rate, 192-token cap, int8.
No Hinglish training data. Training data itself is not in this repo.

Ship ONLY with the Candidate A first search (cleaned any-word+prefix
keyword list deep-200 merged with the LSA meaning list deep-200 at
half weight, RRF k=60), re-ordering its top 30. Measured on 118
held-out questions: Hit@5 62/118, English-only 51-52/96 (all three
training seeds scored 62; v1 in the same run 57/118, English 48/96).
On the old pool-20 first search v2 measured WORSE than v1
(55/118 vs 58/118) — never pair it with that pool. 118 questions is
small (±1-2 is noise); most gold pages are found by Candidate A
(98/118 in top-30) but still sit below top-5, so ordering quality
is the open problem. Also published at
https://huggingface.co/Suyashprabhuu/gururank-tiny
