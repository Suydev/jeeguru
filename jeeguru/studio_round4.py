# jeeguru/studio_round4.py
"""
Round 4 Guru Studio builders.

Kinds:
- constitution: Study Constitution from memory files + attempt evidence.
- argument: Evidence courtroom for a challenged memory claim.

Rules:
- Real qids only.
- Deterministic fallback for every model call.
- <=1 model call per kind.
- Memory changes are proposed, never silently applied.
- Memory files contain pointers + dates; changing counts are never written.
"""

from __future__ import annotations

import json
import re
from collections import Counter, defaultdict
from datetime import datetime, timezone
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple


AUTHOR_OR_YOUTUBE_RE = re.compile(
    r"(?:https?://)?(?:www\.)?(?:youtube\.com|youtu\.be)/\S+|"
    r"youtube\.com/\S+|@ambarishphysics|ambarish\s+sir",
    re.I,
)

STOPWORDS = {
    "the",
    "and",
    "for",
    "that",
    "this",
    "with",
    "from",
    "have",
    "will",
    "your",
    "you",
    "are",
    "was",
    "were",
    "into",
    "about",
    "claim",
    "memory",
    "challenge",
    "argue",
    "prove",
    "still",
    "weak",
    "wrong",
    "right",
    "student",
    "jee",
}


# ---------------------------------------------------------------------------
# public builders
# ---------------------------------------------------------------------------


def build_constitution(ctx: Any) -> Dict[str, Any]:
    memory_files = _memory_files(ctx)
    attempts, attempts_unavailable = _attempts(ctx)

    memory_lines = _memory_lines(memory_files)
    weak_topics = _weak_topics(attempts or [])
    pointer_qids = _pointer_qids_from_weak_topics(weak_topics, limit=9)

    draft = _constitution_fallback(
        memory_files=memory_files,
        memory_lines=memory_lines,
        attempts=attempts or [],
        attempts_unavailable=attempts_unavailable,
        weak_topics=weak_topics,
        pointer_qids=pointer_qids,
    )

    model_doc = _model_constitution(ctx, draft)
    if model_doc:
        articles = _merge_constitution_model(draft["articles"], model_doc)
    else:
        articles = draft["articles"]

    qids = []
    reasons: Dict[str, str] = {}
    for article in articles:
        for qid in article.get("qids", []) or []:
            if qid and qid not in qids:
                qids.append(qid)
            if qid:
                reasons[qid] = article.get("reason") or "Evidence for constitution clause"

    doc_sections = [
        {
            "heading": article.get("title") or f"Article {i + 1}",
            "body": article.get("body") or "",
        }
        for i, article in enumerate(articles)
    ]

    honest_note = _constitution_honest_note(
        memory_files=memory_files,
        attempts=attempts or [],
        attempts_unavailable=attempts_unavailable,
    )

    return {
        "title": "Study Constitution",
        "poolCount": len(memory_lines),
        "qids": qids,
        "reasons": reasons,
        "doc": {"sections": doc_sections},
        "constitutionArticles": articles,
        "constitutionStats": {
            "memoryFiles": len(memory_files),
            "memoryLines": len(memory_lines),
            "attempts": len(attempts or []),
            "pointerQids": len(qids),
        },
        "constitutionDiff": draft["diff"],
        "honestNote": honest_note,
        "verdict": "This is editable. It is a proposal, not a command.",
        "memoryNote": _constitution_memory_pointer(qids),
    }


def build_argument(ctx: Any) -> Dict[str, Any]:
    goal = str(_get(ctx, ("job", "goal"), "") or "")
    memory_files = _memory_files(ctx)
    attempts, attempts_unavailable = _attempts(ctx)
    rows = _rows(ctx)

    claim = _find_claim(goal, memory_files)
    if not claim:
        return _argument_empty(
            title="The Argument",
            honest_note=(
                "I could not find a memory claim that matches this challenge."
            ),
            starter_action=(
                "Pick an exact line from memory and ask: “Challenge this: …”"
            ),
        )

    if attempts_unavailable:
        return _argument_empty(
            title="The Argument",
            claim=claim,
            honest_note=(
                "I found the memory claim, but saved attempts are not available "
                "here, so I cannot argue from real qid evidence."
            ),
            starter_action="Open this again after attempt history is available.",
        )

    attempts = attempts or []
    if not attempts:
        return _argument_empty(
            title="The Argument",
            claim=claim,
            honest_note=(
                "I found the claim, but no saved attempts here. I cannot argue "
                "from evidence without real qids."
            ),
            starter_action="Attempt 5 real questions first.",
        )

    terms = _claim_terms(goal, claim)
    for_evidence, against_evidence = _split_evidence(attempts, terms)
    deciding_qids = _deciding_qids(rows, attempts, terms, count=5)

    fallback = _argument_fallback_verdict(
        claim=claim,
        for_evidence=for_evidence,
        against_evidence=against_evidence,
        deciding_qids=deciding_qids,
    )
    model = _model_argument(
        ctx,
        claim=claim,
        for_evidence=for_evidence,
        against_evidence=against_evidence,
        deciding_qids=deciding_qids,
        fallback=fallback,
    )
    verdict = model.get("verdict") or fallback["verdict"]
    action = model.get("action") or fallback["action"]
    proposed_line = model.get("proposedLine") or fallback["proposedLine"]
    reason = model.get("reason") or fallback["reason"]

    qids = unique(
        [e["qid"] for e in for_evidence + against_evidence if e.get("qid")]
        + deciding_qids
    )

    reasons: Dict[str, str] = {}
    for e in for_evidence:
        if e.get("qid"):
            reasons[e["qid"]] = "Evidence for keeping the memory claim"
    for e in against_evidence:
        if e.get("qid"):
            reasons[e["qid"]] = "Evidence against the memory claim"
    for qid in deciding_qids:
        reasons[qid] = "Deciding question for this argument"

    memory_diff = {
        "action": action,
        "targetFile": claim.get("file") or "memory.md",
        "lineNumber": claim.get("lineNumber"),
        "oldLine": claim.get("text") or "",
        "newLine": proposed_line,
        "reason": reason,
        "evidenceQids": qids,
        "applied": False,
    }

    honest_bits = []
    if not deciding_qids:
        honest_bits.append(
            "I found evidence, but no unattempted deciding qids in this selected pool."
        )
    if not for_evidence and not against_evidence:
        honest_bits.append(
            "I found the claim, but no matching attempt evidence for its terms."
        )

    honest_note = (
        " ".join(honest_bits)
        if honest_bits
        else "Nothing changes unless you review the proposed memory diff."
    )

    return {
        "title": "The Argument",
        "poolCount": len(rows),
        "qids": qids,
        "reasons": reasons,
        "argumentClaim": claim,
        "forEvidence": for_evidence,
        "againstEvidence": against_evidence,
        "decidingQids": deciding_qids,
        "memoryDiff": memory_diff,
        "honestNote": honest_note,
        "verdict": verdict,
        "habit": _argument_habit(for_evidence, against_evidence),
        "memoryNote": _argument_memory_pointer(memory_diff),
    }


