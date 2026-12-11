# GuruRank Tiny v6 — on-device rerank model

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
  sha256 `85d806304549050b00b5c17147bde6d9c4cc63bc7293b5f6b999437fa256c595`
- `tokenizer.json` — 711,396 bytes, WordPiece tokenizer (unchanged
  since v1).
  sha256 `d241a60d5e8f04cc1b2b3e9ef7a4921b27bf526d9f6050ab90f9267a1f9e5c66`

Together 5.20 MB, far under the 20 MB cap. The third published piece,
the onnxruntime-web engine `.wasm`, is NOT stored here: it comes from
the exact version pinned in `web/package.json` (installed by the
publish workflow), so the engine can never drift from the app code
that loads it.

## Licence and base model

Base model: `cross-encoder/ms-marco-TinyBERT-L2-v2`, licensed
Apache-2.0. This file is a fine-tuned, int8-quantized derivative of
that base, redistributed under the same Apache-2.0 licence.

## Training note (v6, 2026-12-11)

V6 recipe (v6-llmonly-maths-lr2e5-seed7): the v5 recipe (clean
question/page pairs + strict mined pairs + LLM-written pairs, 20,052)
plus whole-Maths training — all 41 Maths chapters, 2,286 pages,
5,257 pairs; 25,309 pairs total. Pairwise ranking loss, learning
rate 2e-5, 3 epochs, 192-token cap, int8. English only, no Hinglish
training data. Training data itself is not in this repo.

Runs on the Candidate A first search (cleaned any-word+prefix keyword
list deep-200 merged with the LSA meaning list deep-200 at half
weight, RRF k=60), re-ordering its top 30, same fusion as before
(z-score + 0.5 rank term). Fresh held-out test, 1,000 new questions,
4 jobs, same run: Hit@5 **792/1000** (notes 195/200, teacher
184/200, similar PYQ 241/300, sheet topic 172/300) vs v5 seed 7
780, v5 778, v1 776, v3 711. The +12 gap passed a pre-written
10-question noise rule; resampling puts the true gap at +5 to +20
(95%). No job or subject fell. Honest limits: one fresh set, one
seed; Maths gold pages were training pages with different questions
(question-level held-out); sheet topic is capped by first search
(right sheet in pool for only 45/100 Maths questions; v1 still leads
that job 174 vs 172). Also published at
https://huggingface.co/Suyashprabhuu/gururank-tiny
