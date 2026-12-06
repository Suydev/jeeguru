# PYQ papers — CI-indexed

Drop JEE Main / Advanced question-paper PDFs into `jee-main/` or `jee-adv/`
(subfolders are fine — indexing is recursive). Pushing anything under
`papers/` runs the "Index JEE PYQ papers" workflow
(`.github/workflows/index.yml`), which resumes the index build in
`data/index.db`, rebuilds the hybrid semantic vectors (the repo
`config.json` sets `hybrid_retrieval: true` for builds), and commits the
updated index back to the same branch.

Production (Vercel) bundles the committed `data/index.db` at deploy time,
so the index commit produced by that workflow is what ships. The notes
corpus under `notes/` was indexed into the same database the same way.
