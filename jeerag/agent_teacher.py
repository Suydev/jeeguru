"""Generation-side agent loop for the ask path (TRACK 9).

The teacher model decides what to fetch instead of being handed a guessed
passage set: it writes a short plan, calls tools (``search_notes`` /
``search_pyq_bank`` / ``open_page`` / ``open_page_image``), is graded against
the ORIGINAL question (CRAG-style, reusing
:func:`advanced_retrieve.crag_grade_passages`), and may re-plan ONCE with
different terms before teaching.

Bounds are hard: at most ``MAX_TOOL_ROUNDS`` tool rounds, at most
``MAX_RESEARCHES`` re-searches, every tool capped by ``tools.execute``'s 8 s
timeout.  The loop is transport-agnostic: it drives the existing ``TOOL <name>
{json}`` marker protocol, so it works with any text model.

``run_agent`` never raises: on any failure it returns ``None`` and the caller
keeps its existing spoon-fed retrieval path, so the passages fallback when the
LLM is unreachable behaves exactly as before.
"""
from __future__ import annotations

import json
import re

from . import advanced_retrieve, retrieve, tools

MAX_TOOL_ROUNDS = 3
MAX_RESEARCHES = 2
AGENT_TOOLS = ("search_notes", "search_pyq_bank", "open_page", "open_page_image",
               "web_search", "web_fetch")
# Honest live stage: emitted only while the named plan/tool/check is real.
TOOL_STAGES = {"search_notes": "searching", "search_pyq_bank": "searching",
               "web_search": "searching",
               "open_page": "reading", "open_page_image": "reading",
               "web_fetch": "reading"}
TOOL_RE = re.compile(r"^TOOL\s+([a-z_]+)\s+(\{.*\})\s*$", re.M)

PLAN_PROMPT = (
    "You are planning how to teach a student from a physics notes corpus.\n"
    "QUESTION: {question}\n\n"
    "Tools you may use:\n"
    "- search_notes {{\"query\": \"...\"}} — search the notes. Use the SHORT topic "
    "name (\"conical pendulum\"), not the student's whole sentence; long queries "
    "drift to the wrong chapter.\n"
    "- search_pyq_bank {{\"query\": \"...\"}} — past-year questions from the official bank.\n"
    "- open_page {{\"file\": \"...\", \"page\": N}} — read one page in full.\n"
    "- open_page_image {{\"file\": \"...\", \"page\": N}} — LOOK at a page/diagram.\n"
    "- web_search {{\"query\": \"...\"}} — current facts outside the notes only "
    "(exam dates, registrations, recent events). Do not use web for physics "
    "concepts the notes can cover.\n"
    "- web_fetch {{\"url\": \"...\"}} — read one web result page after web_search.\n\n"
    "Reply with ONLY one JSON object:\n"
    '{{"need": "what material this answer needs, one line", '
    '"steps": [{{"tool": "search_notes", "args": {{"query": "..."}}}}]}}\n'
    "At most {max_steps} steps. No prose, no code fence."
)

# Chapter names in the notes rarely match a student's wording. On a re-search
# the agent is shown the synonyms that actually name chapters in this corpus.
SYNONYMS = {
    "mechanics": ["motion", "dynamics", "laws of motion"],
    "rotational": ["rotation", "fixed axis rotation", "moment of inertia",
                   "rigid body"],
    "rotational mechanics": ["fixed axis rotation", "moment of inertia",
                             "rigid body rotation", "torque"],
    "circular": ["circular motion", "centripetal", "banking"],
    "pendulum": ["circular motion", "simple harmonic motion", "oscillations"],
    "electricity": ["current electricity", "electrostatics", "capacitors"],
    "magnetism": ["magnetic effects of current", "electromagnetic induction"],
    "optics": ["ray optics", "wave optics", "interference"],
    "heat": ["thermodynamics", "calorimetry", "kinetic theory"],
    "waves": ["string waves", "sound waves", "wave motion"],
    "modern": ["photoelectric effect", "atomic structure", "nuclei"],
    "energy": ["work power energy", "work energy theorem"],
    "momentum": ["centre of mass and momentum", "collisions"],
    "gravity": ["gravitation", "orbital motion"],
    "fluids": ["fluid mechanics", "hydrostatics", "bernoulli"],
}


def expand_terms(question: str) -> list[str]:
    """Chapter-name synonyms for the words in ``question`` (corpus wording)."""
    low = " " + question.lower() + " "
    out: list[str] = []
    for term, alts in SYNONYMS.items():
        if term in low:
            for alt in alts:
                if alt not in out:
                    out.append(alt)
    return out[:8]


