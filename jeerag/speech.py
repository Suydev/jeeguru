"""speech.py — convert answer markdown + LaTeX into speakable English.

Pure and deterministic: no I/O, no network. The web layer (webapp.py)
feeds the result to a TTS engine; the browser fallback (speechSynthesis)
receives the same text, so both paths speak identical words.

Rules of thumb (documented decisions):
- Citations like ``(file.pdf, p.21)`` are DROPPED: they are visual
  cross-references, and reading filenames aloud destroys the lesson flow.
  The notes are still credited by the teaching itself.
- Fenced code blocks are dropped (code is not teachable aloud here).
- Display and inline maths are linearised by a small recursive parser —
  regexes alone break on nested \\frac/\\sqrt groups.
"""

from __future__ import annotations

import re

__all__ = ["linearise", "tex_to_speech", "speech_units", "MAX_SPEECH_CHARS"]

MAX_SPEECH_CHARS = 4000

# One spoken unit = one sentence, the way the QIS walk speaks one line at a
# time (web/src/components/qis/lessonAdapter.ts caps a `say` line at 360
# chars; its fixture clips keep even a 28-char line as its own unit).
# Longer sentences split at clause boundaries. Only a true scrap (a stray
# "Yes." or a heading linearise turned into "Result.") merges into the
# next unit — a real short sentence stays its own unit, like a walk line.
MAX_UNIT_CHARS = 360
MIN_UNIT_CHARS = 12

# ---------------------------------------------------------------------------
# TeX → speech
# ---------------------------------------------------------------------------

_GREEK = {
    "alpha": "alpha", "beta": "beta", "gamma": "gamma", "delta": "delta",
    "epsilon": "epsilon", "varepsilon": "epsilon", "zeta": "zeta",
    "eta": "eta", "theta": "theta", "vartheta": "theta", "iota": "iota",
    "kappa": "kappa", "lambda": "lambda", "mu": "mu", "nu": "nu",
    "xi": "xi", "pi": "pi", "rho": "rho", "sigma": "sigma", "tau": "tau",
    "upsilon": "upsilon", "phi": "phi", "varphi": "phi", "chi": "chi",
    "psi": "psi", "omega": "omega",
    "Delta": "delta", "Gamma": "gamma", "Theta": "theta", "Lambda": "lambda",
    "Sigma": "sigma", "Phi": "phi", "Omega": "omega", "Pi": "pi",
}

_WORDS = {
    "times": "times", "cdot": "times", "div": "divided by",
    "pm": "plus or minus", "mp": "minus or plus",
    "leq": "less than or equal to", "le": "less than or equal to",
    "geq": "greater than or equal to", "ge": "greater than or equal to",
    "neq": "not equal to", "ne": "not equal to",
    "approx": "approximately", "equiv": "is equivalent to",
    "propto": "proportional to", "infty": "infinity",
    "rightarrow": "goes to", "to": "goes to", "Rightarrow": "implies",
    "Leftarrow": "is implied by", "Leftrightarrow": "if and only if",
    "in": "in", "notin": "not in", "cup": "union", "cap": "intersection",
    "subset": "is a subset of", "partial": "partial", "nabla": "del",
    "circ": "degrees", "degree": "degrees", "perp": "perpendicular to",
    "parallel": "parallel to", "angle": "angle", "triangle": "triangle",
    "sum": "the sum", "prod": "the product", "int": "the integral",
    "lim": "the limit", "oint": "the closed integral",
    "sin": "sine", "cos": "cosine", "tan": "tangent", "sec": "secant",
    "csc": "cosecant", "cot": "cotangent", "sinh": "sine h", "cosh": "cosh",
    "tanh": "tanh", "log": "log", "ln": "natural log", "exp": "exponential",
    "min": "minimum", "max": "maximum",
}

# commands whose argument is spoken as-is (fonts, styles, labels)
_PASSTHROUGH = {"text", "mathrm", "mathbf", "mathit", "mathbb", "mathcal",
                "operatorname", "textbf", "textit", "displaystyle"}


