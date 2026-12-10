# GuruRank Tiny — on-device rerank model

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
  sha256 `852906bd17c2f7ddeba11db27654722bef73f4d8ef11ed168e15ac0b41394bd6`
- `tokenizer.json` — 711,649 bytes, WordPiece tokenizer.
  sha256 `1df3266d8f29dd3afdf73a9ee31322104ff93f8575a6bae998be07284b792e89`

The third published piece, the onnxruntime-web engine `.wasm`, is NOT
stored here: it comes from the exact version pinned in
`web/package.json` (installed by the publish workflow), so the engine
can never drift from the app code that loads it.

## Licence and base model

Base model: `cross-encoder/ms-marco-TinyBERT-L2-v2`, licensed
Apache-2.0. This file is a fine-tuned, int8-quantized derivative of
that base, redistributed under the same Apache-2.0 licence.

## Training note (2026-12-11)

Fine-tuned on 11,314 question/passage pairs built from JEE Guru's own
notes and PYQ bank (right page vs wrong page, pairwise ranking loss
plus a small classification loss; 3 epochs, 192-token cap, best epoch
kept; 800 held-out pairs for checking, 76.8% pair accuracy after
training vs 72.1% before). Measured in the app search pool (118
questions, top-20): Hit@5 57/118 and MRR@10 0.341 with GuruRank vs
49/118 and 0.246 for hybrid search alone. Training data itself is not
in this repo.
