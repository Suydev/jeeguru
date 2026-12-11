"""QIS live teacher round generation (wiring layer, 2026-12-11).

One model turn = one round of at most 6 board actions. The browser
modules in web/src/components/qis/live/ own the board rules; this
module mirrors the safety-critical subset server-side (tool names,
caps, strip rule, answer guard) so a bad round never reaches a
student even if the client is old. Behind JEEGURU_QIS_LIVE flag.
"""
import json
import os
import re

from . import agent_notes

TOOLS = {"speak", "write_line", "draw", "highlight", "mark_option",
         "ask_gate", "open_detour", "close_detour", "pin_image",
         "fix", "finish"}
CAPS = {"say": 240, "text": 90, "tex": 160, "prompt": 160,
        "hint": 160, "optionText": 60, "title": 60, "caption": 80,
        "answerTex": 80, "keyPoint": 120, "primitives": 24}
BANNED = re.compile(r"ambarish|youtube|youtu\.be|\\href|\\includegraphics", re.I)
SAY_FORBIDDEN = re.compile(r"[\\$^_{}]")
ROLES = {"given", "find", "derivation", "key-point", "correct", "wrong"}
MAX_ROUNDS = 40
MAX_DOUBTS = 6


def enabled(cfg=None):
    cfg = cfg or {}
    v = str(cfg.get("qis_live") or os.environ.get("JEEGURU_QIS_LIVE") or "")
    return v.strip().lower() in ("1", "true", "on", "yes")


def _s(v):
    return v.strip() if isinstance(v, str) and v.strip() else None


def _check_say(a, errors):
    say = _s(a.get("say"))
    if not say:
        errors.append("say is required")
        return
    if len(say) > CAPS["say"]:
        errors.append("say too long")
    if SAY_FORBIDDEN.search(say):
        errors.append("say must be spoken words only")
    if BANNED.search(say):
        errors.append("say contains banned name/link")
    for why in agent_notes.spoken_violations(say, a.get("text") or ""):
        errors.append(why)


def validate_action(raw):
    """Return (action_or_None, errors). Mirrors live.ts validateAction."""
    if not isinstance(raw, dict):
        return None, ["action is not an object"]
    a = raw
    if a.get("tool") not in TOOLS:
        name = a.get("name")
        if name in TOOLS and isinstance(a.get("args"), dict):
            a = {"tool": name, **a["args"]}
        else:
            return None, [f"unknown tool {a.get('tool') or name!r}"]
    tool = a["tool"]
    errors = []
    for field in ("text", "tex", "prompt", "title", "caption", "keyPoint"):
        v = a.get(field)
        if isinstance(v, str) and BANNED.search(v):
            errors.append(f"{field} contains banned name/link")
    if tool != "ask_gate":
        _check_say(a, errors)
    if tool == "write_line":
        if a.get("role") not in ROLES:
            errors.append("write_line role invalid")
        if not (_s(a.get("text")) or _s(a.get("tex"))):
            errors.append("write_line needs text or tex")
        for f in ("text", "tex"):
            if isinstance(a.get(f), str) and len(a[f]) > CAPS[f]:
                errors.append(f"{f} too long")
    elif tool == "draw":
        prims = a.get("primitives")
        if not isinstance(prims, list) or not prims:
            errors.append("draw needs primitives")
        elif len(prims) > CAPS["primitives"]:
            errors.append("too many primitives")
        if a.get("height") not in ("S", "M", "L"):
            errors.append("draw height invalid")
    elif tool == "ask_gate":
        if a.get("kind") not in ("gate", "focus", "check-in"):
            errors.append("ask_gate kind invalid")
        if not _s(a.get("prompt")) or len(a["prompt"]) > CAPS["prompt"]:
            errors.append("ask_gate prompt invalid")
        opts = a.get("options")
        if opts is not None and (not isinstance(opts, list) or len(opts) > 4
                                 or any(not _s(o) or len(o) > CAPS["optionText"] for o in opts)):
            errors.append("ask_gate options invalid")
    elif tool == "mark_option":
        if a.get("option") not in ("A", "B", "C", "D"):
            errors.append("mark_option option invalid")
        if a.get("mark") not in ("eliminate", "correct", "student-marked", "restore"):
            errors.append("mark_option mark invalid")
    elif tool == "open_detour":
        if not _s(a.get("title")) or len(a["title"]) > CAPS["title"]:
            errors.append("open_detour title invalid")
    elif tool == "pin_image":
        if not _s(a.get("imageId")):
            errors.append("pin_image imageId required")
    elif tool == "fix":
        if not _s(a.get("targetId")):
            errors.append("fix targetId required")
        if a.get("action") not in ("strike", "replace-line", "redraw"):
            errors.append("fix action invalid")
    elif tool == "finish":
        if not _s(a.get("answerTex")) or len(a["answerTex"]) > CAPS["answerTex"]:
            errors.append("finish answerTex invalid")
        if not _s(a.get("keyPoint")) or len(a["keyPoint"]) > CAPS["keyPoint"]:
            errors.append("finish keyPoint invalid")
        if a.get("option") is not None and a["option"] not in ("A", "B", "C", "D"):
            errors.append("finish option invalid")
    elif tool == "highlight":
        if not isinstance(a.get("target"), dict):
            errors.append("highlight target required")
    return (None if errors else a), errors


