"""Generation-side agent loop for the ask path (TRACK 9).

The teacher model decides what to fetch instead of being handed a guessed
passage set: it writes a short plan, calls tools (``search_notes`` /
``search_pyq_bank`` / ``find_similar_pyqs`` / ``make_practice_set`` /
``make_twin`` / ``open_page`` / ``open_page_image``), is graded against
the ORIGINAL question (CRAG-style, reusing
:func:`advanced_retrieve.crag_grade_passages`), and may re-plan ONCE with
different terms before teaching.  Gathered PYQs count as evidence, and a
practice ask is planned bank-first, so "the notes don't cover it" can
never end the turn: the teaching call always runs.

Bounds are hard: at most ``MAX_TOOL_ROUNDS`` tool rounds, at most
``MAX_RESEARCHES`` re-searches, every tool capped by ``tools.execute``'s 8 s
timeout.  The loop is transport-agnostic: it drives the existing ``TOOL <name>
{json}`` marker protocol, so it works with any text model.

``run_agent`` never raises: on any failure it returns ``None`` and the caller
keeps its existing spoon-fed retrieval path, so the passages fallback when the
LLM is unreachable behaves exactly as before.

Web tools are the planner's choice, never a gate: no question shape and no
notes-coverage rule may add or strip a ``web_search`` / ``web_fetch`` step.
On the ask path they are NOT executed on the server (the free providers
answer in the student's browser, not from the server's network); instead
``run_agent`` collects them into ``pending_web`` and the caller pauses the
ask, lets the browser run them, and resumes with the results as evidence.
``web_mode="server"`` keeps the old direct execution for offline tests of
the server-side plumbing, and ``web_mode="fulfilled"`` skips web steps
whose results the browser has already supplied.
"""
from __future__ import annotations

import json
import re

from . import advanced_retrieve, retrieve, tools

MAX_TOOL_ROUNDS = 3
MAX_RESEARCHES = 2
# Output budget for the plan / re-plan calls. These calls must return a
# complete JSON plan; on reasoning-heavy models a small fixed cap is
# spent entirely on hidden reasoning and the call returns EMPTY — which
# used to kill the agent silently (run_agent caught it and the ask fell
# back to the plain path, no error anywhere). There is no fixed number
# any more: the budget derives from the ACTIVE model's own limits via
# jeeguru.llm.limits (its stated maximum output, or the window minus
# this call's input). A cap is a ceiling, not a target — a model that
# finishes early simply stops.
def plan_max_tokens(cfg, messages=None):
    from .llm import limits
    return limits.output_cap(cfg, messages)
AGENT_TOOLS = ("search_notes", "search_pyq_bank", "find_similar_pyqs",
               "make_practice_set", "make_twin",
               "open_page", "open_page_image",
               "web_search", "web_fetch")
# Tools that interrogate the PYQ bank (the practice side of the corpus).
BANK_TOOLS = ("search_pyq_bank", "find_similar_pyqs", "make_practice_set")
# The exact label a generated twin question must carry (never dress a
# generated question as a real past-paper question).
TWIN_LABEL = "Generated practice question — not from a past paper."
# Honest live stage: emitted only while the named plan/tool/check is real.
TOOL_STAGES = {"search_notes": "searching", "search_pyq_bank": "searching",
               "find_similar_pyqs": "finding_pyqs",
               "make_practice_set": "preparing_set", "make_twin": "creating",
               "web_search": "searching",
               "open_page": "reading", "open_page_image": "reading",
               "web_fetch": "reading"}
TOOL_RE = re.compile(r"^TOOL\s+([a-z_]+)\s+(\{.*\})\s*$", re.M)