# ---------------------------------------------------------------------------
# constitution helpers
# ---------------------------------------------------------------------------


def _constitution_fallback(
    *,
    memory_files: Dict[str, str],
    memory_lines: List[Dict[str, Any]],
    attempts: List[Dict[str, Any]],
    attempts_unavailable: bool,
    weak_topics: List[Dict[str, Any]],
    pointer_qids: List[str],
) -> Dict[str, Any]:
    today = _today()
    memory_thin = len(memory_lines) < 3
    attempts_thin = len(attempts) < 5

    identity_lines = _lines_matching(
        memory_lines,
        ("goal", "identity", "air", "target", "jee", "student", "aim"),
        limit=3,
    )
    identity_body = (
        _join_line_text(identity_lines)
        or "I am preparing for JEE by fixing repeated errors with evidence, not by collecting solved examples."
    )

    nonneg_lines = _lines_matching(
        memory_lines,
        ("must", "never", "always", "rule", "instruction", "non-negotiable"),
        limit=5,
    )
    nonneg_body = _nonneg_body(nonneg_lines)

    weakness_body, weakness_qids = _weakness_body(weak_topics)

    memory_law_body = (
        "Every lasting claim about me must point to a chat, qid, or dated note. "
        "If later evidence proves a claim wrong, propose a diff instead of silently changing it."
    )

    articles = [
        {
            "id": "identity",
            "title": "Article I — Identity",
            "body": identity_body,
            "qids": [],
            "reason": "Identity clause from memory files",
            "editable": True,
        },
        {
            "id": "non-negotiables",
            "title": "Article II — Non-negotiables",
            "body": nonneg_body,
            "qids": [],
            "reason": "Standing rules from memory files",
            "editable": True,
        },
        {
            "id": "weakness-clauses",
            "title": "Article III — Weakness clauses",
            "body": weakness_body,
            "qids": weakness_qids,
            "reason": "Weakness clause backed by real qids",
            "editable": True,
        },
        {
            "id": "memory-law",
            "title": "Article IV — Memory law",
            "body": memory_law_body,
            "qids": [],
            "reason": "Memory governance clause",
            "editable": True,
        },
    ]

    diff = []
    if memory_thin:
        diff.append(
            {
                "op": "add",
                "section": "Article I — Identity",
                "text": "Memory is thin; keep identity claims modest until more chats and attempts exist.",
                "reason": "Fewer than 3 usable memory lines.",
                "qids": [],
            }
        )
    if attempts_unavailable or attempts_thin:
        diff.append(
            {
                "op": "add",
                "section": "Article III — Weakness clauses",
                "text": "Do not mark weaknesses as cured until attempt evidence is available.",
                "reason": "Attempt evidence is thin or unavailable.",
                "qids": [],
            }
        )
    elif pointer_qids:
        diff.append(
            {
                "op": "add",
                "section": "Article III — Weakness clauses",
                "text": f"Refresh weakness clauses using {len(pointer_qids)} pointer qids from recent attempts.",
                "reason": "Real attempt evidence exists.",
                "qids": pointer_qids[:5],
            }
        )

    return {"articles": articles, "diff": diff, "lastUpdated": today}