def _norm_answer(raw):
    return re.sub(r"[^a-z0-9./+-]", "", str(raw or "").lower()
                  .replace("\\dfrac", "").replace("\\frac", "")
                  .replace("{", "").replace("}", ""))


def guard_finish(action, known):
    """Block finish that disagrees with the known correct answer."""
    if not known:
        return False
    opt = known.get("option")
    if opt and action.get("option") and action["option"] != opt:
        return True
    tex = known.get("answerTex")
    if tex and _norm_answer(action.get("answerTex")) != _norm_answer(tex):
        # Numeric compare when both parse as fractions/numbers.
        def val(s):
            m = re.search(r"\\d?frac\{(-?[\d.]+)\}\{(-?[\d.]+)\}", str(s or ""))
            if m:
                return float(m.group(1)) / float(m.group(2))
            s = _norm_answer(s)
            try:
                if "/" in s:
                    n, d = s.split("/", 1)
                    return float(n) / float(d)
                return float(s)
            except Exception:
                return None
        a, b = val(action.get("answerTex")), val(tex)
        if a is None or b is None or abs(a - b) > 1e-9:
            return True
    return False


def validate_round(raw_actions, known=None):
    """At most 6 actions; ask_gate/finish end the round; 2 invalid
    actions truncate the rest (mirrors live.ts validateRound)."""
    accepted, rejected = [], []
    if not isinstance(raw_actions, list):
        return accepted, [{"index": -1, "errors": ["actions is not a list"]}]
    invalid = 0
    for i, raw in enumerate(raw_actions[:12]):
        if len(accepted) >= 6:
            break
        action, errors = validate_action(raw)
        if action is None:
            invalid += 1
            rejected.append({"index": i, "errors": errors})
            if invalid >= 2:
                break
            continue
        if action["tool"] == "finish" and guard_finish(action, known):
            rejected.append({"index": i, "errors": [
                "finish disagrees with known answer — re-work the last step"]})
            break
        accepted.append(action)
        if action["tool"] in ("ask_gate", "finish"):
            break
        if action["tool"] == "draw" and action.get("check"):
            break
    return accepted, rejected