PLAN_PROMPT = (
    "You are planning how to teach a student from a JEE Physics, Chemistry and Maths notes and Concept Sheets corpus.\n"
    "QUESTION: {question}\n\n"
    "Tools you may use:\n"
    "- search_notes {{\"query\": \"...\"}} — search the notes. Use the SHORT topic "
    "name (\"conical pendulum\"), not the student's whole sentence; long queries "
    "drift to the wrong chapter.\n"
    "- search_pyq_bank {{\"query\": \"...\"}} — past-year questions from the official bank. "
    "Optional exact filters: chapter, exam, subject, qtype, year.\n"
    "- find_similar_pyqs {{\"question\": \"...\"}} — past-year questions similar to a "
    "question or topic: the tool for every PYQ / practice / similar-questions ask.\n"
    "- make_practice_set {{\"qids\": [...]}} or {{\"query\": \"...\"}} — turn bank "
    "questions into the practice set attached to your answer.\n"
    "- make_twin {{}} — LAST resort only: after bank searches returned NO questions, "
    "authorises you to compose ONE fresh practice question (with solution, clearly "
    "labelled as generated) in the answer. Refused while the bank has matches.\n"
    "If the student asks for PYQs, practice or similar questions, plan "
    "find_similar_pyqs FIRST.\n"
    "If the student asks to revise a chapter, learn every/all concepts of a "
    "chapter, or continue a revision with remaining topics named, plan "
    "search_notes FIRST with the chapter name (and the next remaining topic "
    "when one is named), so the answer can open with the full chapter map "
    "and teach the next part — never plan only a few topics.\n"
    "- open_page {{\"file\": \"...\", \"page\": N}} — read one page in full.\n"
    "- open_page_image {{\"file\": \"...\", \"page\": N}} — LOOK at a page/diagram.\n"
    "- web_search {{\"query\": \"...\"}} — search the open web (it runs in the "
    "student's own browser). Use it whenever the web would genuinely add "
    "something: current facts (exam dates, registrations, recent events), a "
    "second source, or a cross-check of a claim — including for topics the "
    "notes cover, when a web check would make the answer surer. The notes "
    "stay the grounding for theory. A search costs the student a short wait, "
    "so spend it when it earns its place, not by default.\n"
    "- web_fetch {{\"url\": \"...\"}} — read one web page (a web_search result, "
    "or a specific page you need) in the student's browser.\n\n"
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
    "If what is missing lives outside the notes — a current fact, a second "
    "source, a cross-check — use web_search. "
    "For a practice/PYQ ask, widen through the bank (topic, then chapter, "
    "then find_similar_pyqs); if the bank still has nothing, end the plan "
    "with make_twin {{}}.\n"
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


# Web tools: the planner's choice. On the ask path they run in the
# student's browser (the providers answer there), so run_agent collects
# them as pending requests instead of executing them server-side.
WEB_TOOLS = ("web_search", "web_fetch")
MAX_PENDING_WEB = 3

# Search tools (Slice 3): when the student's browser holds the index,
# these run there — the server collects them as pending_search and the
# ask pauses, exactly like web tools. Server execution stays the
# fallback (search_mode="server": older clients, kill switch, tests).
SEARCH_TOOLS = ("search_notes", "search_pyq_bank", "find_similar_pyqs",
                "make_practice_set")
MAX_PENDING_SEARCH = 6


def _pending_entry(name: str, args: dict) -> dict | None:
    """One browser-executable web request from a planned web step."""
    if name == "web_search":
        query = str(args.get("query") or "").strip()
        return {"tool": "web_search", "query": query[:300]} if query else None
    if name == "web_fetch":
        url = str(args.get("url") or "").strip()
        if url.startswith(("http://", "https://")):
            return {"tool": "web_fetch", "url": url[:2000]}
    return None


# Practice intent: the ask is FOR past-year questions, not for an
# explanation the notes should ground. Deliberately narrow — explanation
# asks that merely mention a paper ("the JEE Main 2022 question on...")
# are solved-question asks, not practice asks, and stay notes-first.
_PYQ_INTENT_RE = re.compile(
    r"\b(pyqs?|past[-\s]year|previous[-\s]year|practice|similar|"
    r"more questions|questions like|like this|like these|drill)\b", re.I)


def _pyq_intent(question: str) -> bool:
    """True when the student is asking for PYQs / practice, not teaching."""
    return bool(_PYQ_INTENT_RE.search(question or ""))


def _pyq_first(plan: dict, question: str) -> dict:
    """Bank first for practice asks: a PYQ ask must not die in the notes.

    Guarantees a find_similar_pyqs step exists (inserted with the student's
    own question when the planner forgot the bank) and moves every bank
    step ahead of the notes steps, keeping the planner's order otherwise.
    """
    if not _pyq_intent(question):
        return plan
    steps = list(plan.get("steps", []))
    if not any(s.get("tool") in BANK_TOOLS for s in steps):
        steps.insert(0, {"tool": "find_similar_pyqs",
                         "args": {"question": question[:300]}})
    bank = [s for s in steps if s.get("tool") in BANK_TOOLS]
    rest = [s for s in steps if s.get("tool") not in BANK_TOOLS]
    plan = dict(plan)
    plan["steps"] = bank + rest
    return plan


# Revision intent: a whole-chapter course ("revise Thermodynamics",
# "every concept of Solutions"), including the Continue message the UI
# sends with the remaining topics named. Deliberately matched on the
# ask's shape, not on chapter names, so it works for every subject.
_REVISION_INTENT_RE = re.compile(
    r"\b(revis(?:e|ion|ing)|(?:every|all|each)(?:\s+\w+){0,2}\s+concepts?|"
    r"whole chapter|full chapter|entire chapter|complete chapter|"
    r"chapter revision|remaining topics|poora chapter|pura chapter|"
    r"sab (?:topics|concepts)|saare topics|"
    r"chapter (?:khatam|samjhao|padhao)|"
    r"(?:teach|explain|learn|study)(?:\s+me)?(?:\s+\w+){0,5}\s+"
    r"(?:deeply|in depth|fully)|"
    r"(?:teach|explain|summarise|summarize)(?:\s+\w+){0,4}\s+chapter)\b",
    re.I)


def _revision_intent(question: str) -> bool:
    """True when the student wants a whole-chapter revision course."""
    return bool(_REVISION_INTENT_RE.search(question or ""))


def _revision_first(plan: dict, question: str) -> dict:
    """Notes first for revision asks: the chapter map needs the chapter.

    Guarantees a search_notes step exists (inserted with the student's
    own words when the planner planned only bank/web steps) and moves
    notes steps ahead of the rest, keeping the planner's order otherwise.
    """
    if not _revision_intent(question):
        return plan
    steps = list(plan.get("steps", []))
    if not any(s.get("tool") == "search_notes" for s in steps):
        steps.insert(0, {"tool": "search_notes",
                         "args": {"query": question[:120]}})
    notes = [s for s in steps if s.get("tool") == "search_notes"]
    rest = [s for s in steps if s.get("tool") != "search_notes"]
    plan = dict(plan)
    plan["steps"] = notes + rest
    return plan


def _fallback_plan(question: str) -> dict:
    """Plan used when the model cannot produce one: notes first, web for current facts."""
    if _current_fact_question(question):
        return {"need": "current web information outside the notes",
                "steps": [{"tool": "web_search", "args": {"query": question[:120]}}],
                "source": "fallback"}
    need = ("the full chapter map and next revision part"
            if _revision_intent(question) else "notes covering the question")
    return {"need": need,
            "steps": [{"tool": "search_notes", "args": {"query": question[:120]}}],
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
    if payload.get("twin_authorised"):
        gathered["twin"] = True
    if payload.get("vision_text"):
        gathered["vision"].append({
            "file": payload.get("file"), "page": payload.get("page"),
            "text": payload["vision_text"],
            "vision_available": bool(payload.get("vision_available"))})
    for diagram in payload.get("diagrams") or []:
        if diagram not in gathered["diagrams"]:
            gathered["diagrams"].append(diagram)


def _twin_gate(gathered: dict, state: dict) -> dict:
    """make_twin is a gate, not a search: it opens only when the bank was
    genuinely searched and genuinely returned nothing. The payload either
    authorises ONE generated twin for the teaching turn or explains, in
    terms the planner can act on, why it stays shut."""
    if gathered.get("twin"):
        return {"ok": False,
                "error": "a twin is already authorised for this answer"}
    if not state.get("bank_tried"):
        return {"ok": False,
                "error": "make_twin is locked until the PYQ bank has been "
                         "searched",
                "hint": "call find_similar_pyqs or search_pyq_bank first"}
    if gathered.get("pyq"):
        return {"ok": False,
                "error": "the bank already returned questions — teach with "
                         "those, not a generated twin"}
    return {"ok": True, "twin_authorised": True, "label": TWIN_LABEL,
            "note": "Compose ONE fresh similar question with its full "
                    "solution in the answer, labelled exactly: " + TWIN_LABEL}


def _run_steps(steps, gathered, state, on_event, web_mode="browser",
               cfg=None, search_mode="server") -> None:
    """Execute plan steps inside the hard round bound, emitting tool events.

    Web steps follow ``web_mode``: "browser" (the ask path) collects them
    into ``state["pending_web"]`` for the student's browser to run — the
    tool event still fires, so the UI shows the search stage at the moment
    of the agent's decision; "fulfilled" skips them (the browser already
    supplied the results, merged by the caller); "server" executes them
    here (offline plumbing tests only).
    """
    for step in steps:
        if state["rounds"] >= MAX_TOOL_ROUNDS:
            return
        name, args = step["tool"], dict(step["args"])
        if name in WEB_TOOLS and web_mode == "fulfilled":
            continue
        state["rounds"] += 1
        if name in BANK_TOOLS:
            state["bank_tried"] = True
        tool_id = f"a{state['rounds']}"
        state["tried"].append(f"{name}({json.dumps(args, ensure_ascii=False)[:80]})")
        on_event("tool", {"id": tool_id, "name": name, "args": args,
                          "agent": True, "round": state["rounds"],
                          "stage": TOOL_STAGES.get(name, "searching")})
        if name in WEB_TOOLS and web_mode == "browser":
            entry = _pending_entry(name, args)
            if entry and entry not in state["pending_web"] \
                    and len(state["pending_web"]) < MAX_PENDING_WEB:
                state["pending_web"].append(entry)
            continue
        if name in SEARCH_TOOLS and search_mode == "browser":
            entry = {"tool": name, "args": args}
            if entry not in state["pending_search"] \
                    and len(state["pending_search"]) < MAX_PENDING_SEARCH:
                state["pending_search"].append(entry)
            continue
        if name == "make_twin":
            payload = _twin_gate(gathered, state)
        else:
            try:
                payload = tools.execute(name, args, timeout_s=8, cfg=cfg)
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
                        "vision": bool(payload.get("vision_text")),
                        "twin": bool(payload.get("twin_authorised"))},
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
               for h in passages)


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
    # Gathered bank questions are evidence in their own right: a practice
    # ask answered from real PYQs is satisfied even with zero notes
    # passages — grading it on passages alone was the dead end.
    satisfied = (label == "RELEVANT" or
                 (floor and (_overlap_floor(question, passages) or web_relevant))
                 or bool(gathered["pyq"]))
    out = {"label": label, "satisfied": satisfied, "floor": floor,
           "should_rewrite": bool(verdict.get("should_rewrite")) or not satisfied,
           "round": round_no, "passages": len(passages), "web": len(web),
           "pyq": len(gathered["pyq"]),
           "grades": verdict.get("grades", [])}
    out["stage"] = "checking"
    on_event("agent_satisfaction", out)
    return out