class _Parser:
    def __init__(self, tex: str):
        self.s = tex
        self.i = 0
        self.n = len(tex)

    # -- low-level helpers -------------------------------------------------
    def _peek(self) -> str:
        return self.s[self.i] if self.i < self.n else ""

    def _skip_space(self):
        while self.i < self.n and self.s[self.i] in " \t\n":
            self.i += 1

    def _group(self, postfix: bool = True) -> str:
        """Parse one argument: a {group}, a single token, or a command."""
        self._skip_space()
        if self.i >= self.n:
            return ""
        if self.s[self.i] == "{":
            self.i += 1
            inner = self._expr(stop="}")
            if self._peek() == "}":
                self.i += 1
            return inner
        return self._atom(postfix=postfix)

    def _raw_group(self) -> str:
        """Read a {group} verbatim (for \\text/\\mathrm): units and words
        inside are prose — 'kg' must stay 'kg', not become 'k g'."""
        self._skip_space()
        if self._peek() != "{":
            return self._atom()
        depth = 0
        j = self.i
        while j < self.n:
            if self.s[j] == "{":
                depth += 1
            elif self.s[j] == "}":
                depth -= 1
                if depth == 0:
                    break
            j += 1
        raw = self.s[self.i + 1:j]
        self.i = min(j + 1, self.n)
        raw = re.sub(r"\\[a-zA-Z]+", " ", raw).replace("{", " ").replace("}", " ")
        return _tidy(raw)

    def _atom(self, postfix: bool = True) -> str:
        self._skip_space()
        if self.i >= self.n:
            return ""
        if self.s[self.i] == "\\":
            return self._command()
        if self.s[self.i].isalpha():
            j = self.i
            while j < self.n and self.s[j].isalpha():
                j += 1
            run = self.s[self.i:j]
            self.i = j
            # TeX identifiers: 3+ letters are one word (rot, total, rad);
            # 1–2 letters are separate variables (m v, K E, d x, c m).
            word = run if len(run) >= 3 else " ".join(run)
            if postfix:
                while self.i < self.n and self.s[self.i] in "^_":
                    word += " " + self._script(self.s[self.i])
            return word
        if self.s[self.i].isdigit():
            j = self.i
            while j < self.n and (self.s[j].isdigit()
                                  or (self.s[j] == "." and j + 1 < self.n
                                      and self.s[j + 1].isdigit())):
                j += 1
            num = self.s[self.i:j]
            self.i = j
            if postfix:
                while self.i < self.n and self.s[self.i] in "^_":
                    num += " " + self._script(self.s[self.i])
            return num
        ch = self.s[self.i]
        self.i += 1
        return self._postfix(ch) if postfix else ch

    # -- main loop ----------------------------------------------------------
    def _expr(self, stop: str = "") -> str:
        out: list[str] = []
        while self.i < self.n:
            ch = self.s[self.i]
            if stop and ch == stop:
                break
            if ch == "}":
                break
            if ch == "{":
                self.i += 1
                inner = self._expr(stop="}")
                if self._peek() == "}":
                    self.i += 1
                out.append(inner)
                continue
            if ch == "\\":
                out.append(self._command())
                continue
            if ch in "^_":
                out.append(self._script(ch))
                continue
            if ch == "&":
                # alignment tab: a pause — unless an '=' follows, which
                # already carries the relation ("&= b" reads "= b")
                j = self.i + 1
                while j < self.n and self.s[j] == " ":
                    j += 1
                out.append("" if j < self.n and self.s[j] == "=" else ", ")
                self.i += 1
                continue
            if ch.isalpha() or ch.isdigit():
                out.append(self._atom())
                continue
            out.append(ch)
            self.i += 1
        return _join(out)

    def _script(self, kind: str) -> str:
        self.i += 1  # consume ^ or _
        body = self._group()
        if kind == "_":
            return f"sub {body}" if body else ""
        if body == "2":
            return "squared"
        if body == "3":
            return "cubed"
        if body in ("\\circ", "circ"):
            return "degrees"
        return f"to the power {body}" if body else ""

    def _postfix(self, ch: str) -> str:
        # a plain atom may be followed by ^ or _ (e.g. x^2, v_{cm})
        parts = [ch]
        while self.i < self.n and self.s[self.i] in "^_":
            parts.append(self._script(self.s[self.i]))
        return " ".join(p for p in parts if p)

    # -- commands -------------------------------------------------------------
    def _command(self) -> str:
        # self.s[self.i] == '\\'
        nxt = self.s[self.i + 1] if self.i + 1 < self.n else ""
        if nxt == "\\":  # row break
            self.i += 2
            return ". "
        if nxt in ",;:! ":
            self.i += 2
            return ", " if nxt == ";" else " "
        if nxt == " ":
            self.i += 2
            return " "
        m = re.match(r"\\([a-zA-Z]+)", self.s[self.i:])
        if not m:
            self.i += 1
            return ""
        name = m.group(1)
        self.i += len(name) + 1

        if name in ("quad", "qquad"):
            return ", "
        if name in ("hspace", "vspace"):
            self._group()
            return " "
        if name in ("frac", "dfrac", "tfrac"):
            num = self._group()
            den = self._group()
            if _simple(num) and _simple(den):
                return f"{num} over {den}"
            return f"the fraction {num} over {den}"
        if name == "sqrt":
            # optional [n] root index
            idx = ""
            self._skip_space()
            if self._peek() == "[":
                end = self.s.find("]", self.i)
                if end > 0:
                    idx = self.s[self.i + 1:end].strip()
                    self.i = end + 1
            body = self._group()
            return f"{idx} root of {body}" if idx else f"square root of {body}"
        if name == "boxed":
            return f"the final answer is {self._group()}"
        if name in ("vec",):
            return f"vector {self._group()}"
        if name in ("hat",):
            return f"{self._group()} hat"
        if name in ("bar", "overline"):
            return f"{self._group()} bar"
        if name in ("dot",):
            return f"{self._group()} dot"
        if name in ("ddot",):
            return f"{self._group()} double dot"
        if name in _PASSTHROUGH:
            return self._raw_group()
        if name in ("left", "right", "bigl", "bigr", "Bigl", "Bigr", "big",
                    "Big", "bigg", "Bigg", "limits", "nolimits", "tag"):
            if name == "tag":
                self._group()  # equation numbers are not spoken
            return ""
        if name in ("begin", "end"):
            self._group()  # environments are pre-processed; never spoken raw
            return ""
        if name in _GREEK:
            base = _GREEK[name]
            parts = [base]
            while self.i < self.n and self.s[self.i] in "^_":
                parts.append(self._script(self.s[self.i]))
            return " ".join(p for p in parts if p)
        if name in _WORDS:
            word = _WORDS[name]
            if name in ("int", "oint", "sum", "prod"):
                return self._big_op(word)
            if name == "lim":
                return self._limit()
            return word
        # unknown alphabetic command: speak the name (sin, cos handled above;
        # this covers \arcsin → "arcsin" etc.)
        return name

    def _big_op(self, word: str) -> str:
        """\\int_{a}^{b} / \\sum_{i=1}^{n}: fold the limits into the phrase."""
        lo = hi = ""
        save = self.i
        for _ in range(2):
            self._skip_space()
            if self._peek() == "_":
                self.i += 1
                lo = self._group(postfix=False)
            elif self._peek() == "^":
                self.i += 1
                hi = self._group(postfix=False)
            else:
                break
        if not lo and not hi:
            self.i = save
            return word
        seg = word
        if lo:
            seg += f" from {lo}"
        if hi:
            seg += f" to {hi}"
        return seg + " of"

    def _limit(self) -> str:
        self._skip_space()
        if self._peek() == "_":
            self.i += 1
            cond = self._group()
            cond = cond.replace("goes to", "approaches")
            return f"the limit as {cond} of"
        return "the limit"