REPLAN_PROMPT = (
    "Your search did not find the material.\n"
    "QUESTION: {question}\n"
    "Already tried: {tried}\n"
    "Verdict on what you gathered: {label}\n"
    "In these notes the topic is usually filed under: {synonyms}\n\n"
    "Re-plan ONCE with DIFFERENT terms — a different chapter name, the "
    "underlying concept, or a shorter phrase. Do not repeat a tried query. "
    "If the question asks for current facts outside the notes, use web_search.\n"
    "Reply with ONLY one JSON object:\n"
    '{{"need": "...", "steps": [{{"tool": "search_notes", "args": {{"query": "..."}}}}]}}\n'
    "At most {max_steps} steps. No prose, no code fence."
)


def _parse_plan(raw: str, max_steps: int) -> dict | None:
    """Read a plan from the model's reply: JSON object, or TOOL marker lines."""
    text = (raw or "").strip()
    if text.startswith("```"):
        text = re.sub(r"^```[a-z]*\s*|\s*```$", "", text).strip()
    start, end = text.find("{"), text.rfind("}")
    if start != -1 and end > start:
        try:
            data = json.loads(text[start:end + 1])
            steps = []
            for step in (data.get("steps") or [])[:max_steps]:
                name = str(step.get("tool", ""))
                args = step.get("args")
                if name in AGENT_TOOLS and isinstance(args, dict):
                    steps.append({"tool": name, "args": args})
            if steps:
                return {"need": str(data.get("need", ""))[:300], "steps": steps}
        except Exception:
            pass
    steps = []
    for name, args_json in TOOL_RE.findall(text):
        if name in AGENT_TOOLS:
            try:
                args = json.loads(args_json)
            except Exception:
                continue
            if isinstance(args, dict):
                steps.append({"tool": name, "args": args})
    if steps:
        return {"need": "", "steps": steps[:max_steps]}
    return None


# Exam-administration words only: physics wording ("current electricity",
# "applications of ...") and bare years ("JEE Main 2022 question") must not match.
_CURRENT_FACT_RE = re.compile(
    r"\b(registration|admit card|exam dates?|application form|deadline|"
    r"notification|counselling|current events?|latest news)\b", re.I)


def _current_fact_question(question: str) -> bool:
    """Clearly outside the notes: exam administration / current events."""
    return bool(_CURRENT_FACT_RE.search(question or ""))


def _notes_first(plan: dict, question: str) -> dict:
    """Keep web off the first pass unless the ask is clearly current/outside notes."""
    if _current_fact_question(question):
        return plan
    steps = [s for s in plan.get("steps", [])
             if s.get("tool") not in ("web_search", "web_fetch")]
    if not steps:
        steps = [{"tool": "search_notes", "args": {"query": question[:80]}}]
    plan = dict(plan)
    plan["steps"] = steps
    return plan


def _fallback_plan(question: str) -> dict:
    """Plan used when the model cannot produce one: notes first, web for current facts."""
    if _current_fact_question(question):
        return {"need": "current web information outside the notes",
                "steps": [{"tool": "web_search", "args": {"query": question[:120]}}],
                "source": "fallback"}
    return {"need": "notes covering the question",
            "steps": [{"tool": "search_notes", "args": {"query": question[:80]}}],
            "source": "fallback"}


def _page_passage(file: str, page: int) -> dict | None:
    """Full page text for the final teaching context (tool payloads are capped)."""
    try:
        page_data = retrieve.page_text(file, page)
    except Exception:
        return None
    if not page_data or not (page_data.get("text") or "").strip():
        return None
    return {"file": file, "page": page, "topic": "",
            "text": page_data["text"], "source": "agent"}


