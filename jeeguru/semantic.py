"""Corpus-trained semantic signal for hybrid retrieval.

The hard constraints for jeeguru retrieval are: no paid APIs, no GPU, and no
network calls at query time. There is no guaranteed free embedding model
available at index-build time either, so this module does NOT call any
embedding provider. Instead it builds a dependency-light semantic signal
from the corpus itself:

    TF-IDF chunk-term matrix -> randomized truncated SVD (LSA) -> float16
    vectors stored inside index.db.

Quality trade-off, stated plainly: LSA captures co-occurrence structure of
the student's own notes, so it can map a paraphrase onto the page whose
vocabulary clusters with that paraphrase. It is weaker than a trained
sentence-embedding model at true meaning, but it is honest about its
provenance, it needs only NumPy (already a dependency), and per-query cost
is one exact cosine scan over the stored vectors.

Storage:

    semantic_model(key TEXT PRIMARY KEY, value BLOB)
        vocab        JSON list of terms (column order of the term matrix)
        idf          float32 array, len(vocab)
        components   float32 array, shape (len(vocab), dim)
        dim          JSON int
        version      JSON int
    semantic_vectors(rowid INTEGER PRIMARY KEY, vec BLOB)
        rowid is the FTS5 chunks rowid; vec is a float16 unit vector.

At 5,727 chunks x 64 dims that is ~0.70 MiB of chunk vectors plus ~0.5 MiB
for the model at a 4,096-term vocabulary.
"""
from __future__ import annotations

import json
import math
import re
import sqlite3
from collections import Counter

import numpy as np

SEMANTIC_VERSION = 1
DEFAULT_DIM = 64
DEFAULT_MAX_VOCAB = 4096

_TOKEN_RE = re.compile(r"[A-Za-z0-9_\-\u0080-\u024F]+(?:\.\d+)?")
_STOP = frozenset({
    "what", "is", "the", "a", "an", "of", "in", "on", "how", "does", "do",
    "explain", "tell", "me", "and", "to", "for", "with", "why", "when",
    "find", "derive", "prove", "can", "you", "at", "by", "it", "its",
    "this", "that", "be", "are", "as", "from", "not", "or", "if", "so",
})


def tokens(text: str) -> list[str]:
    """Lower-cased content tokens. Shared by build and query so the two
    sides never disagree about tokenisation."""
    return [t.casefold() for t in _TOKEN_RE.findall(text or "")
            if len(t) > 1 and t.casefold() not in _STOP]


# ---------------------------------------------------------------------------
# Schema
# ---------------------------------------------------------------------------

def ensure_schema(con: sqlite3.Connection) -> None:
    con.executescript("""
    CREATE TABLE IF NOT EXISTS semantic_model(key TEXT PRIMARY KEY, value BLOB);
    CREATE TABLE IF NOT EXISTS semantic_vectors(
        rowid INTEGER PRIMARY KEY, vec BLOB NOT NULL);
    """)


def has_vectors(con: sqlite3.Connection) -> bool:
    """True only when a model AND at least one vector are present.

    An index built before this round has neither table; an index built with
    the knob off has neither; an index whose build was interrupted may have
    the tables but no rows. All three must read as "no vectors" so the
    lexical path is untouched.
    """
    try:
        names = {r[0] for r in con.execute(
            "SELECT name FROM sqlite_master WHERE type='table'")}
        if "semantic_model" not in names or "semantic_vectors" not in names:
            return False
        if con.execute("SELECT 1 FROM semantic_model WHERE key='components' "
                       "LIMIT 1").fetchone() is None:
            return False
        return con.execute("SELECT 1 FROM semantic_vectors LIMIT 1"
                           ).fetchone() is not None
    except sqlite3.Error:
        return False


# ---------------------------------------------------------------------------
# Build (index time)
# ---------------------------------------------------------------------------

def _randomized_svd(x: np.ndarray, dim: int, oversample: int = 16,
                    n_iter: int = 4, seed: int = 0) -> np.ndarray:
    """Right singular vectors of ``x`` (docs x terms), shape (terms, dim).

    Halko-Martinsson-Tropp randomized range finder with power iterations.
    Deterministic for a fixed seed, so a rebuild is reproducible.
    """
    n_docs, n_terms = x.shape
    k = min(dim + oversample, n_docs, n_terms)
    rng = np.random.default_rng(seed)
    omega = rng.standard_normal((n_terms, k)).astype(np.float32)
    y = x @ omega
    for _ in range(n_iter):
        y = x @ (x.T @ y)
        y, _ = np.linalg.qr(y)
    q, _ = np.linalg.qr(y)
    b = q.T @ x  # (k, terms)
    _, _, vt = np.linalg.svd(b, full_matrices=False)
    return vt[:dim].T.astype(np.float32)  # (terms, dim)