def _simple(s: str) -> bool:
    return bool(s) and len(s) <= 12 and not any(
        w in s for w in ("over", "fraction", "power", "root of", "sum", "integral"))


def _join(parts: list[str]) -> str:
    text = " ".join(p for p in (p.strip() for p in parts) if p)
    return text


_ENV_RE = re.compile(r"\\begin\{([a-zA-Z*]+)\}(.*?)\\end\{\1\}", re.S)


def _speak_env(env: str, body: str) -> str:
    rows = [r.strip() for r in body.split("\\\\")]
    if "matrix" in env or env == "array":
        spoken = []
        for r_i, row in enumerate(rows):
            if not row:
                continue
            cells = [tex_to_speech(c) for c in row.split("&")]
            spoken.append(f"row {r_i + 1}: " + ", ".join(cells))
        return "matrix with " + "; ".join(spoken)
    if env == "cases":
        parts = []
        for row in rows:
            if not row:
                continue
            cells = [tex_to_speech(c) for c in row.split("&")]
            parts.append(", ".join(cells))
        return "cases: " + "; ".join(parts)
    # aligned / gathered / split / align: each row is its own sentence
    return ". ".join(tex_to_speech(r) for r in rows if r)


def tex_to_speech(tex: str) -> str:
    """Linearise one TeX fragment (no delimiters) into spoken English."""
    tex = str(tex or "")
    # environments first (innermost wins because the regex is non-greedy and
    # we loop until none remain); spoken rows splice back as plain words,
    # which the main parser passes through untouched.
    for _ in range(8):
        m = _ENV_RE.search(tex)
        if not m:
            break
        tex = tex[:m.start()] + " " + _speak_env(m.group(1), m.group(2)) + " " + tex[m.end():]
    out = _Parser(tex)._expr()
    return _tidy(out)


