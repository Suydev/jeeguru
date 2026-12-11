# RAG study note — Short by Nem Blagojevic (2026-12-11)

Source: https://youtube.com/shorts/f81lWUjfbgY — "don't get a masters
degree pt. 3 #ai #claude", Nem Blagojevic (@nemblagojevic), 35s,
uploaded 2026-12-10. On-screen title: "PART 3: RAG — search your own
data, put a model on top". Studied 2026-12-11 on Suyash's order:
full transcript (Whisper, no captions on the Short) + frames every 2s
in the local youtube/research/rag-short-f81lWUjfbgY evidence folder.

## What the video actually teaches (easy words)

It is not a new RAG system. It is a 35-second reading list: "learn
RAG in this order" — four free resources, one after another.

1. **Claude's RAG cookbook** (anthropic/claude-cookbooks, free on
   GitHub). On screen: "Basic RAG + summaries + reranking — measure
   every step". Spoken: "It teaches you to build a RAG system with
   retrieval quality and measuring every step."
2. **Anthropic's Contextual Retrieval** (free to read). On screen:
   "Fewer failed retrievals, in Anthropic's tests — Contextual −49%,
   + reranking −67%". Spoken: "It'll help you cut RAG failures by up
   to 50%, and if you include reranking up to 70%."
3. **RAG Techniques** (NirDiamant/RAG_Techniques, free on GitHub).
   On screen: "Every trick for better retrieval, each in its own
   notebook".
4. **Ragas: context recall** (Ragas docs, free). Spoken: "It'll tell
   you if the retrieval actually found what the question was looking
   for."

End card: comment "links" for his study guide. That is the whole
video — a funnel to a study guide, with four genuinely good resources.

## The system behind the list (technical)

The four items form one standard, proven RAG ladder:

- **Basic RAG**: chunk documents, embed chunks, vector-search the
  question, put top chunks in the prompt. The cookbook's first level.
- **Summary indexing** (cookbook level 2): index a short summary of
  each chunk instead of / beside the raw chunk, so matching is
  against clean meaning, not noisy detail.
- **Reranking** (cookbook level 3): retrieve wide (top 20–150), then
  a cross-encoder reads question+chunk together and keeps the best
  few. Recall first, precision second.
- **Contextual Retrieval** (Anthropic, Sep 2024): before indexing,
  a cheap model writes 50–100 tokens situating each chunk inside its
  document ("this chunk is from chapter X, about Y, the 'it' refers
  to Z") and that context is prepended to the chunk for BOTH the
  embedding index (Contextual Embeddings) and the keyword index
  (Contextual BM25). Results merge (reciprocal rank fusion), then
  rerank. Measured on Anthropic's corpora, top-20 retrieval failure
  rate: 5.7% baseline → 3.7% contextual embeddings (−35%) → 2.9%
  + contextual BM25 (−49%) → 1.9% + reranking (−67%). Note the
  video's "up to 50% / 70%" rounds 49/67 up, and these are
  retrieval-failure reductions at top-20, not answer-accuracy gains.
- **RAG_Techniques**: 42+ runnable notebooks (query transforms,
  HyDE/HyPE, semantic/proposition chunking, fusion, GraphRAG,
  RAPTOR, Self-RAG, CRAG, evaluation…). A menu, not a method.
- **Ragas context recall**: evaluation metric. Split a reference
  answer into claims; score = claims supported by retrieved context
  ÷ total claims. Needs a reference answer (or reference chunk IDs
  for the exact, non-LLM variant). It answers "did search find
  everything the answer needed?" — the failure a reranker cannot fix.

Novel vs standard: nothing here is new in 2026. Contextual Retrieval
was the one real idea (2024) and is now standard practice. The
video's value is the ORDER: build basic → measure → contextualise →
rerank → evaluate recall. Evidence in the video itself: none — it
borrows Anthropic's published numbers, shown correctly on screen
(−49%/−67%), rounded up in speech.

## Against JEE Guru's current retrieval

Ours today: SQLite FTS5 keyword + corpus-trained meaning
fingerprints (LSA) fused, GuruRank Tiny cross-encoder reranker in
the browser (792/1000 held-out), first-stage recall is the known
next lever. `jeeguru/contextual_retrieval.py` already exists as a
measured alternative (see `docs/knowledge/retrieval.md`).

Verdict — adopt / already have / skip:

- **Already have**: hybrid keyword+meaning search (≈ embeddings+BM25
  role), reranking (GuruRank Tiny is exactly the cross-encoder
  stage), measure-every-step discipline (held-out evals, dummy
  loops). The video's ladder is mostly our ladder.
- **Adopt next, measured**: contextual chunk preambles. Our notes
  chunks are exactly the failure case Anthropic describes — a page
  fragment where "this force" or a formula has no chapter/topic
  anchor. We already store chapter/page/topic tags; a deterministic
  preamble built from those tags (subject › chapter › topic › page)
  prepended before FTS5/LSA indexing is the free, no-model version.
  A model-written 50–100 token situating line per chunk is the
  stronger version, one-time offline cost, index-size cost on
  device. Either way: adopt only on a measured win on the question
  set, per the standing retrieval rule. This attacks first-stage
  recall, our named next lever.
- **Adopt the metric idea, not the library**: Ragas context recall
  as a concept — for eval questions with known gold passages (we
  have PYQ→notes ties), ID-based recall@k is exact and free, no LLM
  judge needed. Claim-based LLM recall only where gold IDs do not
  exist. Do not add the Ragas dependency for this.
- **Skip**: summary indexing as a separate index (Concept Sheets
  already are our summary layer, dummy-tested); GraphRAG/RAPTOR/
  Self-RAG/CRAG notebooks (heavy, server-shaped, against
  browser-first + free-tier headroom); HyDE at query time (a model
  call before search hurts latency/cost; our agent already rewrites
  queries when it chooses tools).

One-line verdict: good reading list, no new system; the one lever
worth pulling is contextual preambles on notes chunks, measured
against recall@k before anything ships.

## Links

- Short: https://youtube.com/shorts/f81lWUjfbgY
- Claude Cookbooks: https://github.com/anthropics/claude-cookbooks
- Contextual Retrieval: https://www.anthropic.com/research/contextual-retrieval
- RAG Techniques: https://github.com/NirDiamant/RAG_Techniques
- Ragas context recall: https://docs.ragas.io/en/v0.3.8/concepts/metrics/available_metrics/context_recall/