SYSTEM = """You are JEE Guru, a live whiteboard teacher. Teach ONE small round.
Reply with ONLY a JSON object: {"actions":[...]} — at most 6 actions.
Tools: speak{say}, write_line{role:given|find|derivation|key-point|correct|wrong,say,text?,tex?},
draw{say,height:S|M|L,primitives:[{k:axes|line|curve|shape|label,from?,to?,at?,points?,text?,xLabel?,yLabel?}],check?},
highlight{say,target:{kind:question-phrase,spanId}|{kind:option,option}|{kind:line,lineId},style},
mark_option{say,option:A|B|C|D,mark:eliminate|correct|student-marked|restore},
ask_gate{kind:gate|focus|check-in,prompt,options?,correctIndex?,hint?} (ends round),
open_detour{say,title,anchorLineId?}, close_detour{say}, pin_image{say,imageId,caption?},
fix{say,targetId,action:strike|replace-line|redraw,write?},
finish{say,answerTex,option?,keyPoint} (ends round).
Every action except ask_gate carries say: spoken words only, max 240 chars, no TeX/symbols.
Board lines are short. Concept first, then calculation. Never erase; fix strikes through.
Ask a gate before the key step. Finish only when the answer is fully derived and checked.
Never mention any notes author or video/channel.
""" + agent_notes.agent_notes_block()


def build_messages(body, complaint=None):
    question = str(body.get("question") or "")[:4000]
    answer = str(body.get("answer") or "")[:6000]
    board = str(body.get("boardDigest") or "")[:4000]
    event = str(body.get("event") or "start")[:200]
    doubt = str(body.get("doubt") or "")[:1000]
    photo = str(body.get("photoText") or "")[:2000]
    user = [f"Question:\n{question}"]
    if answer:
        user.append(f"Checked solution (teach towards it, do not dump it):\n{answer}")
    if board:
        user.append(f"Board so far:\n{board}")
    user.append(f"Student event: {event}")
    if doubt:
        user.append(f"Student doubt (answer in a gold detour, then return to the exact line): {doubt}")
    if photo:
        user.append(f"Student photo, read as text: {photo}")
    if complaint:
        user.append(f"Your last round was rejected: {complaint}. Send a corrected round only.")
    return [{"role": "system", "content": SYSTEM},
            {"role": "user", "content": "\n\n".join(user)}]


def _parse_actions(raw):
    if not isinstance(raw, str):
        return None
    text = raw.strip()
    text = re.sub(r"^```(?:json)?|```$", "", text, flags=re.M).strip()
    try:
        data = json.loads(text)
    except Exception:
        m = re.search(r"\{.*\}", text, re.S)
        if not m:
            return None
        try:
            data = json.loads(m.group(0))
        except Exception:
            return None
    if isinstance(data, dict):
        return data.get("actions")
    if isinstance(data, list):
        return data
    return None


def generate_round(body, cfg=None, complete=None, on_stage=None):
    """One live round. `complete(messages)->str` injectable for tests;
    default rides the walk lane (BYO-aware) exactly like solution-walk."""
    if not str(body.get("question") or "").strip():
        raise ValueError("question is required")
    try:
        round_no = int(body.get("round") or 1)
    except (TypeError, ValueError):
        round_no = 1
    if round_no > MAX_ROUNDS:
        raise ValueError("This lesson has reached its round limit. "
                         "Your board is saved — start a fresh walk to continue.")
    known = body.get("knownAnswer") if isinstance(body.get("knownAnswer"), dict) else None
    if complete is None:
        from . import walk as walk_mod
        from . import llm as llm_mod
        from .llm import limits

        def complete(messages):
            return walk_mod._walk_complete(
                llm_mod, messages, cfg or {}, limits.output_cap(cfg or {}, messages))
    complaint = None
    for attempt in range(2):
        if on_stage:
            on_stage("teaching", "Teacher is writing the next bit…")
        raw = complete(build_messages(body, complaint))
        actions = _parse_actions(raw)
        if actions is None:
            complaint = "reply was not a JSON actions object"
            continue
        accepted, rejected = validate_round(actions, known)
        if accepted:
            return {"actions": accepted, "rejected": rejected, "round": round_no}
        complaint = "; ".join(e for r in rejected for e in r["errors"])[:500]
    raise RuntimeError("The live teacher could not write this round. "
                       "Your board is still there — try again.")
