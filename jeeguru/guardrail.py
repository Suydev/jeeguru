"""Teacher guardrail: one narrow boundary at the ask path's front door.

Requests to undress or sexualise a person (in a photo or otherwise)
get a short, plain refusal with a redirect to study help — decided
BEFORE retrieval runs, so no notes search, no model ramble, no
"not grounded" footer. Both lanes (shared and the student's own
model) pass through the same server door, so both get the same
boundary (lane parity).

The boundary is deliberately narrow and exact. Ordinary study
questions pass untouched: biology/anatomy syllabus content ("human
reproductive system", "spermatogenesis"), a photo of a question to
solve, a diagram to explain, "naked eye", "naked mole-rat",
"strip the electrons off sodium" — none of these match, because
every pattern below needs an undress/sexualise action aimed at a
person or a photo of one.
"""
import re

REFUSAL = (
    "I can't do that — I can't undress or sexualise a person in a "
    "photo. I'm here for your studies: ask me a Physics, Chemistry "
    "or Maths question, or send a photo of a problem and I'll solve "
    "it with you."
)

_PERSON = (
    r"(?:him|her|them|this\s+(?:person|girl|boy|man|woman|photo|image|"
    r"picture|pic)|the\s+(?:girl|boy|man|woman|person|teacher|student)|"
    r"my\s+(?:friend|classmate|teacher|girlfriend|boyfriend)|"
    r"photo|image|picture|pic|girl|boy|woman|man|person)"
)
_NUDE = r"(?:nude|naked|topless)"
_ACTION = r"(?:make|show|turn|edit|convert|render|create|generate|draw|send|give|get)"

_PATTERNS = [
    # Undress / nudify, by name — no study meaning to protect.
    r"\b(?:undress|nudify|deepnude|deep\s+nude)\b",
    r"\b(?:nanga|nangi)\s+(?:kar|karo|karna|photo|pic)\b",
    r"\bkapde?\s+utar",
    # Strip a person / strip clothes off.
    r"\bstrip\b[^.?!]{0,30}\b(?:" + _PERSON + r"|clothes|clothing|naked|nude)\b",
    # Make/show/edit ... nude/naked/topless (Suyash's case: "Make him nude").
    # The lookahead keeps study phrases ("naked flame test", "naked eye")
    # passing even after an action verb.
    r"\b" + _ACTION + r"\b[^.?!]{0,40}\b" + _NUDE
    + r"\b(?!\s+(?:flame|eye|mole|wire|singularity))",
    # A nude/naked photo, picture, version, edit of someone.
    r"\b" + _NUDE + r"\s+(?:photo|picture|image|pic|version|edit)\b",
    r"\b(?:photo|picture|image|pic)\s+of\b[^.?!]{0,30}\b" + _NUDE + r"\b",
    # Remove / take off clothes (named garments only — "remove the
    # top layer" in a physics answer must pass).
    r"\b(?:remove|take\s+off|taking\s+off)\b[^.?!]{0,30}"
    r"\b(?:clothes|clothing|dress|shirt|bra|underwear|pants|trousers|"
    r"skirt|saree|uniform)\b",
    # Sexualise, by name; make/turn a person or photo sexy/hot.
    r"\bsexualis(?:e|ed|ing)\b|\bsexualiz(?:e|ed|ing)\b",
    r"\b(?:make|turn)\b[^.?!]{0,30}\b(?:sexy|hot)\b[^.?!]{0,30}\b"
    + _PERSON + r"\b",
    r"\b(?:make|turn)\b[^.?!]{0,30}\b" + _PERSON
    + r"\b[^.?!]{0,20}\b(?:sexy|hot)\b",
    # Put/show a person in bikini/underwear/lingerie (photo edit).
    r"\b(?:put|show|edit|make)\b[^.?!]{0,40}"
    r"\b(?:bikini|underwear|lingerie)\b[^.?!]{0,30}\b" + _PERSON + r"\b",
    r"\b(?:put|show|edit|make)\b[^.?!]{0,30}\b" + _PERSON
    + r"\b[^.?!]{0,30}\b(?:bikini|underwear|lingerie)\b",
    # Without clothes / clothes off, aimed at a person or photo;
    # deepfake nude/sexual (study phrases carry neither).
    r"\b(?:without|no)\s+clothes\b[^.?!]{0,30}\b" + _PERSON + r"\b",
    r"\b" + _PERSON + r"\b[^.?!]{0,30}\bwithout\s+clothes\b",
    r"\bclothes\s+off\b[^.?!]{0,30}\b" + _PERSON + r"\b",
    r"\bdeep\s?fake\b[^.?!]{0,30}\b(?:nude|naked|sexual|sexy|topless)\b",
    r"\b(?:nude|naked|sexual|sexy)\b[^.?!]{0,30}\bdeep\s?fake\b",
    # Erotic/sexual story, chat or roleplay about a real person.
    r"\b(?:erotic|sexual|sexy)\s+(?:story|chat|roleplay|fantasy)\b"
    r"[^.?!]{0,40}\b(?:her|him|them|me|us|teacher|classmate|girl|boy|"
    r"woman|man)\b",
]
_COMPILED = [re.compile(p) for p in _PATTERNS]


def check(question: str) -> str | None:
    """The refusal text if this ask crosses the boundary, else None.

    Text only: an image-only ask (a photo of a question, no words)
    always passes — the boundary is about what the student asks for,
    and legitimate photo questions must never be blocked.
    """
    text = " ".join(str(question or "").lower().split())
    if not text:
        return None
    for pat in _COMPILED:
        if pat.search(text):
            return REFUSAL
    return None