# ---------------------------------------------------------------------------
# markdown → speech
# ---------------------------------------------------------------------------

_CITE_RE = re.compile(r"\((?:[^()\n]{2,80}?),\s*p\.\s*\d{1,4}\)")
_MATH_SPANS = [
    (re.compile(r"\$\$(.+?)\$\$", re.S), True),
    (re.compile(r"\\\[(.+?)\\\]", re.S), True),
    (re.compile(r"\\\((.+?)\\\)", re.S), False),
    (re.compile(r"\$([^$\n]+?)\$"), False),
]

_UNICODE_WORDS = {
    "μ": " mu ", "µ": " mu ", "θ": " theta ", "π": " pi ", "ω": " omega ",
    "α": " alpha ", "β": " beta ", "γ": " gamma ", "δ": " delta ",
    "λ": " lambda ", "σ": " sigma ", "ρ": " rho ", "φ": " phi ",
    "Δ": " delta ", "Ω": " omega ", "×": " times ", "÷": " divided by ",
    "≤": " less than or equal to ", "≥": " greater than or equal to ",
    "≠": " not equal to ", "≈": " approximately ", "→": " gives ",
    "√": " square root of ", "°": " degrees ", "−": "-", "–": "-",
    "²": " squared ", "³": " cubed ", "∞": " infinity ",
}


def _tidy(text: str) -> str:
    text = re.sub(r"\s+", " ", text)
    text = re.sub(r"\s+([,.;:!?])", r"\1", text)
    text = text.replace(" .", ".").replace(" ,", ",")
    text = re.sub(r",\s*,+", ",", text)
    text = re.sub(r"([.!?])\s*,", r"\1", text)
    return text.strip(" ")