def build_vectors(con: sqlite3.Connection, dim: int = DEFAULT_DIM,
                  max_vocab: int = DEFAULT_MAX_VOCAB) -> int:
    """Compute and store LSA vectors for every row of ``chunks``.

    Returns the number of vectors written. Replaces any previous model.
    Raises ValueError when the corpus is too small to factorise.
    """
    rows = con.execute("SELECT rowid, text, topic FROM chunks").fetchall()
    if not rows:
        raise ValueError("chunks table is empty")

    docs = [Counter(tokens(f"{text or ''} {topic or ''}"))
            for _, text, topic in rows]
    df: Counter = Counter()
    for d in docs:
        df.update(d.keys())
    # Keep the most document-frequent terms, but drop terms seen in a single
    # chunk: they add dimensions and carry no co-occurrence signal.
    vocab = [t for t, _ in df.most_common()
             if df[t] >= 2 or len(docs) < 4][:max_vocab]
    if not vocab:
        raise ValueError("no shared vocabulary across chunks")
    col = {t: i for i, t in enumerate(vocab)}
    n_docs = len(docs)
    idf = np.array([math.log((1 + n_docs) / (1 + df[t])) + 1.0 for t in vocab],
                   dtype=np.float32)

    x = np.zeros((n_docs, len(vocab)), dtype=np.float32)
    for i, d in enumerate(docs):
        for t, c in d.items():
            j = col.get(t)
            if j is not None:
                x[i, j] = (1.0 + math.log(c)) * idf[j]
    norms = np.linalg.norm(x, axis=1, keepdims=True)
    norms[norms == 0] = 1.0
    x /= norms

    dim = max(2, min(dim, n_docs - 1, len(vocab) - 1))
    components = _randomized_svd(x, dim)
    chunk_vecs = x @ components  # (docs, dim)
    cn = np.linalg.norm(chunk_vecs, axis=1, keepdims=True)
    cn[cn == 0] = 1.0
    chunk_vecs = (chunk_vecs / cn).astype(np.float16)

    ensure_schema(con)
    con.execute("DELETE FROM semantic_model")
    con.execute("DELETE FROM semantic_vectors")
    con.executemany(
        "INSERT INTO semantic_model(key, value) VALUES(?, ?)",
        [("vocab", json.dumps(vocab).encode()),
         ("idf", idf.tobytes()),
         ("components", components.tobytes()),
         ("dim", json.dumps(dim).encode()),
         ("version", json.dumps(SEMANTIC_VERSION).encode())])
    con.executemany(
        "INSERT INTO semantic_vectors(rowid, vec) VALUES(?, ?)",
        [(int(rowid), chunk_vecs[i].tobytes())
         for i, (rowid, _, _) in enumerate(rows)])
    con.commit()
    return len(rows)


# ---------------------------------------------------------------------------
# Query time: scoring only
# ---------------------------------------------------------------------------

class SemanticModel:
    """In-memory view of the stored model. Loaded per call; cheap (<1 MiB)."""

    def __init__(self, vocab, idf, components, dim):
        self.col = {t: i for i, t in enumerate(vocab)}
        self.idf = idf
        self.components = components
        self.dim = dim

    @classmethod
    def load(cls, con: sqlite3.Connection) -> "SemanticModel | None":
        if not has_vectors(con):
            return None
        kv = {k: v for k, v in con.execute(
            "SELECT key, value FROM semantic_model")}
        try:
            vocab = json.loads(kv["vocab"])
            dim = int(json.loads(kv["dim"]))
            idf = np.frombuffer(kv["idf"], dtype=np.float32)
            components = np.frombuffer(
                kv["components"], dtype=np.float32).reshape(len(vocab), dim)
        except (KeyError, ValueError, TypeError):
            return None
        return cls(vocab, idf, components, dim)

    def embed_query(self, text: str) -> np.ndarray | None:
        """Unit query vector, or None when no query term is in the vocabulary
        (then there is honestly no semantic signal to score with)."""
        counts = Counter(tokens(text))
        v = np.zeros(len(self.col), dtype=np.float32)
        hit = False
        for t, c in counts.items():
            j = self.col.get(t)
            if j is not None:
                v[j] = (1.0 + math.log(c)) * self.idf[j]
                hit = True
        if not hit:
            return None
        v /= np.linalg.norm(v) or 1.0
        q = v @ self.components
        n = float(np.linalg.norm(q))
        if n == 0.0:
            return None
        return (q / n).astype(np.float32)


def semantic_scores(con: sqlite3.Connection, question: str,
                    rowids: list[int] | None = None,
                    model: SemanticModel | None = None) -> dict[int, float]:
    """Cosine similarity of the question to chunk vectors.

    Full exact scan when ``rowids`` is None (5,727 x 64 = ~366k multiply-adds
    on the real index); restricted to the given rowids otherwise. Returns
    ``{rowid: cosine}``; empty when there is no model or no query signal.
    """
    model = model or SemanticModel.load(con)
    if model is None:
        return {}
    q = model.embed_query(question)
    if q is None:
        return {}
    if rowids is None:
        rows = con.execute("SELECT rowid, vec FROM semantic_vectors").fetchall()
    elif rowids:
        marks = ",".join("?" * len(rowids))
        rows = con.execute(
            f"SELECT rowid, vec FROM semantic_vectors WHERE rowid IN ({marks})",
            tuple(int(r) for r in rowids)).fetchall()
    else:
        return {}
    if not rows:
        return {}
    ids = [int(r[0]) for r in rows]
    mat = np.frombuffer(b"".join(r[1] for r in rows),
                        dtype=np.float16).reshape(len(rows), model.dim)
    sims = mat.astype(np.float32) @ q
    return {rid: float(s) for rid, s in zip(ids, sims)}
