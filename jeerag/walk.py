"""Structured Interactive Solution walks.

The walk is a *second pass over evidence already retrieved for an answer*:
same passages, same diagrams, re-expressed as an ordered list of teaching
steps the frontend reveals one at a time.

Honest rules enforced here, not left to the model:
    * a step with no statement is dropped, never padded;
    * a diagram is attached only when the model names a file+page that is
      actually in the retrieved diagram set — a wrong figure is worse than none;
    * evidence chips come from (file, p.N) pairs that exist in the passages;
    * a checkpoint MCQ survives only with >= 2 options and a valid key;
    * when the model stops early the walk is returned truncated and says so.
"""

from __future__ import annotations

import collections
import hashlib
import json
import re
import threading
import time

from . import config, retrieve

WALK_CACHE_TTL = 86400
WALK_CACHE_MAX = 60
_walk_cache: collections.OrderedDict = collections.OrderedDict()
_walk_lock = threading.Lock()

MAX_STEPS = 8
MAX_SUGGESTIONS = 3

WALK_SYSTEM_PROMPT = (
    "You are a JEE tutor turning a solution you already wrote into a guided, "
    "step-by-step walk through the student's own scanned notes.\n"
    "Return ONE JSON object and nothing else — no prose, no markdown fence.\n"
    "Shape:\n"
    '\"totalSteps\":5,'
    '\"steps\":[{\"id\":\"s1\",\"statement\":\"...\",\"statementHi\":\"...\",'
    '\"equations\":[\"TeX\"],\"annotation\":\"...\",'
    '\"diagram\":{\"file\":\"X.pdf\",\"page\":12,\"caption\":\"...\"}}],'
    '\"insight\":\"...\",\"insightHi\":\"...\",'
    '\"stuckSuggestions\":[\"...\",\"...\",\"...\"],'
    '\"stuckBranches\":{\"<exact suggestion text>\":{\"body\":\"...\",\"bodyHi\":\"...\"}},'
    '\"mcq\":{\"afterStepId\":\"s3\",\"step\":{\"prompt\":\"...\",'
    '\"options\":[\"...\",\"...\",\"...\",\"...\"],\"correctIndex\":1,'
    '\"explanation\":\"...\"}}}\n'
    "Rules:\n"
    "- 3 to 8 steps. One idea per step, concept before algebra, tutor voice, "
    "second person, at most three sentences per statement.\n"
    "- statement may contain $...$ and $$...$$ maths. equations holds raw TeX "
    "WITHOUT dollar signs, one display equation per entry; [] when the step is "
    "purely verbal.\n"
    "- statementHi / insightHi / bodyHi are Hinglish (Roman script, Hindi "
    "sentence shape, English technical terms). Omit a *Hi field rather than "
    "writing a weak translation.\n"
    "- annotation is a short margin note explaining the line it sits on. Omit "
    "when there is nothing to add.\n"
    "- diagram: ONLY a file and page from the DIAGRAMS list given to you. If no "
    "listed figure genuinely fits the step, omit diagram entirely. Never invent "
    "a file, a page or a URL.\n"
    "- Cite your pages inside statement text as (filename, p.N), exactly as in "
    "the excerpts.\n"
    "- insight is one sentence: the idea that makes this question's type "
    "recognisable next time.\n"
    "- stuckSuggestions: exactly 3 short questions a stuck student would ask "
    "about THIS solution. stuckBranches answers each one more simply, keyed by "
    "the suggestion's exact text.\n"
    "- mcq is optional: include it only when there is a genuine decision point. "
    "correctIndex is 0-based.\n"
)


def _cache_key(question: str, answer: str, kind) -> str:
    norm = re.sub(r"\s+", " ", f"{question}\x00{answer}".strip().lower())
    return hashlib.sha256(f"{kind or ''}\x00{norm}".encode()).hexdigest()


def cache_get(key: str):
    with _walk_lock:
        hit = _walk_cache.get(key)
        if not hit:
            return None
        ts, payload = hit
        if time.time() - ts > WALK_CACHE_TTL:
            _walk_cache.pop(key, None)
            return None
        _walk_cache.move_to_end(key)
        return payload


def cache_put(key: str, payload: dict) -> None:
    with _walk_lock:
        _walk_cache[key] = (time.time(), payload)
        while len(_walk_cache) > WALK_CACHE_MAX:
            _walk_cache.popitem(last=False)