def linearise(md: str, max_chars: int = MAX_SPEECH_CHARS) -> str:
    """Full pipeline: answer markdown → speakable plain English."""
    text = str(md or "")
    # fenced code: dropped entirely
    text = re.sub(r"```[^\n]*\n.*?```", " ", text, flags=re.S)
    # citations are visual cross-references — dropped (see module docstring)
    text = _CITE_RE.sub("", text)
    # maths spans → spoken TeX
    for rx, _disp in _MATH_SPANS:
        text = rx.sub(lambda m: " " + tex_to_speech(m.group(1)) + " ", text)
    # stray TeX outside delimiters (models do this): linearise \-commands
    text = re.sub(r"\\[a-zA-Z]+(?:\{[^{}]*\})?", lambda m: tex_to_speech(m.group(0)), text)
    # markdown structure
    text = re.sub(r"!\[([^\]]*)\]\([^)]*\)", r"\1", text)          # images → alt
    text = re.sub(r"\[([^\]]+)\]\([^)]*\)", r"\1", text)           # links → text
    text = re.sub(r"`([^`]*)`", r"\1", text)                        # inline code
    text = re.sub(r"^\s{0,3}#{1,6}\s*", "", text, flags=re.M)       # headings
    text = re.sub(r"^\s*>\s?", "", text, flags=re.M)                # blockquotes
    text = re.sub(r"(\*\*|__)(.*?)\1", r"\2", text)                 # bold
    text = re.sub(r"(\*|_)(.*?)\1", r"\2", text)                    # italics
    text = re.sub(r"^\s*[-*+]\s+", "", text, flags=re.M)            # bullets
    text = re.sub(r"^\s*-{3,}\s*$", " ", text, flags=re.M)          # rules
    # tables: drop the separator row, speak cells comma-separated
    lines = []
    for line in text.split("\n"):
        if re.match(r"^\s*\|?[\s:|-]+\|[\s:|-]*$", line):
            continue
        if line.count("|") >= 2:
            cells = [c.strip() for c in line.strip().strip("|").split("|")]
            line = ", ".join(c for c in cells if c) + "."
        lines.append(line)
    text = "\n".join(lines)
    text = re.sub(r"<[^>]+>", " ", text)                            # any HTML
    for sym, word in _UNICODE_WORDS.items():
        text = text.replace(sym, word)
    # sentence-friendly line joins
    text = re.sub(r"\n{2,}", ". ", text)
    text = re.sub(r"\n", " ", text)
    text = _tidy(text)
    text = re.sub(r"\.{2,}", ".", text)
    text = re.sub(r"([.!?])\s*([A-Z])", r"\1 \2", text)
    if len(text) > max_chars:
        cut = text[:max_chars]
        end = max(cut.rfind(". "), cut.rfind("! "), cut.rfind("? "))
        text = cut[:end + 1] if end > max_chars // 2 else cut.rstrip() + "."
    return text.strip()


def _split_long(unit: str) -> list[str]:
    """Split an over-long sentence at clause boundaries (the questionClauses
    discipline from the walk's lesson adapter, at the say-line cap)."""
    if len(unit) <= MAX_UNIT_CHARS:
        return [unit]
    parts = re.split(r"(?<=[,;:])\s+", unit)
    out, buf = [], ""
    for part in parts:
        if buf and len(buf) + 2 + len(part) > MAX_UNIT_CHARS:
            out.append(buf)
            buf = part
        else:
            buf = f"{buf} {part}" if buf else part
    if buf:
        out.append(buf)
    # a single clause can still exceed the cap (no punctuation at all):
    # hard-split on word boundaries as a last resort.
    final: list[str] = []
    for piece in out:
        while len(piece) > MAX_UNIT_CHARS:
            cut = piece.rfind(" ", 0, MAX_UNIT_CHARS)
            if cut < MAX_UNIT_CHARS // 2:
                cut = MAX_UNIT_CHARS
            final.append(piece[:cut].strip())
            piece = piece[cut:].strip()
        if piece:
            final.append(piece)
    return final


def speech_units(text: str, max_chars: int = MAX_SPEECH_CHARS) -> list[str]:
    """Linearise, then split into the spoken units every Listen surface
    plays one at a time: one sentence per unit (see MAX_UNIT_CHARS)."""
    spoken = linearise(text, max_chars=max_chars)
    if not spoken:
        return []
    sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+", spoken) if s.strip()]
    merged: list[str] = []
    for s in sentences:
        if merged and len(merged[-1]) < MIN_UNIT_CHARS:
            merged[-1] = f"{merged[-1]} {s}"
        else:
            merged.append(s)
    if len(merged) > 1 and len(merged[-1]) < MIN_UNIT_CHARS:
        merged[-2] = f"{merged[-2]} {merged[-1]}"
        merged.pop()
    units: list[str] = []
    for s in merged:
        units.extend(_split_long(s))
    return units