def _harvest(name: str, payload: dict, gathered: dict) -> None:
    """Turn one tool payload into evidence: passages, bank questions, vision text."""
    if not isinstance(payload, dict) or not payload.get("ok"):
        return
    for hit in payload.get("passages") or []:
        key = (hit.get("file"), hit.get("page"))
        if not key[0] or key in gathered["seen"]:
            continue
        gathered["seen"].add(key)
        full = _page_passage(key[0], int(key[1]))
        row = full or {
            "file": key[0], "page": key[1], "topic": hit.get("topic", ""),
            "text": hit.get("text", ""), "source": "agent"}
        # The hit that found this page carries the search scores; keep them
        # (and the hit's topic) on the gathered row so the relevance floor
        # in webapp.answer_retrieval grades agent-gathered pages exactly
        # like direct search rows. Dropping them made every agent row
        # ungradable, which silently disabled the floor on this path.
        for field in retrieve.PROVENANCE_FIELDS:
            if row.get(field) is None and hit.get(field) is not None:
                row[field] = hit[field]
        if not row.get("topic"):
            row["topic"] = hit.get("topic", "")
        gathered["passages"].append(row)
    if name == "open_page" and payload.get("file"):
        key = (payload["file"], payload.get("page"))
        if key not in gathered["seen"]:
            gathered["seen"].add(key)
            full = _page_passage(key[0], int(key[1] or 1))
            if full:
                gathered["passages"].append(full)
    for question in payload.get("questions") or []:
        if question.get("qid") and question["qid"] not in gathered["qids"]:
            gathered["qids"].add(question["qid"])
            gathered["pyq"].append(question)
    if name == "web_search":
        for result in payload.get("results") or []:
            url = result.get("url")
            if not url or url in gathered["web_urls"]:
                continue
            gathered["web_urls"].add(url)
            gathered["web"].append({"title": result.get("title", ""),
                                     "url": url,
                                     "text": result.get("snippet", ""),
                                     "source": "WEB"})
    if name == "web_fetch" and payload.get("url") and payload.get("text"):
        url = payload["url"]
        fetched = {"title": payload.get("title", ""), "url": url,
                   "text": payload["text"], "source": "WEB"}
        replaced = False
        for i, item in enumerate(gathered["web"]):
            if item.get("url") == url:
                gathered["web"][i] = fetched
                replaced = True
                break
        if not replaced:
            gathered["web_urls"].add(url)
            gathered["web"].append(fetched)
    if payload.get("vision_text"):
        gathered["vision"].append({
            "file": payload.get("file"), "page": payload.get("page"),
            "text": payload["vision_text"],
            "vision_available": bool(payload.get("vision_available"))})
    for diagram in payload.get("diagrams") or []:
        if diagram not in gathered["diagrams"]:
            gathered["diagrams"].append(diagram)


def _run_steps(steps, gathered, state, on_event) -> None:
    """Execute plan steps inside the hard round bound, emitting tool events."""
    for step in steps:
        if state["rounds"] >= MAX_TOOL_ROUNDS:
            return
        state["rounds"] += 1
        name, args = step["tool"], dict(step["args"])
        tool_id = f"a{state['rounds']}"
        state["tried"].append(f"{name}({json.dumps(args, ensure_ascii=False)[:80]})")
        on_event("tool", {"id": tool_id, "name": name, "args": args,
                          "agent": True, "round": state["rounds"],
                          "stage": TOOL_STAGES.get(name, "searching")})
        try:
            payload = tools.execute(name, args, timeout_s=8)
        except Exception as exc:  # tool boundary must not break the lesson
            payload = {"ok": False, "error": f"{type(exc).__name__}: {exc}"}
        _harvest(name, payload, gathered)
        on_event("tool_result", {
            "id": tool_id, "name": name, "agent": True,
            "stage": TOOL_STAGES.get(name, "searching"),
            "ok": bool(payload.get("ok")),
            "summary": {"passages": len(payload.get("passages") or []),
                        "questions": len(payload.get("questions") or []),
                        "web": len(payload.get("results") or []) +
                               int(bool(name == "web_fetch" and payload.get("text"))),
                        "vision": bool(payload.get("vision_text"))},
            "payload": payload})


_STOP = {"the", "and", "for", "with", "from", "that", "this", "what", "how",
         "why", "when", "where", "which", "does", "are", "was", "its", "you",
         "can", "please", "explain", "derive", "formula", "give", "about",
         "into", "process", "style", "problem", "question", "jee", "main",
         "advanced", "some", "show", "tell", "find"}


def _terms(text: str) -> set:
    return {t.lower() for t in re.findall(r"[A-Za-z]{3,}", text or "")} - _STOP


def _overlap_floor(question: str, passages: list) -> bool:
    """Offline relevance floor used only when the grader is inconclusive.

    ``crag_grade_passages`` returns UNASSESSED whenever the LLM lane is down;
    accepting that as satisfied lets an off-topic page through. A passage
    passes when it shares >= min(2, |question terms|) content words with the
    ORIGINAL question. Generic: no topic-specific words.
    """
    q_terms = _terms(question)
    if not q_terms:
        return bool(passages)
    need = min(2, len(q_terms))
    return any(len(q_terms & _terms((h.get("text") or "") + " " +
                                    (h.get("topic") or ""))) >= need
               for h in passages[:8])