def build_walk_messages(question: str, answer: str, passages, diagrams,
                        cfg: dict) -> list[dict]:
    """Prompt the walk pass with the evidence the answer already used."""
    excerpts = "\n\n---\n\n".join(
        f"[{p['file']} | p.{p['page']}]\n{str(p.get('text', ''))[:1200]}"
        for p in passages)
    diag_lines = "\n".join(
        f"{d['file']} p.{d['page']}" for d in diagrams) or "(none)"
    system = (str(cfg.get("llm_walk_prompt") or "").strip()
              or WALK_SYSTEM_PROMPT)
    user = (
        f"QUESTION: {question}\n\n"
        f"THE ANSWER YOU ALREADY WROTE:\n{answer[:6000]}\n\n"
        f"NOTES EXCERPTS:\n{excerpts}\n\n"
        f"DIAGRAMS AVAILABLE (file and page only — nothing else exists):\n"
        f"{diag_lines}\n\n"
        "Produce the walk JSON now. The steps must agree with the answer "
        "above: same method, same final result."
    )
    return [{"role": "system", "content": system},
            {"role": "user", "content": user}]


_JSON_SPAN = re.compile(r"\{.*\}", re.S)


def _loads(raw: str):
    """Parse the model's JSON, tolerating a fence or stray prose around it."""
    if not raw:
        return None
    text = raw.strip()
    if text.startswith("```"):
        text = re.sub(r"^```[a-zA-Z]*\s*", "", text)
        text = re.sub(r"\s*```$", "", text)
    try:
        return json.loads(text)
    except Exception:
        pass
    m = _JSON_SPAN.search(text)
    if not m:
        return None
    try:
        return json.loads(m.group(0))
    except Exception:
        return None


def _s(v):
    return v.strip() if isinstance(v, str) and v.strip() else None


def _slist(v, limit=12):
    if not isinstance(v, list):
        return []
    return [x.strip() for x in v
            if isinstance(x, str) and x.strip()][:limit]


_CITE_RE = re.compile(r"\(([^()]+\.pdf)\s*,\s*p\.\s*(\d{1,4})\)", re.I)


def _diagram_index(diagrams) -> dict:
    out = {}
    for d in diagrams or []:
        try:
            out[(str(d["file"]), int(d["page"]))] = d
        except (KeyError, TypeError, ValueError):
            continue
    return out


def _pick_diagram(raw, index: dict):
    """Resolve a model-named figure to a real URL, or return None."""
    if not isinstance(raw, dict):
        return None
    file = _s(raw.get("file"))
    page = raw.get("page")
    try:
        page = int(page)
    except (TypeError, ValueError):
        return None
    hit = index.get((file, page))
    if not hit:
        return None
    out = {"src": hit["url"]}
    caption = _s(raw.get("caption")) or _s(hit.get("caption"))
    if caption:
        out["caption"] = caption
    return out


def _clean_steps(raw, diag_index: dict):
    steps, cited = [], []
    if not isinstance(raw, list):
        return steps, cited
    for i, item in enumerate(raw[:MAX_STEPS]):
        if not isinstance(item, dict):
            continue
        statement = _s(item.get("statement"))
        if not statement:
            continue
        step = {
            "id": _s(item.get("id")) or f"s{i + 1}",
            "statement": statement,
            "equations": _slist(item.get("equations"), limit=4),
        }
        for key, src in (("statementHi", "statementHi"),
                         ("annotation", "annotation"),
                         ("annotationHi", "annotationHi")):
            val = _s(item.get(src))
            if val:
                step[key] = val
        diagram = _pick_diagram(item.get("diagram"), diag_index)
        if diagram:
            step["diagram"] = diagram
        steps.append(step)
        for file, page in _CITE_RE.findall(statement):
            cited.append((file.strip(), int(page)))
    return steps, cited


def _evidence(cited, passages):
    """Chips for pages that are really in the retrieved set, in step order."""
    real = {(str(p["file"]), int(p["page"])) for p in passages
            if p.get("file") is not None and p.get("page") is not None}
    seen, out = set(), []
    for pair in cited:
        if pair in real and pair not in seen:
            seen.add(pair)
            out.append({"file": pair[0], "page": pair[1]})
    if out:
        return out
    # The model cited nothing parseable: fall back to the pages the answer
    # was actually built from, deduplicated, in retrieval order.
    for p in passages:
        pair = (str(p["file"]), int(p["page"]))
        if pair in seen:
            continue
        seen.add(pair)
        out.append({"file": pair[0], "page": pair[1]})
    return out[:6]


def _mcq(raw, step_ids):
    if not isinstance(raw, dict):
        return None
    after = _s(raw.get("afterStepId"))
    step = raw.get("step")
    if after not in step_ids or not isinstance(step, dict):
        return None
    prompt = _s(step.get("prompt"))
    options = _slist(step.get("options"), limit=5)
    try:
        correct = int(step.get("correctIndex"))
    except (TypeError, ValueError):
        return None
    if not prompt or len(options) < 2 or not 0 <= correct < len(options):
        return None
    out = {"id": f"{after}-check", "prompt": prompt,
           "options": options, "correctIndex": correct}
    hi = _slist(step.get("optionsHi"), limit=5)
    if len(hi) == len(options):
        out["optionsHi"] = hi
    for key in ("promptHi", "explanation", "explanationHi"):
        val = _s(step.get(key))
        if val:
            out[key] = val
    return {"afterStepId": after, "step": out}


