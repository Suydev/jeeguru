# AGENTS.md — JEE Guru

Read `CLAUDE.md` first: it is the knowledge base (architecture, module
map, data shapes, teacher tools, binding rules, push/deploy discipline,
where living numbers live, yearly update). Deeper pages in
`docs/knowledge/` (index `docs/knowledge/README.md`; big-file map
`docs/knowledge/big-files.md` — read before changing any big
file/feature; setup docs `docs/knowledge/setup/README.md` — read
before touching any Supabase/Google/Vercel/Cloudflare/GitHub
setting; walk player, figure kit, retrieval, Studio harness).

Keep the KB true with little effort: run
`python3 scripts/check_knowledge_base.py` — it flags KB paths that no
longer exist and new modules the KB does not mention. Update prose only
when it flags, and never put changing numbers (counts, sizes, quotas)
into the KB — point to the living file instead.

STRICT RULE (Suyash, 2026-12-11): after every code or setup
update, update the relevant knowledge-base paragraph in the same
change (rewrite, never log-append), so docs always describe the
code and settings as they are now. Setup pages in
`docs/knowledge/setup/` must stay accurate enough to recreate
the whole system from zero with account access alone.