def _satisfaction(question: str, gathered: dict, cfg: dict, round_no: int,
                  on_event) -> dict:
    """Grade gathered evidence against the ORIGINAL question (CRAG-style)."""
    passages = gathered["passages"]
    web = gathered["web"]
    if not passages and not gathered["pyq"]:
        verdict = {"label": "UNASSESSED" if web else "EMPTY", "grades": [],
                   "should_rewrite": not bool(web)}
    else:
        try:
            verdict = advanced_retrieve.crag_grade_passages(question, passages, cfg)
        except Exception:
            verdict = {"label": "UNASSESSED", "grades": [], "should_rewrite": False}
    label = verdict.get("label")
    floor = label == "UNASSESSED"
    web_relevant = _overlap_floor(question, web) if web else False
    satisfied = (label == "RELEVANT" or
                 (floor and (_overlap_floor(question, passages) or web_relevant)))
    out = {"label": label, "satisfied": satisfied, "floor": floor,
           "should_rewrite": bool(verdict.get("should_rewrite")) or not satisfied,
           "round": round_no, "passages": len(passages), "web": len(web),
           "grades": verdict.get("grades", [])}
    out["stage"] = "checking"
    on_event("agent_satisfaction", out)
    return out


def run_agent(question: str, cfg: dict, chat, on_event=None) -> dict | None:
    """Plan, fetch, check, optionally re-plan once; return gathered evidence.

    ``chat(messages, temperature, max_tokens) -> str`` is injected so the loop
    is testable without the LLM lane.  Returns ``None`` when the model cannot
    be reached at all, so the caller falls back to the existing path.
    """
    emit = on_event or (lambda event, data: None)
    gathered = {"passages": [], "pyq": [], "diagrams": [], "vision": [],
                "web": [], "seen": set(), "qids": set(), "web_urls": set()}
    state = {"rounds": 0, "tried": []}

    try:
        raw = chat([{"role": "user", "content": PLAN_PROMPT.format(
            question=question[:500], max_steps=MAX_TOOL_ROUNDS)}], 0.0, 400)
    except Exception:
        return None
    plan = _parse_plan(raw or "", MAX_TOOL_ROUNDS) or _fallback_plan(question)
    plan = _notes_first(plan, question)
    emit("agent_plan", {"need": plan.get("need", ""), "steps": plan["steps"],
                        "source": plan.get("source", "model"),
                        "stage": "deriving",
                        "max_rounds": MAX_TOOL_ROUNDS})
    _run_steps(plan["steps"], gathered, state, emit)

    verdict = _satisfaction(question, gathered, cfg, 1, emit)
    researches = 0
    while (not verdict["satisfied"] and researches < MAX_RESEARCHES
           and state["rounds"] < MAX_TOOL_ROUNDS):
        researches += 1
        try:
            synonyms = expand_terms(question)
            raw = chat([{"role": "user", "content": REPLAN_PROMPT.format(
                question=question[:500], tried="; ".join(state["tried"])[:400],
                label=verdict["label"],
                synonyms=", ".join(synonyms) or "(no close chapter match)",
                max_steps=MAX_TOOL_ROUNDS - state["rounds"])}], 0.3, 400)
        except Exception:
            break
        replan = _parse_plan(raw or "", MAX_TOOL_ROUNDS - state["rounds"])
        if not replan:
            break
        emit("agent_replan", {"need": replan.get("need", ""),
                             "steps": replan["steps"], "attempt": researches,
                             "stage": "checking",
                             "after_label": verdict["label"]})
        _run_steps(replan["steps"], gathered, state, emit)
        verdict = _satisfaction(question, gathered, cfg, researches + 1, emit)

    passages = gathered["passages"]
    return {
        "passages": passages,
        "diagrams": gathered["diagrams"] or (
            retrieve.diagrams_for(passages) if passages else []),
        "pyq": gathered["pyq"],
        "vision": gathered["vision"],
        "web": gathered["web"],
        "plan": plan,
        "tool_rounds": state["rounds"],
        "researches": researches,
        "evidence": {"label": verdict["label"], "grades": verdict["grades"]},
        "satisfaction": verdict,
        "method": "agent_teacher",
        "loops": 1 + researches,
        "reranked": False,
        "query_variants": [question],
        "trace": state["tried"],
    }