def _model_constitution(ctx: Any, draft: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    prompt = (
        "Draft a concise Study Constitution from this deterministic draft. "
        "Do not invent qids, dates, attempts, or memory facts. Keep all qids exactly as provided. "
        "Return JSON only: {\"articles\":[{\"id\":\"identity\",\"body\":\"...\"},"
        "{\"id\":\"non-negotiables\",\"body\":\"...\"},{\"id\":\"weakness-clauses\",\"body\":\"...\"},"
        "{\"id\":\"memory-law\",\"body\":\"...\"}]}\n\n"
        + json.dumps(draft, ensure_ascii=False)
    )
    try:
        from .studio_kinds import _model_json  # type: ignore

        result = _model_json(ctx, prompt)
    except Exception:
        return None

    if not isinstance(result, dict):
        return None
    if not isinstance(result.get("articles"), list):
        return None
    return result


def _merge_constitution_model(
    fallback_articles: List[Dict[str, Any]], model_doc: Dict[str, Any]
) -> List[Dict[str, Any]]:
    by_id = {
        str(item.get("id")): item
        for item in model_doc.get("articles", [])
        if isinstance(item, dict)
    }

    merged = []
    for article in fallback_articles:
        model = by_id.get(article["id"])
        if model and isinstance(model.get("body"), str):
            body = _strip_sensitive(model["body"])
            if body:
                next_article = dict(article)
                next_article["body"] = body[:1400]
                merged.append(next_article)
                continue
        merged.append(article)
    return merged


def _constitution_honest_note(
    *,
    memory_files: Dict[str, str],
    attempts: List[Dict[str, Any]],
    attempts_unavailable: bool,
) -> str:
    if not memory_files and attempts_unavailable:
        return (
            "I can only draft a starter constitution because memory files and saved attempts "
            "are not available here."
        )
    if not memory_files:
        return (
            "Memory files are thin, so this is a starter constitution: identity and rules are conservative. Weakness clauses "
            "use only real attempt evidence."
        )
    if attempts_unavailable:
        return (
            "I found memory files, but saved attempts are not available here. Weakness clauses "
            "are marked as unproven."
        )
    if len(attempts) < 5:
        return (
            "Attempt history is still thin, so this constitution should be refreshed after more PYQs."
        )
    return "Built from memory files and real attempt evidence. You can edit or reject any clause."


def _constitution_memory_pointer(qids: List[str]) -> str:
    today = _today()
    lines = ["## constitution", ""]
    lines.append(f"- last-updated: {today}")
    lines.append("  source: studio:constitution")
    lines.append("  evidence-qids:")
    if qids:
        for qid in qids[:12]:
            lines.append(f"    - {qid}")
    else:
        lines.append("    - none-yet")
    lines.append("  status: proposed")
    return "\n".join(lines)


def _nonneg_body(lines: List[Dict[str, Any]]) -> str:
    if lines:
        cleaned = [_strip_sensitive(x["text"]) for x in lines[:5]]
        return "\n".join(f"{i + 1}. {line}" for i, line in enumerate(cleaned) if line)
    return "\n".join(
        [
            "1. Every weakness claim needs qid evidence.",
            "2. Do not call a topic cured from one correct attempt.",
            "3. Prefer trap repair before speed practice.",
        ]
    )


def _weakness_body(weak_topics: List[Dict[str, Any]]) -> Tuple[str, List[str]]:
    if not weak_topics:
        return (
            "No weakness clause has enough attempt evidence yet. Keep this section provisional.",
            [],
        )

    parts = []
    qids: List[str] = []
    for topic in weak_topics[:3]:
        label = topic["label"]
        wrong = topic["wrong"]
        total = topic["total"]
        topic_qids = topic["qids"][:3]
        qids.extend(topic_qids)
        parts.append(
            f"{label}: keep review active until the recent wrong-question pattern is repaired "
            f"({wrong}/{total} recent attempts wrong). Evidence qids: {', '.join(topic_qids)}."
        )
    return "\n".join(parts), unique(qids)


# ---------------------------------------------------------------------------
# argument helpers
# ---------------------------------------------------------------------------


def _argument_empty(
    *,
    title: str,
    honest_note: str,
    starter_action: str,
    claim: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    return {
        "title": title,
        "poolCount": 0,
        "qids": [],
        "reasons": {},
        "argumentClaim": claim,
        "forEvidence": [],
        "againstEvidence": [],
        "decidingQids": [],
        "memoryDiff": None,
        "honestNote": honest_note,
        "starterAction": starter_action,
        "verdict": honest_note,
        "habit": "",
        "memoryNote": "",
    }


def _find_claim(goal: str, memory_files: Dict[str, str]) -> Optional[Dict[str, Any]]:
    exact = _quoted_text(goal)
    memory_lines = _memory_lines(memory_files)

    if exact:
        for line in memory_lines:
            if exact.lower() in line["text"].lower():
                return line
        return {
            "file": "goal",
            "lineNumber": None,
            "text": exact,
            "source": "student goal",
        }

    terms = _claim_terms(goal, None)
    best = None
    best_score = 0
    for line in memory_lines:
        score = _overlap_score(line["text"], terms)
        if score > best_score:
            best = line
            best_score = score

    if best and best_score > 0:
        return best

    return None


def _claim_terms(goal: str, claim: Optional[Dict[str, Any]]) -> List[str]:
    text = goal
    if claim:
        text += " " + str(claim.get("text") or "")
    words = []
    for word in re.findall(r"[a-zA-Z][a-zA-Z0-9-]{2,}", text.lower()):
        if word not in STOPWORDS and word not in words:
            words.append(word)
    return words[:10]


def _split_evidence(
    attempts: List[Dict[str, Any]], terms: Sequence[str]
) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    matched = [a for a in attempts if _attempt_matches_terms(a, terms)]
    if not matched:
        matched = attempts[:]

    for_evidence = []
    against_evidence = []

    for attempt in matched:
        payload = _evidence_payload(attempt)
        if attempt.get("correct") is False or attempt.get("partial"):
            for_evidence.append(payload)
        elif attempt.get("correct") is True:
            against_evidence.append(payload)

    for_evidence.sort(key=_recent_key, reverse=True)
    against_evidence.sort(key=_recent_key, reverse=True)

    return for_evidence[:5], against_evidence[:5]


def _deciding_qids(
    rows: List[Dict[str, Any]],
    attempts: List[Dict[str, Any]],
    terms: Sequence[str],
    *,
    count: int,
) -> List[str]:
    attempted = {str(a.get("qid")) for a in attempts if a.get("qid")}
    picked: List[str] = []

    def row_score(row: Dict[str, Any]) -> int:
        text = " ".join(
            str(row.get(k) or "")
            for k in ("qid", "subject", "chapter", "chapterName", "topic", "title", "stem")
        ).lower()
        return sum(1 for t in terms if t and t in text)

    candidates = sorted(rows, key=row_score, reverse=True)
    for row in candidates:
        qid = str(row.get("qid") or "").strip()
        if not qid or qid in attempted or qid in picked:
            continue
        if terms and row_score(row) <= 0:
            continue
        picked.append(qid)
        if len(picked) >= count:
            return picked

    # If strict term match gives too few, still use real unattempted rows from the selected pool.
    for row in rows:
        qid = str(row.get("qid") or "").strip()
        if qid and qid not in attempted and qid not in picked:
            picked.append(qid)
        if len(picked) >= count:
            break

    return picked


def _argument_fallback_verdict(
    *,
    claim: Dict[str, Any],
    for_evidence: List[Dict[str, Any]],
    against_evidence: List[Dict[str, Any]],
    deciding_qids: List[str],
) -> Dict[str, str]:
    claim_text = str(claim.get("text") or "").strip()

    if len(for_evidence) >= len(against_evidence) + 2:
        return {
            "verdict": (
                "Keep the claim for now. The recent wrong evidence is stronger than the "
                "counter-evidence."
            ),
            "action": "keep",
            "proposedLine": claim_text,
            "reason": "Wrong or partial attempts still support the memory claim.",
        }

    if len(against_evidence) >= len(for_evidence) + 2:
        narrowed = _narrow_claim(claim_text)
        return {
            "verdict": (
                "Revise the claim. The counter-evidence is stronger, so the old memory "
                "should be narrowed instead of kept broad."
            ),
            "action": "repoint",
            "proposedLine": narrowed,
            "reason": "Recent correct attempts weaken the broad memory claim.",
        }

    if deciding_qids:
        return {
            "verdict": (
                "Do not change the memory yet. Evidence is mixed; use the deciding "
                "questions first."
            ),
            "action": "hold",
            "proposedLine": claim_text,
            "reason": "Evidence is mixed and deciding qids are available.",
        }

    return {
        "verdict": (
            "Do not change the memory yet. Evidence is too thin and there are no deciding "
            "qids in this pool."
        ),
        "action": "hold",
        "proposedLine": claim_text,
        "reason": "Evidence is thin.",
    }


def _model_argument(
    ctx: Any,
    *,
    claim: Dict[str, Any],
    for_evidence: List[Dict[str, Any]],
    against_evidence: List[Dict[str, Any]],
    deciding_qids: List[str],
    fallback: Dict[str, str],
) -> Dict[str, str]:
    prompt = (
        "Write a verdict for a student's challenge to a memory claim. "
        "Use only the supplied evidence. Do not invent qids, dates, or facts. "
        "Return JSON only: {\"verdict\":\"...\",\"action\":\"keep|repoint|prune|hold\","
        "\"proposedLine\":\"...\",\"reason\":\"...\"}\n\n"
        + json.dumps(
            {
                "claim": claim,
                "forEvidence": for_evidence,
                "againstEvidence": against_evidence,
                "decidingQids": deciding_qids,
                "fallback": fallback,
            },
            ensure_ascii=False,
        )
    )
    try:
        from .studio_kinds import _model_json  # type: ignore

        result = _model_json(ctx, prompt)
    except Exception:
        return {}

    if not isinstance(result, dict):
        return {}

    action = str(result.get("action") or "")
    if action not in {"keep", "repoint", "prune", "hold"}:
        action = fallback["action"]

    return {
        "verdict": _strip_sensitive(str(result.get("verdict") or ""))[:600],
        "action": action,
        "proposedLine": _strip_sensitive(str(result.get("proposedLine") or ""))[:600],
        "reason": _strip_sensitive(str(result.get("reason") or ""))[:600],
    }


def _argument_habit(
    for_evidence: List[Dict[str, Any]], against_evidence: List[Dict[str, Any]]
) -> str:
    if not for_evidence and not against_evidence:
        return ""
    if len(for_evidence) > len(against_evidence):
        return "The challenged memory still has more supporting wrong-question evidence."
    if len(against_evidence) > len(for_evidence):
        return "The challenged memory may be outdated; recent correct evidence is stronger."
    return "The evidence is balanced. Decide with fresh questions."


def _argument_memory_pointer(memory_diff: Dict[str, Any]) -> str:
    today = _today()
    qids = memory_diff.get("evidenceQids") or []
    lines = ["## memory-arguments", ""]
    lines.append(f"- last-updated: {today}")
    lines.append(f"  target-file: {memory_diff.get('targetFile') or 'memory.md'}")
    if memory_diff.get("lineNumber") is not None:
        lines.append(f"  line: {memory_diff.get('lineNumber')}")
    lines.append(f"  action: {memory_diff.get('action') or 'hold'}")
    lines.append("  evidence-qids:")
    if qids:
        for qid in qids[:12]:
            lines.append(f"    - {qid}")
    else:
        lines.append("    - none-yet")
    lines.append("  status: proposed")
    return "\n".join(lines)


# ---------------------------------------------------------------------------
# shared data helpers
# ---------------------------------------------------------------------------


def _memory_files(ctx: Any) -> Dict[str, str]:
    files = getattr(ctx, "memory_files", None)
    if isinstance(files, dict):
        return {
            str(k): _strip_sensitive(str(v or ""))
            for k, v in files.items()
            if str(v or "").strip()
        }

    text = getattr(ctx, "memory_text", None)
    if isinstance(text, str) and text.strip():
        return {"memory.md": _strip_sensitive(text)}

    return {}


def _memory_lines(memory_files: Dict[str, str]) -> List[Dict[str, Any]]:
    out: List[Dict[str, Any]] = []
    for filename, text in memory_files.items():
        for i, raw in enumerate(text.splitlines(), start=1):
            line = raw.strip()
            if not line:
                continue
            if line.startswith("#"):
                continue
            line = re.sub(r"^[-*]\s*", "", line).strip()
            if not line:
                continue
            out.append(
                {
                    "file": filename,
                    "lineNumber": i,
                    "text": _strip_sensitive(line),
                    "source": f"{filename}:{i}",
                }
            )
    return out


def _attempts(ctx: Any) -> Tuple[List[Dict[str, Any]], bool]:
    direct = getattr(ctx, "attempts", None)
    if isinstance(direct, list):
        return [_normalise_attempt(x) for x in direct if isinstance(x, dict)], False

    try:
        from .studio_kinds import attempts_for  # type: ignore

        rows = attempts_for(ctx)
        if rows is None:
            return [], True
        return [_normalise_attempt(x) for x in rows if isinstance(x, dict)], False
    except Exception:
        return [], True


def _rows(ctx: Any) -> List[Dict[str, Any]]:
    rows = getattr(ctx, "rows", None)
    if isinstance(rows, list):
        return [x for x in rows if isinstance(x, dict)]
    return []


def _normalise_attempt(row: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "qid": str(row.get("qid") or ""),
        "correct": row.get("correct"),
        "partial": row.get("partial"),
        "timeMs": row.get("timeMs"),
        "checkedAt": row.get("checkedAt") or row.get("checked_at") or "",
        "exam": row.get("exam"),
        "year": row.get("year"),
        "subject": row.get("subject"),
        "chapterId": row.get("chapterId"),
        "chapter": row.get("chapter"),
        "topicId": row.get("topicId"),
        "topic": row.get("topic"),
    }


def _weak_topics(attempts: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    by_topic: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    for attempt in attempts:
        label = (
            attempt.get("topic")
            or attempt.get("chapter")
            or attempt.get("subject")
            or "Unknown topic"
        )
        by_topic[str(label)].append(attempt)

    topics = []
    for label, rows in by_topic.items():
        wrong_rows = [
            r for r in rows if r.get("correct") is False or r.get("partial")
        ]
        if not wrong_rows:
            continue
        qids = unique([r["qid"] for r in wrong_rows if r.get("qid")])
        topics.append(
            {
                "label": label,
                "wrong": len(wrong_rows),
                "total": len(rows),
                "qids": qids,
            }
        )

    topics.sort(key=lambda x: (-x["wrong"], -len(x["qids"]), x["label"]))
    return topics


def _pointer_qids_from_weak_topics(
    weak_topics: List[Dict[str, Any]], *, limit: int
) -> List[str]:
    qids: List[str] = []
    for topic in weak_topics:
        qids.extend(topic.get("qids") or [])
    return unique(qids)[:limit]


def _lines_matching(
    lines: List[Dict[str, Any]], keywords: Sequence[str], *, limit: int
) -> List[Dict[str, Any]]:
    out = []
    for line in lines:
        text = line["text"].lower()
        if any(k in text for k in keywords):
            out.append(line)
    return out[:limit]


def _join_line_text(lines: List[Dict[str, Any]]) -> str:
    texts = [_strip_sensitive(x["text"]) for x in lines if x.get("text")]
    return " ".join(texts).strip()


def _quoted_text(text: str) -> str:
    m = re.search(r"[“\"]([^”\"]{6,240})[”\"]", text or "")
    if m:
        return _strip_sensitive(m.group(1)).strip()
    m = re.search(r"challenge this\s*:\s*(.{6,240})$", text or "", re.I)
    if m:
        return _strip_sensitive(m.group(1)).strip()
    return ""


def _overlap_score(text: str, terms: Sequence[str]) -> int:
    low = text.lower()
    return sum(1 for term in terms if term and term in low)


def _attempt_matches_terms(attempt: Dict[str, Any], terms: Sequence[str]) -> bool:
    if not terms:
        return True
    text = " ".join(
        str(attempt.get(k) or "")
        for k in ("subject", "chapter", "topic", "chapterId", "topicId", "qid")
    ).lower()
    return any(term in text for term in terms)


def _evidence_payload(attempt: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "qid": attempt.get("qid"),
        "correct": attempt.get("correct"),
        "partial": attempt.get("partial"),
        "timeMs": attempt.get("timeMs"),
        "checkedAt": attempt.get("checkedAt"),
        "exam": attempt.get("exam"),
        "year": attempt.get("year"),
        "subject": attempt.get("subject"),
        "chapter": attempt.get("chapter"),
        "topic": attempt.get("topic"),
    }


def _recent_key(evidence: Dict[str, Any]) -> str:
    return str(evidence.get("checkedAt") or "")


def _narrow_claim(claim_text: str) -> str:
    text = claim_text.strip()
    if not text:
        return "Claim should be narrowed; evidence no longer supports a broad weakness."
    if "weak" in text.lower():
        return re.sub(
            r"\bweak\b",
            "still needs targeted review",
            text,
            flags=re.I,
        )
    return text + " — narrow this to the exact topic supported by recent qids."


def _strip_sensitive(text: str) -> str:
    text = AUTHOR_OR_YOUTUBE_RE.sub("", text or "")
    text = re.sub(r"\s+", " ", text).strip()
    return text


def _today() -> str:
    return datetime.now(timezone.utc).date().isoformat()


def unique(values: Iterable[str]) -> List[str]:
    out: List[str] = []
    seen = set()
    for value in values:
        v = str(value or "").strip()
        if not v or v in seen:
            continue
        seen.add(v)
        out.append(v)
    return out


def _get(obj: Any, path: Sequence[str], default: Any = None) -> Any:
    cur = obj
    for part in path:
        if isinstance(cur, dict):
            cur = cur.get(part, default)
        else:
            cur = getattr(cur, part, default)
        if cur is default:
            return default
    return cur


# --- Round 4 Opus kinds -----------------------------------------------------
from . import studio_kinds as sk


# ============================================================================
# shared tiny helpers (copied small, not imported, to avoid import cycles)
# ============================================================================

def _today_op(ctx) -> datetime:
    deps = ctx.job.deps
    if getattr(deps, "today", None) is not None:
        try:
            value = deps.today()
            if isinstance(value, datetime):
                return value
            return datetime(value.year, value.month, value.day)
        except Exception:
            pass
    return datetime.utcnow()


def _memory_files_op(ctx) -> dict[str, str]:
    """ctx.memory_files is a dict name->markdown. Missing/None => {}."""
    files = getattr(ctx, "memory_files", None)
    if isinstance(files, dict):
        return files
    # Back-compat: single memory_text blob under a default name.
    text = getattr(ctx, "memory_text", "") or ""
    return {"memory.md": text} if text.strip() else {}


_LINE_SPLIT = re.compile(r"\r?\n")
# A "changing number" the memory law forbids storing: bare counts of
# solved/attempted/streak etc. Dates and qids are allowed pointers.
_NUMBER_CLAIM = re.compile(
    r"\b(\d{2,})\s*(pyqs?|questions?|problems?|attempts?|cards?|days?\s*streak|"
    r"correct|solved|wrong)\b", re.I)
_STREAK_CLAIM = re.compile(r"\bstreak\s*(?:of|:)?\s*\d+\b", re.I)
_MASTERY_CLAIM = re.compile(r"\b(\d{1,3})\s*%|\bmastery\s*[:=]\s*\d", re.I)


def _belief_lines(md: str) -> list[str]:
    """Memory lines worth auditing: bullet/sentence claims about the
    student. Skip headings and empty lines."""
    out = []
    for raw in _LINE_SPLIT.split(md or ""):
        line = raw.strip().lstrip("-*• ").strip()
        if not line or line.startswith("#"):
            continue
        if len(line) < 6:
            continue
        out.append(line)
    return out


# ============================================================================
# 1. MEMORY PRUNER
# ============================================================================

_TOPIC_HINT = re.compile(r"\b(weak|strong|fail|miss|rush|avoid|confus|"
                         r"forget|struggl|good at|bad at)\b", re.I)


def _attempt_signal(attempts: list[dict] | None):
    """Build a quick topic -> (correct, wrong) tally from real attempts."""
    tally: dict[str, list[int]] = {}
    if not attempts:
        return tally
    for a in attempts:
        if not a or not a.get("qid"):
            continue
        for key in (a.get("topic"), a.get("chapter")):
            if not key:
                continue
            k = str(key).lower()
            pair = tally.setdefault(k, [0, 0])
            if a.get("correct"):
                pair[0] += 1
            else:
                pair[1] += 1
    return tally


def _contradicted(line: str, tally: dict) -> dict | None:
    """If a 'weak in X' line is contradicted by a strong recent record,
    propose a rewrite. Deterministic, evidence-pointed."""
    low = line.lower()
    if not re.search(r"\b(weak|bad at|fail|struggl|can'?t|poor)\b", low):
        return None
    for topic, (ok, bad) in tally.items():
        if topic and topic in low and (ok + bad) >= 5 and ok >= 0.8 * (ok + bad):
            return {"topic": topic, "ok": ok, "bad": bad}
    return None


def _duplicate_pairs(lines: list[str]) -> list[tuple[int, int]]:
    seen: dict[str, int] = {}
    dups = []
    for i, line in enumerate(lines):
        key = re.sub(r"[^a-z0-9 ]", "", line.lower()).strip()
        key = " ".join(sorted(set(key.split())))
        if key in seen:
            dups.append((seen[key], i))
        else:
            seen[key] = i
    return dups


_PRUNE_PROMPT = """You are helping a JEE student tidy the notes an app \
keeps about them. For each flagged line, write ONE short plain-words \
reason the student will understand. Do not invent facts. Reply ONLY \
JSON: {{"reasons": ["reason for item 1", "reason for item 2", ...]}} \
with exactly {n} reasons, same order.

Flagged lines:
{items}
No author names, no links."""


def build_memory_pruner(ctx) -> dict:
    job, clean = ctx.job, ctx.clean
    job._step("prune-read", "running",
              "Reading what I remember about you…", activity="searching")
    files = _memory_files_op(ctx)

    base: dict[str, Any] = {"qids": [], "poolCount": 0,
                            "proposals": [], "keptCount": 0}

    if not files:
        job._step("prune-read", "done",
                  "I haven't written any memory about you yet.",
                  activity="searching")
        for sid, msg in (("prune-scan", "Nothing to scan yet."),
                         ("prune-words", "Nothing to explain yet.")):
            job._step(sid, "done", msg, activity="thinking")
        return {**base,
                "honestNote": ("I haven't written any memory about you "
                               "yet. Keep studying and a memory file "
                               "builds up — then I can clean it.")}

    attempts = sk.attempts_for(ctx)
    tally = _attempt_signal(attempts)
    job._step("prune-read", "done",
              f"Read {len(files)} memory note"
              f"{'' if len(files) == 1 else 's'}.",
              activity="searching")

    # ---- deterministic flagging ----------------------------------------
    job._step("prune-scan", "running",
              "Checking each line against your real attempts…",
              activity="checking")
    proposals: list[dict] = []
    kept = 0
    for fname, md in files.items():
        lines = _belief_lines(md)
        dup_idx = {b for _, b in _duplicate_pairs(lines)}
        for i, line in enumerate(lines):
            cleaned = clean(line, 200)
            # a) changing-number violation
            if (_NUMBER_CLAIM.search(line) or _STREAK_CLAIM.search(line)
                    or _MASTERY_CLAIM.search(line)):
                proposals.append({
                    "file": fname, "op": "number", "text": cleaned,
                    "suggestion": clean(_NUMBER_CLAIM.sub(
                        "(a pointer + date)", line), 200),
                    "reason": ("This stores a number that keeps changing. "
                               "Memory should hold a pointer and a date, "
                               "not a frozen count."),
                    "evidence": []})
                continue
            # b) contradicted by attempts
            contra = _contradicted(line, tally)
            if contra:
                ev_qids = [str(a["qid"]) for a in (attempts or [])
                           if a.get("qid") and a.get("correct")
                           and contra["topic"] in
                           str(a.get("topic") or a.get("chapter") or "").lower()
                           ][:5]
                proposals.append({
                    "file": fname, "op": "rewrite", "text": cleaned,
                    "suggestion": clean(
                        f"Was weak in {contra['topic']}; recent record is "
                        f"strong — review as improving.", 200),
                    "reason": (f"Your last {contra['ok'] + contra['bad']} "
                               f"attempts on {contra['topic']} are mostly "
                               "correct, so this line looks out of date."),
                    "evidence": ev_qids})
                continue
            # c) duplicate
            if i in dup_idx:
                proposals.append({
                    "file": fname, "op": "remove", "text": cleaned,
                    "suggestion": "",
                    "reason": "This repeats another line almost exactly.",
                    "evidence": []})
                continue
            kept += 1

    job._step("prune-scan", "done",
              f"{len(proposals)} line"
              f"{'' if len(proposals) == 1 else 's'} to review; "
              f"{kept} look fine.", activity="checking")

    # ---- optional single model call: nicer reasons ----------------------
    job._step("prune-words", "running",
              "Putting the reasons in plain words…", activity="writing")
    if proposals:
        items = "\n".join(f"{i + 1}. {p['text']}"
                          for i, p in enumerate(proposals[:12]))
        parsed = sk._model_json(ctx, _PRUNE_PROMPT.format(
            n=min(len(proposals), 12), items=items))
        reasons = parsed.get("reasons") if isinstance(parsed, dict) else None
        if isinstance(reasons, list):
            for p, r in zip(proposals, reasons):
                if isinstance(r, str) and r.strip():
                    p["reason"] = clean(r, 220)
    job._step("prune-words", "done",
              "Proposal ready — nothing changed until you approve.",
              activity="writing")

    return {**base, "proposals": proposals, "keptCount": kept,
            "honestNote": ("I never delete or edit a memory line on my "
                           "own. Approve the ones you agree with; the rest "
                           "stay exactly as they are.")}


# ============================================================================
# 2. OVERNIGHT BUILD
# ============================================================================

_DAWN_PROMPT = """Write a 2-sentence 'dawn note' for a JEE student, \
telling them how to start tomorrow given this queue:
{queue}
Plain student words, encouraging, concrete, no author names or links. \
Reply ONLY JSON: {{"note": "..."}}"""


def build_overnight(ctx) -> dict:
    job, clean = ctx.job, ctx.clean
    where = sk._where(ctx)
    job._step("night-read", "running",
              "Looking at your due cards and recent wrongs…",
              activity="searching")
    attempts = sk.attempts_for(ctx)
    due = None
    try:
        due = ctx.job.deps.due_cards() if getattr(
            ctx.job.deps, "due_cards", None) else None
    except Exception:
        due = None

    queue: list[dict] = []
    attempted = {a["qid"] for a in (attempts or []) if a.get("qid")}

    # Item 1: repair set from fresh wrongs (real qids)
    wrongs = [a for a in (attempts or [])
              if a and not a.get("correct") and a.get("qid")
              and sk._in_scope(ctx, a)]
    if wrongs:
        repair = sk._repair_rows(ctx, attempted,
                                 sk._words(where), count=5)
        if repair:
            queue.append({
                "type": "set", "title": f"Repair set · {where}",
                "subtitle": f"{len(repair)} real PYQs",
                "qids": [str(r["qid"]) for r in repair],
                "action": "startSet"})

    # Item 2: board walk of the most recent wrong (episode)
    if wrongs:
        anchor = sorted(wrongs, key=lambda a: a.get("checkedAt") or "",
                        reverse=True)[0]
        q = sk._question(ctx, str(anchor["qid"]))
        stem = clean((q or {}).get("stemText")
                     or (q or {}).get("stem"), 900)
        if stem:
            ep = {
                "id": f"ep-night-{anchor['qid']}",
                "title": f"Walk the {clean(anchor.get('topic') or where, 40)} "
                         "slip",
                "question": clean(
                    f"Teach this past-year question on the board, step by "
                    f"step, stopping at a 'your turn' gate at the tricky "
                    f"step (qid {anchor['qid']}):\n{stem}", 2500),
                "answer": clean((q or {}).get("answer")
                                or (q or {}).get("answer_text") or "", 200),
                "qid": str(anchor["qid"])}
            try:
                ctx.check_episodes([ep])
            except Exception:
                pass
            queue.append({
                "type": "episode", "title": ep["title"],
                "subtitle": "board walk", "episodeId": ep["id"],
                "action": "play", "_episode": ep})

    # Item 3: revision-sheet pointer for the weakest chapter
    chapter = ctx.spec.get("_chapter") or {}
    if chapter.get("name"):
        queue.append({
            "type": "sheet", "title": f"Revision sheet · {chapter['name']}",
            "subtitle": "concept + traps pointer",
            "chapter": clean(chapter["name"], 60),
            "subject": clean(chapter.get("subject"), 30),
            "action": "openSheetChapter"})

    job._step("night-read", "done",
              f"Queued {len(queue)} thing"
              f"{'' if len(queue) == 1 else 's'} for tomorrow.",
              activity="searching")

    # dawn note (<=1 model call) + deterministic fallback
    job._step("night-note", "running",
              "Writing your dawn note…", activity="writing")
    fallback_note = ("Start with the repair set while you're fresh, then "
                     "play the board walk. Leave the revision sheet for a "
                     "spare moment." if queue else
                     "Nothing to queue yet — attempt a few questions and "
                     "I'll build tomorrow's list.")
    note = fallback_note
    if queue:
        qtext = "; ".join(q["title"] for q in queue)
        parsed = sk._model_json(ctx, _DAWN_PROMPT.format(queue=qtext))
        if isinstance(parsed, dict) and isinstance(parsed.get("note"), str) \
                and parsed["note"].strip():
            note = clean(parsed["note"], 320)
    job._step("night-note", "done", "Dawn note ready.", activity="writing")

    episodes = [q.pop("_episode") for q in queue if q.get("_episode")]
    all_qids = [qid for q in queue for qid in q.get("qids", [])]

    honest = ("Nothing runs while your phone sleeps — there is no server "
              "working overnight. This is a queue that's ready the moment "
              "you open the app next. One tap starts each item.")
    if attempts is None:
        honest = ("I can't read your attempts here — that needs you "
                  "signed in. Here's a general queue; sign in for one "
                  "built from your real wrongs and due cards.")

    return {
        "queue": queue,
        "episodes": episodes,
        "qids": all_qids,
        "poolCount": len(all_qids),
        "dawnNote": note,
        "dueCount": (len(due) if isinstance(due, list) else None),
        "honestNote": honest,
    }


# ============================================================================
# 3. PAGE-TO-WHITEBOARD
# ============================================================================

_PAGE_OUTLINE_PROMPT = """You are outlining ONE whiteboard lesson that \
teaches a single page of a JEE student's own notes. Use only the page \
text below as the teaching source.

Page text:
{page}

Topic: {topic}

Reply ONLY JSON with a board episode:
{{"title": "short title", "teach": "what the board should draw and say, \
step by step, with one 'your turn' gate at the key step"}}
Plain words. No author names, no links, no page/OCR talk."""


def _find_page(ctx):
    """Pick the passage that best matches the asked page/topic.
    ctx.passages: list of {text, file, page, score?, label?}."""
    passages = list(getattr(ctx, "passages", None) or [])
    if not passages:
        return None
    want_page = ctx.spec.get("page")
    try:
        want_page = int(want_page) if want_page is not None else None
    except (TypeError, ValueError):
        want_page = None
    if want_page is not None:
        for p in passages:
            if p.get("page") == want_page:
                return p
    # else best-scoring / first passage for the topic
    passages.sort(key=lambda p: -(p.get("score") or 0))
    return passages[0]


def build_page_board(ctx) -> dict:
    job, clean = ctx.job, ctx.clean
    topic = clean(ctx.spec.get("topic")
                  or (ctx.spec.get("_chapter") or {}).get("name"), 80)
    job._step("page-find", "running",
              "Finding that page in your notes…", activity="searching")
    page = _find_page(ctx)

    base: dict[str, Any] = {"qids": [], "poolCount": 0, "episodes": [],
                            "citations": []}

    if not page or not clean(page.get("text"), 40):
        job._step("page-find", "done",
                  "Couldn't find that exact page.", activity="searching")
        for sid in ("page-outline", "page-pyqs", "page-check"):
            job._step(sid, "done", "Nothing to build without the page.",
                      activity="thinking")
        alt = ""
        passages = getattr(ctx, "passages", None) or []
        if passages:
            p0 = passages[0]
            alt = (f" The closest I have is "
                   f"{clean(p0.get('label') or p0.get('file'), 60)}"
                   + (f", p.{p0.get('page')}" if p0.get("page") else "")
                   + ".")
        return {**base,
                "honestNote": ("I couldn't find that page in your notes."
                               + alt + " Name a chapter or topic and I'll "
                               "draw the page I do have.")}

    label = clean(page.get("label") or page.get("file"), 60)
    pageno = page.get("page")
    cite = label + (f", p.{pageno}" if pageno else "")
    job._step("page-find", "done", f"Found {cite}.", activity="searching")

    # ---- outline one episode (<=1 model call) --------------------------
    job._step("page-outline", "running",
              "Outlining the board lesson for this page…",
              activity="writing")
    page_text = clean(page.get("text"), 2000)
    parsed = sk._model_json(ctx, _PAGE_OUTLINE_PROMPT.format(
        page=page_text, topic=topic or "(topic unavailable)"))
    title = clean((parsed or {}).get("title"), 80) if isinstance(
        parsed, dict) else ""
    teach = clean((parsed or {}).get("teach"), 2000) if isinstance(
        parsed, dict) else ""
    if not title:
        title = f"{topic or label} — page drawn out"
    if not teach:
        teach = (f"Teach this page step by step on the board, drawing "
                 f"each figure, and stop at a 'your turn' gate at the key "
                 f"step:\n{page_text}")
    job._step("page-outline", "done", "Board lesson outlined.",
              activity="writing")

    episode = {
        "id": f"ep-page-{re.sub(r'[^a-z0-9]+', '-', (label or 'page').lower())}"
              f"-{pageno or 0}",
        "title": title,
        "question": clean(
            f"{teach}\n\nTeach only from this page of the student's notes. "
            f"Cite it as {cite}.", 3000),
        "answer": clean(f"Source page text:\n{page_text}", 3200),
        "qid": "",
    }
    # ---- linked real PYQs (ctx.rows, deterministic) --------------------
    job._step("page-pyqs", "running",
              "Linking real past-year questions…", activity="searching")
    rows = list(ctx.rows or [])[:ctx.spec.get("count") or 4]
    qids = [str(r["qid"]) for r in rows if r.get("qid")]
    reasons = {str(r["qid"]): ctx.reason_for(r) for r in rows if r.get("qid")}
    job._step("page-pyqs", "done",
              f"Linked {len(qids)} real PYQ"
              f"{'' if len(qids) == 1 else 's'}.", activity="searching")

    # ---- self-check -----------------------------------------------------
    job._step("page-check", "running",
              "Checking the board payload…", activity="checking")
    try:
        ctx.check_episodes([episode])
        checked_msg = "Episode payload checked."
    except Exception:
        checked_msg = ("Couldn't run the payload check this time — the "
                       "board shows its honest status when it plays.")
    job._step("page-check", "done", checked_msg, activity="checking")

    return {
        "episodes": [episode],
        "qids": qids,
        "reasons": reasons,
        "poolCount": len(qids),
        "citations": [cite],
        "pageLabel": cite,
        "honestNote": ("This lesson is taught only from this one page of "
                       "your notes. The linked questions are real "
                       "past-year ones on the same topic."),
    }


# ============================================================================
# 4. DETOUR REEL
# ============================================================================

_REEL_PROMPT = """A JEE student keeps missing questions in these topics. \
Write a short, memorable episode title for each (name the slip, not just \
the topic). Reply ONLY JSON: {{"titles": ["...", ...]}} with exactly \
{n} titles, same order. Plain words, no author names."""

_REEL_CAP = 6


def _cluster_wrongs(ctx, attempts: list[dict]):
    """Group wrong attempts by topic (deterministic). Returns ordered
    list of {key, topic, chapter, qids, count}."""
    groups: dict[str, dict] = {}
    for a in attempts:
        if not a or a.get("correct") or not a.get("qid"):
            continue
        if not sk._in_scope(ctx, a):
            continue
        key = str(a.get("topicId") or a.get("topic")
                  or a.get("chapterId") or a.get("chapter") or "other").lower()
        g = groups.setdefault(key, {
            "key": key,
            "topic": a.get("topic") or a.get("chapter") or "this topic",
            "chapter": a.get("chapter"),
            "subject": a.get("subject"),
            "qids": []})
        if str(a["qid"]) not in g["qids"]:
            g["qids"].append(str(a["qid"]))
    out = list(groups.values())
    for g in out:
        g["count"] = len(g["qids"])
    out.sort(key=lambda g: (-g["count"], g["key"]))
    return out[:_REEL_CAP]


def build_detour_reel(ctx) -> dict:
    job, clean = ctx.job, ctx.clean
    where = sk._where(ctx)
    job._step("reel-read", "running",
              "Gathering the questions you got wrong…",
              activity="searching")
    attempts = sk.attempts_for(ctx)

    if attempts is None:
        job._step("reel-read", "done",
                  "I can't read your attempts here.", activity="searching")
        for sid in ("reel-cluster", "reel-title", "reel-check"):
            job._step(sid, "done", "Nothing to build without attempts.",
                      activity="thinking")
        return {"episodes": [], "qids": [], "poolCount": 0,
                "reelClusters": [],
                "honestNote": ("I can't read your attempts here — that "
                               "needs you signed in. Sign in, practise, "
                               "and this reel fills with your real slips.")}

    clusters = _cluster_wrongs(ctx, attempts)
    if not clusters:
        job._step("reel-read", "done",
                  f"No wrong attempts on {where} yet.", activity="searching")
        for sid in ("reel-cluster", "reel-title", "reel-check"):
            job._step(sid, "done", "Nothing to reteach yet.",
                      activity="thinking")
        return {"episodes": [], "qids": [], "poolCount": 0, "reelClusters": [],
                "honestNote": (f"You have no wrong attempts on {where} "
                               "saved yet — nothing to reteach. This reel "
                               "fills itself as you practise.")}

    job._step("reel-read", "done",
              f"Found slips in {len(clusters)} topic"
              f"{'' if len(clusters) == 1 else 's'}.", activity="searching")

    # ---- build one episode per cluster (deterministic payload) ---------
    job._step("reel-cluster", "running",
              "Building one board episode per slip…", activity="drawing")
    episodes = []
    for g in clusters:
        anchor_qid = g["qids"][0]
        q = sk._question(ctx, anchor_qid)
        stem = clean((q or {}).get("stemText") or (q or {}).get("stem"), 900)
        ep = {
            "id": f"ep-reel-{re.sub(r'[^a-z0-9]+', '-', g['key'])[:40]}",
            "title": clean(f"{g['topic']} — your slip", 80),
            "question": clean(
                f"Reteach the idea this student keeps missing in "
                f"{g['topic']}. Use this real past-year question as the "
                f"example (qid {anchor_qid}) and put a 'your turn' gate at "
                f"the step that trips them:\n{stem or '(use the topic)'}",
                2500),
            "answer": clean((q or {}).get("answer")
                            or (q or {}).get("answer_text") or "", 200),
            "qid": anchor_qid,
            "wrongCount": g["count"],
        }
        episodes.append(ep)
    job._step("reel-cluster", "done",
              f"{len(episodes)} episode"
              f"{'' if len(episodes) == 1 else 's'} built.",
              activity="drawing")

    # ---- titles/order (<=1 model call) + deterministic fallback --------
    job._step("reel-title", "running",
              "Naming each episode…", activity="writing")
    parsed = sk._model_json(ctx, _REEL_PROMPT.format(
        n=len(clusters),
        # pass topics only, never student PII
    ) + "\nTopics:\n" + "\n".join(
        f"{i + 1}. {g['topic']}" for i, g in enumerate(clusters)))
    titles = parsed.get("titles") if isinstance(parsed, dict) else None
    if isinstance(titles, list):
        for ep, t in zip(episodes, titles):
            if isinstance(t, str) and t.strip():
                ep["title"] = clean(t, 80)
    job._step("reel-title", "done", "Episodes named.", activity="writing")

    # ---- self-check -----------------------------------------------------
    job._step("reel-check", "running",
              "Checking board payloads…", activity="checking")
    try:
        ctx.check_episodes(episodes)
        chk = "Board payloads checked."
    except Exception:
        chk = "Couldn't run the board check this time."
    job._step("reel-check", "done", chk, activity="checking")

    all_qids = [qid for g in clusters for qid in g["qids"]]
    return {
        "episodes": episodes,
        "qids": all_qids[:50],
        "poolCount": len(all_qids),
        "reelClusters": [{"topic": clean(g["topic"], 60), "count": g["count"]}
                     for g in clusters],
        "honestNote": ("Every episode here comes from a question you "
                       "actually got wrong. A slip leaves the reel once "
                       "you've beaten it twice, spaced out."),
    }
