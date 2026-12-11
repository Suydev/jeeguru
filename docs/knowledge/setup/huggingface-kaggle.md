# Hugging Face + Kaggle — model publish and training setup

Last updated: 2026-12-11. Owner: Suyash.

Easy words: **Kaggle** is the free graphics-card (GPU) workshop where
our small model GuruRank Tiny is trained. **Hugging Face** is the
public shelf where the finished model is published. Neither serves
students live: the app downloads the model once and runs it in the
student phone's RAM (memory) on the CPU. Secret values are never
written here — only names and where a fresh one comes from.

## Accounts (exact)

- Hugging Face account: `Suyashprabhuu`. Published model:
  https://huggingface.co/Suyashprabhuu/gururank-tiny (public,
  Apache-2.0, base `cross-encoder/ms-marco-TinyBERT-L2-v2`).
- Kaggle account: `suyashprabhu1`. Training data (private, never
  public): dataset `suyashprabhu1/jeeguru-gururank-v1-pairs`.
  Training runs as private GPU kernels (notebooks run in batch).
- Both tokens live only in Muse's secure connector store
  (`custom.huggingface`, `custom.kaggle`). An agent with account
  access creates fresh tokens in each site's settings (Hugging Face:
  Settings → Access Tokens, write scope; Kaggle: Settings → API →
  Create New Token) and connects them through the secure flow.
  Tokens never go in chat, code, docs, env files or logs.

## Env names (names only, never values)

- `HF_TOKEN` — Hugging Face write token, if a script outside the
  connector ever needs one. The connector route needs no env var.
- `KAGGLE_USERNAME`, `KAGGLE_KEY` — Kaggle API pair, same rule.
- The app itself needs NO Hugging Face/Kaggle env vars in Vercel:
  students never call these services. The model file ships with the
  app data pieces; Hugging Face is the public copy/proof shelf.

## Kaggle training — exact steps

1. Prepare training pairs locally (question/heading → right page +
   hard wrong pages; author name and YouTube links stripped;
   English only for GuruRank). Keep pairs private.
2. Upload pairs as a **private** Kaggle dataset
   (`suyashprabhu1/jeeguru-gururank-v1-pairs` shape: one folder of
   pair files + a dataset-metadata file naming title/id/private).
   New version = same dataset id, new files; never make it public —
   it is built from the notes.
3. Write the training script: load pairs from the dataset mount,
   fine-tune the tiny base model, export ONNX + tokenizer, write
   model + metrics to the kernel working folder (those become the
   downloadable outputs). Install any missing package inside the
   kernel (onnxruntime was missing once — install it in-script).
4. Push the kernel through the REST helper (official Kaggle CLI
   cannot authenticate through our connector — REST only):
   `kaggle_kernel.py push --slug <slug> --script <file>` with GPU
   on, private, dataset attached as a data source. First push may
   use `me/<slug>`; capture the returned full ref
   (`suyashprabhu1/<slug>`) and use ONLY that for later versions —
   `me/<slug>` again fails 409 "title already in use".
5. Always check the response body `hasError`/`error`, not just the
   HTTP status: Kaggle reports failures in-band with HTTP 200
   (example: bare slug → "Invalid slug"; GPU cap →
   "Maximum batch GPU session count of 2 reached").
6. Poll status with the real username
   (`kaggle_kernel.py status --user suyashprabhu1 --slug <slug>`):
   `queued → running → complete/error`. `userName=me` is denied.
   Queue waits vary (minutes to ~half an hour seen); patience, no
   duplicate pushes — a second push eats the second GPU slot.
7. Download outputs (`kaggle_kernel.py output ... --out <dir>`):
   model files + log. Verify metrics locally on the held-out eval
   before believing any improvement; never claim a score not
   measured on the eval set.
8. Kaggle is batch only — never live serving, never student data,
   never secrets in a kernel. There is no API to list live sessions
   or cancel one; cancel only in the Kaggle web UI session window.
   Kernel delete via API is unverified — use the web UI.

## Hugging Face publish — exact steps

1. Build the package folder locally: `README.md` (model card: easy
   words, honest measured eval, training-data description WITHOUT
   notes text or author name, licence + base-model attribution,
   browser ONNX usage), `config.json`, `tokenizer.json`,
   `onnx/model_quantized.onnx`.
2. Clean check before publish: no secrets, no student data, no
   notes text, no author name/YouTube links anywhere in the folder.
3. Prove access: `hf.py whoami` → account `Suyashprabhuu`.
4. Create repo if new: `hf.py create-repo gururank-tiny`
   (409 = already exists; verify instead of recreating).
5. Publish: `hf.py publish Suyashprabhuu/gururank-tiny <folder>` —
   small files ride the commit, the `.onnx` goes through Git LFS
   (large-file route). Commit status must be 200.
6. Verify live: `hf.py verify Suyashprabhuu/gururank-tiny` (public,
   file list, licence) AND open the model page to see the README
   render. Then wire the same model file into the app data pieces
   (browser-search page) — Hugging Face publish alone does not put
   the model in students' phones.
7. New model version: re-run eval, update the card numbers to the
   newly measured ones, publish over the same repo, re-verify.
   Never publish a version that measured worse as "better".

## Verify checklist

- Kaggle: dataset private; kernel complete; outputs downloaded;
  eval re-measured locally; log kept with the training report.
- Hugging Face: whoami correct; repo public; files complete;
  README renders; licence Apache-2.0 with base attribution;
  clean check passed.
- App: model piece in data manifest, checksum verified, lazy
  download on device, RAM/CPU worker run, silent fallback to plain
  search on weak devices (see `docs/knowledge/browser-search.md`).

## Common failures

- Kaggle 409 on re-push → used `me/<slug>` for an existing kernel;
  push with full `suyashprabhu1/<slug>` ref.
- Kaggle HTTP 200 but nothing ran → in-band `hasError`; read the
  `error` text (GPU cap of 2 batch sessions is the usual one —
  wait or cancel in web UI, do not spam pushes).
- Kaggle status 403 → username wrong (`me`); use `suyashprabhu1`.
- Kaggle CLI "Authentication required" → expected through our
  connector; use the REST helper, do not fight the CLI.
- Hugging Face 401/403 → token missing/read-only; reconnect with a
  write-scope token through the secure flow.
- Hugging Face 409 on create → repo exists; verify + publish over it.
- Model page live but app unchanged → publish ≠ ship; the app data
  piece + deploy steps are separate and both required.

Strict rule: after every training/publish/setup change, rewrite the
relevant paragraph here in the same change — never append a log.
No changing numbers in this page; measured scores live in the
training/eval reports and the model card, checked before quoting.
