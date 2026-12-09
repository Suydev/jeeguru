"""Config for jeerag: env vars override config.json which overrides defaults."""
import json
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CONFIG_PATH = Path(os.environ.get("JEERAG_CONFIG", ROOT / "config.json"))
DEFAULTS = {
    "notes_dir": "/storage/emulated/0/JEE/Ambarish notes",
    "data_dir": str(ROOT / "data"),
    # Reading limits (Suyash, 2026-12-09): the teacher model has a big
    # context window, so retrieval no longer starves it. top_k is the
    # candidate pool the relevance grading judges; everything judged
    # relevant reaches the teacher at FULL text (no per-passage trim),
    # with up to diagram_limit diagrams from the selected pages.
    # Corpus facts behind the numbers: chunks run 144-2,371 chars
    # (median ~1,180), so 48 full passages ≈ 56k chars ≈ 16k tokens of
    # evidence worst case — a small share of the window.
    "top_k": 48,
    "diagram_limit": 24,
    # Chat-history compaction (context side only — the stored chat is
    # always full text; see jeerag/compaction.py). The teacher receives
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
    # Reasoning models spend output tokens thinking before any content;
    # a small cap (the old 512) can be exhausted with zero answer text.
    "llm_max_tokens": 8192,
    "llm_vision_model": "",
    # Shared Revise Concept cards live on the concept-cards branch of the
    # repo (concept_card_store.py). The GitHub token is server-side only,
    # set via the JEERAG_GITHUB_TOKEN env var; never a client value.
    "concept_cards_repo": "Suydev/jeerag",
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
    as ``JEERAG_HYBRID_RETRIEVAL=false`` arrives as the non-empty string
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
                "history_sent_max_chars")
    for key in cfg:
        env = os.environ.get("JEERAG_" + key.upper())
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
