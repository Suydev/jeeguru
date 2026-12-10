"""Config for jeeguru: env vars override config.json which overrides defaults."""
import json
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CONFIG_PATH = Path(os.environ.get("JEEGURU_CONFIG", ROOT / "config.json"))
DEFAULTS = {
    "notes_dir": "/storage/emulated/0/JEE/Ambarish notes",
    "data_dir": str(ROOT / "data"),
    # Reading ceilings (Suyash, 2026-12-09): "keep 200 paragraphs and
    # 300 diagrams at a time" — top_k is the candidate pool the
    # relevance grading judges, diagram_limit the diagram ceiling.
    # These are CEILINGS, not quotas: jeeguru/llm/limits.py admits
    # evidence in rank order only until the ACTIVE model's own input
    # budget (its context window minus reserved output and a safety
    # margin) fills, so a small-window model admits fewer and nothing
    # ever overflows. Passages reach the teacher at FULL text (no
    # per-passage trim). Corpus facts: chunks run 144-2,371 chars
    # (median ~1,180), so 200 full passages ≈ 130k tokens worst case.
    "top_k": 200,
    "diagram_limit": 300,
    # Chat-history compaction (context side only — the stored chat is
    # always full text; see jeeguru/compaction.py). The teacher receives
    # a cached brief of the older turns plus the most recent
    # history_recent_messages messages verbatim. A brief is worth making
    # once the covered (older) turns reach history_compact_min_chars;
    # brief + recent together never exceed history_sent_max_chars.
    "history_recent_messages": 6,
    "history_compact_min_chars": 2000,
    "history_brief_max_chars": 2400,
    "history_sent_max_chars": 30000,
    "port": 8613,
    "llm_base_url": "",
    "llm_model": "",
    "llm_api_key": "",
    "llm_keys": [],
    # NO llm_max_tokens default any more: every token budget derives
    # from the active model's own limits (jeeguru/llm/limits.py —
    # provider metadata → these overrides → a stated default). The
    # tracked config.json carried 512, which reasoning models spent
    # entirely on hidden thinking, returning zero answer text. These
    # two keys only fill fields the provider's metadata does not state.
    "llm_context_tokens": "",
    "llm_max_output_tokens": "",
    "llm_vision_model": "",
    # Shared Revise Concept cards live on the concept-cards branch of the
    # repo (concept_card_store.py). The GitHub token is server-side only,
    # set via the JEEGURU_GITHUB_TOKEN env var; never a client value.
    "concept_cards_repo": "Suydev/jeeguru",
    "concept_cards_branch": "concept-cards",
    "concept_cards_github_token": "",
    "tts_voice": "en-IN-NeerjaNeural",  # Edge neural voice for Listen buttons
    "spaced_repeat": True,
    # Retrieval improvements (research-backed, arxiv:2604.01733)
    "rerank_enabled": False,           # LLM cross-encoder rerank after BM25
    "rerank_recall_pool": 50,          # candidates passed to reranker
    "rerank_top_n": 8,                 # final results after reranking
    "contextual_retrieval": False,     # prepend LLM context to chunks at query time
    "fusion_method": "rrf",            # "rrf" | "convex_combination"
    "crag_enabled": True,              # adaptive corrective retrieval
    # Hybrid retrieval (Round 4): LSA vectors computed at index-build time,
    # fused with BM25 inside retrieve.search(). Off by default so every
    # index built before Round 4 keeps today's lexical-only behaviour.
    "hybrid_retrieval": False,
    "hybrid_vector_dim": 64,
    "hybrid_vector_vocab": 4096,
    "hybrid_semantic_pool": 32,
    "hybrid_semantic_threshold_pyq": 0.55,
    # R9 relevance floors calibrated on data/index.db with hybrid enabled.
    # Covered probes keep at least one AND/fused strong match: wave optics
    # best bm25≈-12.8/sem≈0.68, friction cone≈-14.5/0.67, SHM≈-17.2/0.79.
    # Uncovered probes such as photosynthesis/French revolution/cricket had
    # empty strict-AND and only weak OR/fused bm25≈-3.5..-8.8 despite
    # overlapping cosine scores. Treat final evidence with no AND/fused strong
    # lexical support below these floors as not covered.
    "retrieval_min_bm25_strong": -9.0,
    "retrieval_min_bm25_pyq": -6.5,
    "retrieval_min_overlap_terms": 2,
}


def truthy(value) -> bool:
    """Interpret a config flag that may arrive as a JSON bool or a string.

    ``load()`` passes environment overrides through verbatim, so a flag set
    as ``JEEGURU_HYBRID_RETRIEVAL=false`` arrives as the non-empty string
    ``"false"``. Plain ``bool()`` would read that as enabled and silently
    switch on hybrid retrieval for a user who asked for it to be off.
    """
    if isinstance(value, str):
        return value.strip().casefold() in {"1", "true", "yes", "on"}
    return bool(value)


def load():
    cfg = dict(DEFAULTS)
    if CONFIG_PATH.exists():
        try:
            cfg.update(json.loads(CONFIG_PATH.read_text()))
        except Exception:
            pass
    int_keys = ("top_k", "port", "diagram_limit", "history_recent_messages",
                "history_compact_min_chars", "history_brief_max_chars",
                "history_sent_max_chars", "llm_context_tokens",
                "llm_max_output_tokens")
    for key in cfg:
        env = os.environ.get("JEEGURU_" + key.upper())
        if env:
            cfg[key] = int(env) if key in int_keys else env
    return cfg


def save(updates):
    cfg = {}
    if CONFIG_PATH.exists():
        try:
            cfg = json.loads(CONFIG_PATH.read_text())
        except Exception:
            cfg = {}
    cfg.update(updates)
    CONFIG_PATH.write_text(json.dumps(cfg, indent=2))
    return cfg