def _branches(raw, suggestions):
    if not isinstance(raw, dict):
        return {}
    out = {}
    for key in suggestions:
        item = raw.get(key)
        if not isinstance(item, dict):
            continue
        body = _s(item.get("body"))
        if not body:
            continue
        branch = {"body": body}
        for field in ("bodyHi", "title", "titleHi"):
            val = _s(item.get(field))
            if val:
                branch[field] = val
        out[key] = branch
    return out


def normalise_walk(raw, question: str, passages, diagrams,
                    walk_id: str) -> dict:
    """Model output -> the contract the frontend parses. Raises on no steps."""
    data = raw if isinstance(raw, dict) else {}
    steps, cited = _clean_steps(data.get("steps"), _diagram_index(diagrams))
    if not steps:
        raise ValueError("no usable steps")

    suggestions = _slist(data.get("stuckSuggestions"), limit=MAX_SUGGESTIONS)
    step_ids = {s["id"] for s in steps}

    walk = {
        "walkId": walk_id,
        "question": question,
        "steps": steps,
        "insight": _s(data.get("insight")) or "",
        "evidence": _evidence(cited, passages),
        "stuckSuggestions": suggestions,
    }
    insight_hi = _s(data.get("insightHi"))
    if insight_hi:
        walk["insightHi"] = insight_hi
    branches = _branches(data.get("stuckBranches"), suggestions)
    if branches:
        walk["stuckBranches"] = branches
    mcq = _mcq(data.get("mcq"), step_ids)
    if mcq:
        walk["mcq"] = mcq
    return walk


def generate_walk(question: str, answer: str, passages, diagrams,
                    kind=None, cfg: dict | None = None) -> dict:
    """Build one walk. Raises RuntimeError with a student-facing message."""
    cfg = cfg or config.load()
    key = _cache_key(question, answer, kind)
    hit = cache_get(key)
    if hit:
        return hit

    from . import llm
    if not llm.configured(cfg):
        raise RuntimeError("no_llm")

    messages = build_walk_messages(question, answer, passages, diagrams, cfg)
    try:
        raw = llm.complete(messages, cfg=cfg, max_tokens=_walk_tokens(cfg))
    except Exception:
        raise RuntimeError("The walk could not be generated this time.")

    parsed = _loads(raw)
    if parsed is None:
        raise RuntimeError("The walk came back in a form jeerag could not read.")

    try:
        walk = normalise_walk(parsed, question, passages, diagrams, key[:16])
    except ValueError:
        raise RuntimeError("No usable steps were generated for this question.")

    # The model promised a count and delivered fewer: say so, keep the rest.
    promised = parsed.get("totalSteps")
    try:
        promised = int(promised)
    except (TypeError, ValueError):
        promised = None
    if promised and promised > len(walk["steps"]):
        walk["truncated"] = True
        walk["expectedSteps"] = promised
        walk["truncatedMessage"] = (
            "The walk stopped before the last step was written."
        )

    cache_put(key, walk)
    return walk


def _walk_tokens(cfg: dict):
    try:
        return int(cfg.get("llm_walk_max_tokens") or cfg.get("llm_max_tokens") or 4096)
    except (TypeError, ValueError):
        return 4096


def walk_for_request(body: dict, cfg: dict | None = None) -> dict:
    """Entry point for the HTTP route. Retrieves only if no passages given."""
    cfg = cfg or config.load()
    question = str(body.get("question") or "").strip()
    answer = str(body.get("answer") or "").strip()
    if not question:
        raise ValueError("question is required")
    if not answer:
        raise ValueError("answer is required")

    scope = body.get("scope")
    kind = {"notes": "notes", "notes-pyq": None}.get(scope, None)

    passages = body.get("passages")
    if isinstance(passages, list) and passages:
        passages = [p for p in passages
                    if isinstance(p, dict) and p.get("file") and p.get("page")]
        diagrams = retrieve.diagrams_for(passages)
    else:
        passages = retrieve.search(question, k=int(cfg.get("top_k", 8)),
                                   kind=kind)
        diagrams = retrieve.diagrams_for(passages)

    if not passages:
        raise RuntimeError(
            "Your notes have no pages matching this question, so there is "
            "nothing to walk through.")

    return generate_walk(question, answer, passages, diagrams,
                         kind=kind, cfg=cfg)