def run_agent(question: str, cfg: dict, chat, on_event=None,
              web_mode="browser", search_mode="server") -> dict | None:
    """Plan, fetch, check, optionally re-plan once; return gathered evidence.

    ``chat(messages, temperature, max_tokens) -> str`` is injected so the loop
    is testable without the LLM lane.  Returns ``None`` when the model cannot
    be reached at all, so the caller falls back to the existing path.
    ``web_mode`` steers planned web steps (see ``_run_steps``); the result's
    ``pending_web`` lists the browser web requests the planner chose, if any.
    """
    emit = on_event or (lambda event, data: None)
    gathered = {"passages": [], "pyq": [], "diagrams": [], "vision": [],
                "web": [], "seen": set(), "qids": set(), "web_urls": set(),
                "twin": False}
    state = {"rounds": 0, "tried": [], "bank_tried": False,
             "pending_web": [], "pending_search": []}

    plan_messages = [{"role": "user", "content": PLAN_PROMPT.format(
        question=question[:500], max_steps=MAX_TOOL_ROUNDS)}]
    try:
        raw = chat(plan_messages, 0.0, plan_max_tokens(cfg, plan_messages))
    except Exception:
        return None
    plan = _parse_plan(raw or "", MAX_TOOL_ROUNDS) or _fallback_plan(question)
    plan = _revision_first(_pyq_first(plan, question), question)
    emit("agent_plan", {"need": plan.get("need", ""), "steps": plan["steps"],
                        "source": plan.get("source", "model"),
                        "stage": "deriving",
                        "max_rounds": MAX_TOOL_ROUNDS})
    _run_steps(plan["steps"], gathered, state, emit, web_mode, cfg=cfg,
               search_mode=search_mode)

    verdict = _satisfaction(question, gathered, cfg, 1, emit)
    researches = 0
    # Awaiting the browser's web results ends this pass: the satisfaction
    # check cannot judge evidence that has not arrived yet, and re-planning
    # around the gap only burns rounds. The resumed pass re-plans with the
    # web evidence merged, and its own check runs there.
    while (not verdict["satisfied"] and researches < MAX_RESEARCHES
           and state["rounds"] < MAX_TOOL_ROUNDS
           and not (web_mode == "browser" and state["pending_web"])
           and not (search_mode == "browser" and state["pending_search"])):
        researches += 1
        try:
            synonyms = expand_terms(question)
            replan_messages = [{"role": "user", "content": REPLAN_PROMPT.format(
                question=question[:500], tried="; ".join(state["tried"])[:400],
                label=verdict["label"],
                synonyms=", ".join(synonyms) or "(no close chapter match)",
                max_steps=MAX_TOOL_ROUNDS - state["rounds"])}]
            raw = chat(replan_messages, 0.3,
                       plan_max_tokens(cfg, replan_messages))
        except Exception:
            break
        replan = _parse_plan(raw or "", MAX_TOOL_ROUNDS - state["rounds"])
        if not replan:
            break
        replan = _revision_first(_pyq_first(replan, question), question)
        emit("agent_replan", {"need": replan.get("need", ""),
                             "steps": replan["steps"], "attempt": researches,
                             "stage": "checking",
                             "after_label": verdict["label"]})
        _run_steps(replan["steps"], gathered, state, emit, web_mode, cfg=cfg,
                   search_mode=search_mode)
        verdict = _satisfaction(question, gathered, cfg, researches + 1, emit)

    passages = gathered["passages"]
    return {
        "passages": passages,
        "diagrams": gathered["diagrams"] or (
            retrieve.diagrams_for(passages) if passages else []),
        "pyq": gathered["pyq"],
        "vision": gathered["vision"],
        "web": gathered["web"],
        "pending_web": state["pending_web"],
        "pending_search": state["pending_search"],
        "twin_authorised": bool(gathered.get("twin")),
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
