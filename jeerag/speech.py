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
- Maths is spoken the way a teacher says it (Suyash's standard,
  2026-12-09): fractions are "X divided by Y" (\\frac{3g}{2L} -> "3 g
  divided by 2 L"), common small fractions get their natural names
  (1/2 -> "one half", 1/4 -> "one fourth"), subscripts are spoken bare
  after the base (a_{CM} -> "a C M", v_0 -> "v zero" — "zero", never
  "naught", everywhere, for consistency), derivatives use "by"
  (dy/dx -> "d y by d x"), and grouping words ("the whole", "the
  quantity") appear only where a flat reading would mislead.
- An unknown construct degrades to its readable core: markup is dropped,
  never read aloud. No backslash command, brace, or raw symbol reaches
  the voice.
"""

from __future__ import annotations

import re

__all__ = ["linearise", "tex_to_speech", "speech_units", "spoken_units",
           "unit_key", "UNIT_PROSODY", "MAX_SPEECH_CHARS"]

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
    "Psi": "psi", "Xi": "xi", "Upsilon": "upsilon",
}

_WORDS = {
    "times": "times", "cdot": "times", "div": "divided by",
    "pm": "plus or minus", "mp": "minus or plus",
    "leq": "less than or equal to", "le": "less than or equal to",
    "geq": "greater than or equal to", "ge": "greater than or equal to",
    "neq": "not equal to", "ne": "not equal to",
    "approx": "approximately equal to", "equiv": "is equivalent to",
    "det": "determinant", "forall": "for all", "exists": "there exists",
    "emptyset": "empty set", "setminus": "set minus",
    "cong": "congruent to", "sim": "similar to",
    "simeq": "approximately equal to",
    "arcsin": "inverse sine", "arccos": "inverse cosine",
    "arctan": "inverse tangent",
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
    # --- bank sweep additions (2026-12-09): commands the PYQ bank uses
    # that used to be spoken as their own names ("widehat", "pmod", ...)
    "therefore": "therefore", "because": "because",
    "rightleftharpoons": "is in equilibrium with",
    "leftrightharpoons": "is in equilibrium with",
    "uparrow": "up arrow", "downarrow": "down arrow",
    "ldots": "dot dot dot", "cdots": "dot dot dot", "vdots": "dot dot dot",
    "ddots": "dot dot dot", "dots": "dot dot dot",
    "wedge": "and", "vee": "or",
    "geqslant": "greater than or equal to",
    "leqslant": "less than or equal to",
    "geqq": "greater than or equal to", "leqq": "less than or equal to",
    "subseteq": "is a subset of or equal to",
    "supseteq": "is a superset of or equal to",
    "supset": "is a superset of",
    "gg": "much greater than", "ll": "much less than",
    "iff": "if and only if", "leftrightarrow": "if and only if",
    "longleftrightarrow": "if and only if",
    "Longleftrightarrow": "if and only if",
    "longrightarrow": "goes to", "longleftarrow": "is implied by",
    "Longrightarrow": "implies", "Longleftarrow": "is implied by",
    "Downarrow": "implies", "Uparrow": "is implied by",
    "Updownarrow": "if and only if",
    "oplus": "plus", "otimes": "times", "odot": "dot", "ominus": "minus",
    "bullet": "dot", "bot": "perpendicular to",
    "lfloor": "floor of", "rfloor": "", "lceil": "ceiling of", "rceil": "",
    "gcd": "g c d", "lcm": "l c m", "deg": "degrees",
    "prime": "prime", "ell": "ell", "arg": "arg", "Pr": "P",
    "sup": "supremum", "inf": "infimum",
    "lt": "less than", "gt": "greater than",
    "iint": "the double integral", "iiint": "the triple integral",
    "bigcup": "union", "bigcap": "intersection",
    "varnothing": "empty set", "imath": "i", "jmath": "j",
    "measuredangle": "angle", "mid": "divides",
    "hbar": "h bar", "leftarrow": "left arrow",
    "rightleftarrows": "is in equilibrium with", "top": "transpose",
}

# commands whose argument is spoken as-is (fonts, styles, labels)
_PASSTHROUGH = {"text", "mathrm", "mathbf", "mathit", "mathbb", "mathcal",
                "operatorname", "textbf", "textit", "textrm", "textsf",
                "texttt", "mathop", "boldsymbol", "bm", "hbox", "mbox"}

# commands whose argument is spoken with no word added (\tilde{x} -> "x";
# a brace's label is visual scaffolding, dropped with its script)
_WRAP_ONLY = {"tilde", "check", "breve", "acute", "grave", "mathring",
              "underbrace", "overbrace", "widetilde", "underline",
              "mathrel", "mathbin", "mathord", "mathinner", "eqalign",
              "smash"}

# typesetting switches: never spoken, and no argument follows them
_SILENT = {"rm", "bf", "it", "sf", "tt", "sc", "sl", "cal", "mit", "fam",
           "textstyle", "scriptstyle", "scriptscriptstyle",
           "large", "Large", "LARGE", "small", "tiny", "huge", "Huge",
           "normalsize", "footnotesize", "hfill", "hfil", "vfil", "vss",
           "lvert", "rvert", "hline"}

# commands that swallow a dimension token and say nothing (\kern 2pt)
_DIMENSION = {"kern", "mkern", "hskip", "vskip", "mskip", "lower", "raise"}

# spoken forms for common units when one appears as a whole \text{...}
_UNITS_RAW = {
    "m/s": "metres per second", "m/s^2": "metres per second squared",
    "m/s2": "metres per second squared", "km/h": "kilometres per hour",
    "cm/s": "centimetres per second", "rad/s": "radians per second",
    "g/mol": "grams per mole", "kg/mol": "kilograms per mole",
    "mol/L": "moles per litre", "J/mol": "joules per mole",
    "kJ/mol": "kilojoules per mole",
}

# unit symbols spoken in full when one stands alone in \text{...} /
# \mathrm{...}: symbol -> (singular, plural). Only multi-letter units
# whose meaning never collides with a variable or an element symbol;
# single letters (m, g, s, N, J ...) stay letters — see the sweep report.
_UNIT_WORDS = {
    "cm": ("centimetre", "centimetres"), "mm": ("millimetre", "millimetres"),
    "km": ("kilometre", "kilometres"), "nm": ("nanometre", "nanometres"),
    "kg": ("kilogram", "kilograms"), "mg": ("milligram", "milligrams"),
    "atm": ("atmosphere", "atmospheres"),
    "eV": ("electron volt", "electron volts"),
    "Hz": ("hertz", "hertz"), "kHz": ("kilohertz", "kilohertz"),
    "MHz": ("megahertz", "megahertz"), "GHz": ("gigahertz", "gigahertz"),
    "mol": ("mole", "moles"), "Pa": ("pascal", "pascals"),
}

# spoken unit word -> (singular, plural), for script attachment:
# cm^2 is "square centimetres", cm^-1 is "per centimetre"
_UNIT_SPOKEN = {plural: pair for pair in _UNIT_WORDS.values()
                for plural in (pair[1],)}

# HTML entities that turn up in model answers: decoded to words, never
# read aloud as code.
_ENTITIES = {
    "&lt;": " less than ", "&gt;": " greater than ",
    "&le;": " less than or equal to ", "&leq;": " less than or equal to ",
    "&ge;": " greater than or equal to ",
    "&geq;": " greater than or equal to ",
    "&ne;": " not equal to ", "&amp;": "&", "&quot;": '"',
    "&#39;": "'", "&apos;": "'", "&nbsp;": " ",
    "&minus;": "-", "&times;": " times ",
    "&asymp;": " approximately equal to ", "&infin;": " infinity ",
    "&deg;": " degrees ", "&reals;": " R ",
}


def _decode_entities(text: str) -> str:
    for entity, word in _ENTITIES.items():
        text = text.replace(entity, word)
    return text


# ---------------------------------------------------------------------------
# Spoken-form helpers (fractions, multiplication words)
# ---------------------------------------------------------------------------

_FRAC_NUM_WORDS = {1: "one", 2: "two", 3: "three", 4: "four", 5: "five",
                   6: "six", 7: "seven"}
_FRAC_DEN_WORDS = {2: ("half", "halves"), 3: ("third", "thirds"),
                   4: ("fourth", "fourths"), 5: ("fifth", "fifths"),
                   6: ("sixth", "sixths"), 7: ("seventh", "sevenths"),
                   8: ("eighth", "eighths")}


def _natural_fraction(num: str, den: str) -> str:
    """'one half' / 'two thirds' for the small proper fractions a teacher
    names instead of dividing; '' when the pair has no natural name."""
    if not (num.isdigit() and den.isdigit()):
        return ""
    n, d = int(num), int(den)
    if n not in _FRAC_NUM_WORDS or d not in _FRAC_DEN_WORDS or n >= d:
        return ""
    singular, plural = _FRAC_DEN_WORDS[d]
    return f"{_FRAC_NUM_WORDS[n]} {singular if n == 1 else plural}"


def _frac_phrase(num: str, den: str) -> str:
    """Speak one fraction the way a teacher says it: natural name for a
    small proper fraction, 'by' for a derivative, 'divided by' for the
    rest — with grouping words where a flat reading would mislead."""
    if not num or not den:
        return num or den
    natural = _natural_fraction(num, den)
    if natural:
        return natural
    num = re.sub(r"^- ", "-", num)
    den = re.sub(r"^- ", "-", den)
    # derivatives: dy/dx -> "d y by d x" (also d^2y/dx^2, partials)
    if (num in ("d", "partial") or num.startswith(("d ", "partial "))) \
            and den.startswith(("d ", "partial ")):
        return f"{num} by {den}"
    num_frac = "divided by" in num
    den_frac = "divided by" in den
    if num_frac or den_frac:
        left = f"{num}, the whole" if num_frac else num
        right = f"the quantity {den}" if den_frac else den
        return f"{left} divided by {right}"
    num_pm = " + " in num or " - " in num
    den_pm = " + " in den or " - " in den
    if num_pm:
        right = f"the quantity {den}" if den_pm else den
        return f"{num}, the whole divided by {right}"
    if den_pm:
        return f"{num} divided by the quantity {den}"
    return f"{num} divided by {den}"


_TRIG_WORDS = {"sine", "cosine", "tangent", "secant", "cosecant",
               "cotangent"}

# function names the bank writes bare, without a backslash ($ln K_{eq}$)
_BARE_FUNCS = {"ln": "natural log", "sin": "sine", "cos": "cosine",
               "tan": "tangent", "sec": "secant", "csc": "cosecant",
               "cot": "cotangent", "sinh": "sine h", "cosh": "cosh",
               "tanh": "tanh", "log": "log", "exp": "exponential",
               "det": "determinant"}


def _mult_word(name: str, out: list[str], s: str, pos: int) -> str:
    """\\times / \\cdot between vectors is a cross / dot product; between
    plain quantities it is multiplication. The parser's only context is
    the spoken neighbours, so vectors are recognised by their spoken
    form ('vector F', 'i hat')."""
    prev = next((p for p in reversed(out) if p.strip()), "")
    j = pos
    while j < len(s) and s[j] in " \t\n":
        j += 1
    next_vec = s.startswith("\\vec", j) or s.startswith("\\hat", j)
    prev_vec = "vector " in prev or prev.rstrip().endswith(" hat")
    if name == "times":
        return "cross" if (prev_vec or next_vec) else "times"
    return "dot" if (prev_vec or next_vec) else "times"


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
        raw = _tidy(raw.replace("~", " "))  # ~ is TeX for a space
        if raw in _UNITS_RAW:
            return _UNITS_RAW[raw]
        if raw in _UNIT_WORDS:
            return _UNIT_WORDS[raw][1]
        # a script typed inside the group (\mathrm{NO_2}) is a space:
        # no ^ or _ may reach the voice
        return _tidy(raw.replace("^", " ").replace("_", " "))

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
            # a bare function name written without its backslash ($ln$,
            # $sin x$ in bank texts) is the function, not variables
            if run in _BARE_FUNCS:
                word = _BARE_FUNCS[run]
            # TeX identifiers: 3+ letters are one word (rot, total, rad);
            # 1–2 letters are separate variables (m v, K E, d x, c m).
            else:
                word = run if len(run) >= 3 else " ".join(run)
            if postfix:
                while self.i < self.n and self.s[self.i] in "^_":
                    word = self._attach(word)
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
                    num = self._attach(num)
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
                m = re.match(r"\\([a-zA-Z]+)", self.s[self.i:])
                if m and m.group(1) in ("times", "cdot"):
                    self.i += len(m.group(1)) + 1
                    out.append(_mult_word(m.group(1), out, self.s, self.i))
                    continue
                if m and m.group(1) == "over":
                    # \over is infix: everything before it in this group
                    # is the numerator, everything after the denominator
                    self.i += len("over") + 1
                    num = _join(out)
                    den = self._expr(stop=stop)
                    return _frac_phrase(num, den)
                if m and m.group(1) == "sim":
                    self.i += len("sim") + 1
                    out.append(self._sim_word(out))
                    continue
                out.append(self._command())
                continue
            if ch in "^_":
                base = ""
                while out:
                    base = out.pop()
                    if base.strip():
                        break
                    base = ""
                out.append(self._attach(base))
                continue
            if ch == "'":
                run = 0
                while self.i < self.n and self.s[self.i] == "'":
                    run += 1
                    self.i += 1
                word = {1: "prime", 2: "double prime"}.get(
                    run, "triple prime")
                base = ""
                while out:
                    base = out.pop()
                    if base.strip():
                        break
                    base = ""
                out.append(f"{base} {word}" if base else word)
                continue
            if ch == "!" and not (self.i + 1 < self.n
                                  and self.s[self.i + 1] == "="):
                self.i += 1
                base = ""
                while out:
                    base = out.pop()
                    if base.strip():
                        break
                    base = ""
                out.append(f"{base} factorial" if base else "factorial")
                continue
            if ch == "/":
                out.append("divided by")
                self.i += 1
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

    def _sim_word(self, out: list[str]) -> str:
        """\\sim wears four hats in the bank: logic negation (\\sim p is
        'not p'), a distribution (X \\sim N(0,1) is 'distributed as'), an
        order of magnitude (t \\sim 10^{-3} is 'approximately'), and plain
        similarity (congruent-shape chapters). The neighbours decide."""
        j = self.i
        while j < self.n and self.s[j] in " \t\n":
            j += 1
        rest = self.s[j:j + 24]
        if rest[:1].isdigit():
            return "approximately"
        if re.match(r"[A-Z]\s*(\\left\s*)?\(", rest) or \
                re.match(r"(Bin|Poisson|Geo)\b", rest):
            return "is distributed as"
        prev = next((p for p in reversed(out) if p.strip()), "")
        prev_word = prev.split()[-1] if prev.split() else ""
        if (not prev or prev.rstrip().endswith("(")
                or prev_word in ("and", "or", "not", "implies", "if")) \
                and (rest.startswith("\\left") or rest.startswith("(")
                     or re.match(r"[a-zA-Z]", rest)):
            return "not"
        return "similar to"

    def _attach(self, base: str) -> str:
        """Consume one ^ or _ script at the cursor and attach it to the
        spoken base, returning the spoken whole: x^2 -> 'x squared',
        a_{CM} -> 'a C M' (subscripts are spoken bare, never 'sub'),
        v_0 -> 'v zero', x^{-1} -> 'x to the power minus 1',
        x^{1/2} -> 'square root of x', sin^{-1} -> 'inverse sine',
        log_{10} -> 'log base 10', 90^\\circ -> '90 degrees'."""
        kind = self.s[self.i]
        self.i += 1  # consume ^ or _
        body = self._group()
        if not body:
            return base
        if kind == "_":
            if base == "log":
                return f"log base {body}"
            if body == "0":
                return f"{base} zero" if base else "zero"
            if body.startswith("- "):
                body = "minus " + body[2:]
            return f"{base} {body}" if base else body
        if body.startswith("- "):
            body = "minus " + body[2:]
        if body == "dot":  # a radical's superscript dot: C^\bullet
            return f"{base} dot" if base else "dot"
        if base in _UNIT_SPOKEN and body in ("2", "3", "minus 1"):
            # cm^2 is "square centimetres", cm^-1 is "per centimetre"
            singular, plural = _UNIT_SPOKEN[base]
            if body == "2":
                return f"square {plural}"
            if body == "3":
                return f"cubic {plural}"
            return f"per {singular}"
        if body == "2":
            return f"{base} squared" if base else "squared"
        if body == "3":
            return f"{base} cubed" if base else "cubed"
        if body == "degrees":  # \circ reaches us already converted
            return f"{base} degrees" if base else "degrees"
        if body == "prime":
            return f"{base} prime" if base else "prime"
        if body == "transpose":  # A^\top is "A transpose", not a power
            return f"{base} transpose" if base else "transpose"
        if body in ("one half", "1 divided by 2"):
            return f"square root of {base}" if base else "square root"
        if body.startswith("- "):
            body = "minus " + body[2:]
        if base in _TRIG_WORDS and body == "minus 1":
            return f"inverse {base}"
        if not base:
            # a prescript: {}^n C_r is the binomial "n C r", spoken bare
            return body
        return f"{base} to the power {body}"

    def _postfix(self, ch: str) -> str:
        # a plain atom may be followed by ^ or _ (e.g. x^2, v_{cm})
        base = ch
        while self.i < self.n and self.s[self.i] in "^_":
            base = self._attach(base)
        return base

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
        if name in _SILENT:
            return ""
        if name in _DIMENSION:
            self._skip_dimension()
            return ""
        if name == "cline":
            self._group()  # a table rule's span is not spoken
            return ""
        if name == "cr":
            return ". "  # an old-style row break, like \\
        if name in ("phantom", "vphantom", "hphantom"):
            self._group()  # invisible space: its content is not spoken
            return ""
        if name == "substack":
            return self._group()
        if name == "buildrel":
            # \buildrel <label> \over <base>: the base is what is spoken
            self._group()
            self._skip_space()
            m2 = re.match(r"\\over(?![a-zA-Z])", self.s[self.i:])
            if m2:
                self.i += len(m2.group(0))
                return self._group()
            return ""
        if name == "root":
            # old-style \root n \of{x}
            idx = self._group()
            self._skip_space()
            m2 = re.match(r"\\of(?![a-zA-Z])", self.s[self.i:])
            if m2:
                self.i += len(m2.group(0))
            body = self._group()
            root = {"2": "square root of", "3": "cube root of",
                    "4": "fourth root of",
                    "5": "fifth root of"}.get(idx)
            return f"{root} {body}" if root else f"{idx} root of {body}"
        if name == "of":
            return ""
        if name == "pmod":
            return f"mod {self._group()}"
        if name in ("bmod", "mod"):
            return "mod"
        if name == "not":
            self._skip_space()
            if self._peek() == "=":
                self.i += 1
                return "not equal to"
            m2 = re.match(r"\\in(?![a-zA-Z])", self.s[self.i:])
            if m2:
                self.i += len(m2.group(0))
                return "not in"
            return "not"
        if name == "ce":
            return self._chemical()
        if name in ("xrightarrow", "xleftarrow"):
            self._skip_space()
            if self._peek() == "[":  # an optional under-label
                end = self.s.find("]", self.i)
                if end > 0:
                    self.i = end + 1
            self._group()  # the over-label is scaffolding
            return "goes to" if name == "xrightarrow" else "comes from"
        if name in ("overset", "underset", "stackrel"):
            return self._stacked(name)
        if name == "widehat":
            inner = self._group()
            # \widehat i is a unit vector ("i hat"); \widehat{ABC} is an
            # arc over letters, spoken bare
            return f"{inner} hat" if len(inner) == 1 else inner
        if name in ("overrightarrow", "overleftarrow"):
            return f"vector {self._group()}"
        if name in ("frac", "dfrac", "tfrac", "cfrac"):
            return _frac_phrase(self._group(), self._group())
        if name in ("binom", "dbinom", "tbinom"):
            return f"{self._group()} choose {self._group()}"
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
            if idx:
                idx = tex_to_speech(idx) if "\\" in idx else idx
                root = {"2": "square root of", "3": "cube root of",
                        "4": "fourth root of",
                        "5": "fifth root of"}.get(idx)
                return f"{root} {body}" if root else f"{idx} root of {body}"
            if "divided by" in body:
                return f"square root of the quantity {body}"
            return f"square root of {body}"
        if name == "color":
            self._group()  # a colour name is never spoken
            return ""
        if name == "textcolor":
            self._group()  # the colour; the text itself follows
            return self._group()
        if name in _WRAP_ONLY:
            inner = self._group()
            if name in ("underbrace", "overbrace"):
                self._skip_space()
                if self._peek() in "^_":
                    self.i += 1
                    self._group()  # the brace's label is not spoken
            return inner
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
            start = self.i
            out = self._raw_group()
            if not out and "\\" in self.s[start:self.i]:
                # the group held only commands (\boldsymbol{\alpha}):
                # re-read it as an expression rather than saying nothing
                self.i = start
                return self._group()
            return out
        if name in ("left", "right", "bigl", "bigr", "Bigl", "Bigr", "big",
                    "Big", "bigg", "Bigg", "limits", "nolimits", "tag",
                    "displaystyle", "langle", "rangle", "vert", "Vert"):
            if name == "tag":
                self._group()  # equation numbers are not spoken
            return ""
        if name in ("begin", "end"):
            self._group()  # environments are pre-processed; never spoken raw
            return ""
        if name in _GREEK:
            base = _GREEK[name]
            if name == "Omega" and re.search(
                    r"\d", self.s[:self.i - len(name) - 1]):
                # a value already spoken in this span makes \Omega the
                # unit: R = 6\Omega is "6 ohm". The sample space \Omega
                # opens its span, with no value before it.
                base = "ohm"
            while self.i < self.n and self.s[self.i] in "^_":
                base = self._attach(base)
            return base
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
        for _ in range(4):
            self._skip_space()
            m = re.match(r"\\(limits|nolimits)(?![a-zA-Z])",
                         self.s[self.i:])
            if m:  # \sum\limits_{..}^{..}: the marker carries no speech
                self.i += len(m.group(0))
                continue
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

    def _skip_dimension(self):
        """Swallow a TeX dimension (2pt, -0.5em, 3mu) after \\kern & kin."""
        self._skip_space()
        m = re.match(r"[+-]?[\d.]*[a-zA-Z]*", self.s[self.i:])
        if m:
            self.i += len(m.group(0))

    def _stacked(self, name: str) -> str:
        """\\overset / \\underset / \\stackrel: two groups, of which the
        second is the base that is spoken — except \\underset{..}{\\lim},
        where the dropped group was the limit's own condition."""
        top = self._group()
        start = self.i
        base = self._group()
        raw = self.s[start:self.i]
        if name == "underset" and "\\lim" in raw and top:
            cond = top.replace("goes to", "approaches")
            return f"the limit as {cond} of"
        return base

    def _chemical(self) -> str:
        """\\ce{H2SO4}: a formula is spoken letter by letter with its
        numbers bare — 'H 2 S O 4'. Charges and state symbols stay as
        their readable core."""
        raw = self._raw_group()
        raw = raw.replace("->", " gives ")
        raw = raw.replace("^", " ").replace("_", " ")
        raw = re.sub(r"([A-Za-z])(\d)", r"\1 \2", raw)
        raw = re.sub(r"(\d)([A-Za-z])", r"\1 \2", raw)
        raw = re.sub(r"([A-Z])(?=[A-Z])", r"\1 ", raw)
        return _tidy(raw)


def _join(parts: list[str]) -> str:
    text = " ".join(p for p in (p.strip() for p in parts) if p)
    return text


_ENV_RE = re.compile(r"\\begin\{([a-zA-Z*]+)\}(.*?)\\end\{\1\}", re.S)


def _speak_env(env: str, body: str, determinant: bool = False) -> str:
    rows = [r.strip() for r in
            re.split(r"\\\\|\\cr(?![a-zA-Z])", body)]
    if "matrix" in env or env == "array":
        # \begin{vmatrix} is a determinant, and so is a matrix wrapped
        # in | ... | bars — never "modulus of matrix"
        kind = "determinant" if (determinant or "vmatrix" in env) \
            else "matrix"
        spoken = []
        for r_i, row in enumerate(rows):
            if not row:
                continue
            cells = [tex_to_speech(c) for c in row.split("&")]
            spoken.append(f"row {r_i + 1}: " + ", ".join(cells))
        return f"{kind} with " + "; ".join(spoken)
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


def _single_bar_meanings(tex: str) -> str:
    """A lone bar inside P(...) is 'given' (P(A|B)); a lone bar or \\mid
    inside a { } group is 'such that' ({x | x > 0}). Paired bars are a
    modulus and are left for the modulus pass below."""
    # --- P( ... ): the first lone bar or \mid before the close paren
    pos = 0
    while True:
        m = re.search(r"P\s*\(", tex[pos:])
        if not m:
            break
        open_at = pos + m.end() - 1
        depth, j = 0, open_at
        while j < len(tex):
            if tex[j] == "(":
                depth += 1
            elif tex[j] == ")":
                depth -= 1
                if depth == 0:
                    break
            j += 1
        seg = tex[open_at + 1:j]
        new = re.sub(r"\\mid(?![a-zA-Z])", r" \text{given} ", seg, count=1)
        if new == seg and seg.count("|") == 1 and r"\|" not in seg:
            new = seg.replace("|", r" \text{given} ", 1)
        if new != seg:
            tex = tex[:open_at + 1] + new + tex[j:]
            pos = open_at + 1 + len(new)
        else:
            pos = j
    # --- { ... } groups: exactly one bar token, element-like text before
    pairs, stack = [], []
    i = 0
    while i < len(tex):
        if tex[i] == "\\" and i + 1 < len(tex) and tex[i + 1] == "{":
            stack.append(i)
            i += 2
            continue
        if tex[i] == "{":
            stack.append(i)
        elif tex[i] == "}" and stack:
            pairs.append((stack.pop(), i))
        i += 1
    edits = []  # (position, length) of bar tokens to replace
    used = set()
    for start, end in sorted(pairs, key=lambda p: p[1] - p[0]):
        content = tex[start + 1:end]
        bars = [(start + 1 + k, 1) for k, c in enumerate(content)
                if c == "|"]
        bars += [(start + 1 + mm.start(), len(mm.group(0)))
                 for mm in re.finditer(r"\\mid(?![a-zA-Z])", content)]
        bars = [b for b in bars if b[0] not in used]
        if len(bars) != 1:
            continue
        at, ln = bars[0]
        element = tex[start + 1:at]
        if not element.strip() or "=" in element or len(element) > 30:
            continue
        edits.append((at, ln))
        used.add(at)
    for at, ln in sorted(edits, reverse=True):
        tex = tex[:at] + r" \text{such that} " + tex[at + ln:]
    return tex


def tex_to_speech(tex: str) -> str:
    """Linearise one TeX fragment (no delimiters) into spoken English."""
    tex = _decode_entities(str(tex or ""))
    # |x| is a modulus and \|v\| a magnitude: name them before the parser
    # can pass the bars through as raw symbols. The words ride in a
    # \text{...} group so the parser keeps them whole ("of" spliced in
    # bare would be split into the letters "o f").
    tex = re.sub(r"\\\|([^|]+)\\\|",
                 lambda m: r" \text{magnitude of } " + m.group(1) + " ", tex)
    tex = _single_bar_meanings(tex)
    # environments (innermost wins because the regex is non-greedy and
    # we loop until none remain). The spoken rows splice back inside a
    # \text{...} group so the main parser keeps them whole — spliced in
    # bare, its letter-splitting would mangle short spoken words
    # ("divided by" -> "divided b y", "root of" -> "root o f").
    # A matrix wrapped in | ... | bars is a determinant: the bars are
    # consumed here, before the modulus pass can claim them.
    for _ in range(8):
        m = _ENV_RE.search(tex)
        if not m:
            break
        pre, post = tex[:m.start()].rstrip(), tex[m.end():].lstrip()
        det = False
        if (pre.endswith(r"\left|") or pre.endswith("|")) and \
                (post.startswith(r"\right|") or post.startswith("|")):
            det = True
            pre = pre[:-6] if pre.endswith(r"\left|") else pre[:-1]
            post = post[7:] if post.startswith(r"\right|") else post[1:]
            tex = pre + r" \text{" + _speak_env(
                m.group(1), m.group(2), det) + "} " + post
        else:
            tex = tex[:m.start()] + r" \text{" + _speak_env(
                m.group(1), m.group(2)) + "} " + tex[m.end():]
    # the modulus pass runs after the environments, so a determinant's
    # bars are already gone and only true |x| shapes remain
    tex = re.sub(r"(?<!\|)\|([^|\n]{1,60})\|(?!\|)",
                 lambda m: r" \text{modulus of } " + m.group(1) + " ", tex)
    out = _Parser(tex)._expr()
    # a lone unmatched bar is scaffolding, not speech
    return _tidy(out.replace("|", " "))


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
    "τ": " tau ", "ε": " epsilon ", "η": " eta ", "κ": " kappa ",
    "ξ": " xi ", "ζ": " zeta ", "ν": " nu ", "υ": " upsilon ",
    "ψ": " psi ", "Θ": " theta ", "Λ": " lambda ", "Π": " pi ",
    "Σ": " sigma ", "Ψ": " psi ",
    "Δ": " delta ", "Ω": " omega ", "×": " times ", "÷": " divided by ",
    "≤": " less than or equal to ", "≥": " greater than or equal to ",
    "≠": " not equal to ", "≈": " approximately equal to ", "→": " gives ",
    "√": " square root of ", "°": " degrees ", "−": "-", "–": "-",
    "²": " squared ", "³": " cubed ", "∞": " infinity ",
    "±": " plus or minus ", "·": " times ", "∂": " partial ",
    "∫": " integral ", "∑": " sum ", "∈": " in ",
    "∝": " proportional to ", "∴": " therefore ", "∵": " because ",
    "₀": " zero ", "₁": " one ", "₂": " two ", "₃": " three ",
    "₄": " four ", "₅": " five ", "₆": " six ", "₇": " seven ",
    "₈": " eight ", "₉": " nine ",
    "ƒ": " f ", "⇌": " is in equilibrium with ", "∩": " intersection ",
    "∪": " union ", "⇒": " implies ", "º": " degrees ",
}

_SUPER_DIGITS = str.maketrans("⁰¹²³⁴⁵⁶⁷⁸⁹", "0123456789")


def _unicode_superscripts(text: str) -> str:
    """Superscript runs typed as Unicode (10⁻¹⁰, x²) in bank prose: spoken
    as powers, with ²/³ keeping their short names."""
    def repl(m: re.Match) -> str:
        base, sign, run = m.group(1), m.group(2), m.group(3)
        if not sign and run == "²":
            return f"{base} squared "
        if not sign and run == "³":
            return f"{base} cubed "
        digits = run.translate(_SUPER_DIGITS)
        return (f"{base} to the power "
                f"{'minus ' if sign == '⁻' else ''}{digits} ")
    # the superscript digits are not one Unicode block: ¹²³ live in
    # Latin-1 (U+00B9/B2/B3), the rest in U+2070–U+2079
    return re.sub(r"([A-Za-z0-9\)\]])(⁻|⁺)?([⁰¹²³⁴⁵⁶⁷⁸⁹]+)",
                  repl, text)

def _bare_power(m: re.Match) -> str:
    n = m.group(2)
    word = {"2": "squared", "3": "cubed"}.get(n)
    return m.group(1) + (" " + word if word else f" to the power {n}")


def _bare_sub(m: re.Match) -> str:
    token = m.group(2)
    return f"{m.group(1)} {'zero' if token == '0' else token}"


def _bare_scripts(text: str) -> str:
    """Scripts and symbols written without $...$ delimiters — concept
    notes store maths this way ("omega ^2", "e^x", "x_0", "a/b",
    "sqrt(2gh)"). Convert the common shapes to words; any ^ or _ left
    over is dropped by linearise's final sweep, so the readable core is
    spoken and the markup never is."""
    text = re.sub(r"\bsqrt\s*\(", "square root of (", text)
    text = text.replace(">=", " greater than or equal to ")
    text = text.replace("<=", " less than or equal to ")
    text = text.replace("!=", " not equal to ")
    text = re.sub(r"(\d)\s*/\s*(\d)",
                  lambda m: _natural_fraction(m.group(1), m.group(2))
                  or f"{m.group(1)} divided by {m.group(2)}", text)
    text = re.sub(r"(\d)\s*/\s*([A-Za-z])", r"\1 divided by \2", text)
    text = re.sub(r"([A-Za-z])\s*/\s*(\d)", r"\1 divided by \2", text)
    text = re.sub(r"\^\s*degrees\b", " degrees", text)
    text = re.sub(r"\b(sine|cosine|tangent)\s*\^\s*-\s*1\b",
                  r"inverse \1", text)
    text = re.sub(r"([A-Za-z0-9])\s*\^\s*-\s*(\d+)",
                  lambda m: f"{m.group(1)} to the power minus {m.group(2)}",
                  text)
    text = re.sub(r"([A-Za-z0-9])\s*\^\s*(\d+)\s*/\s*(\d+)",
                  lambda m: f"{m.group(1)} to the power {m.group(2)} "
                            f"divided by {m.group(3)}", text)
    text = re.sub(r"([A-Za-z0-9])\s*\^\{(\d+)\}", _bare_power, text)
    text = re.sub(r"([A-Za-z0-9])\s*\^(\d+)\b", _bare_power, text)
    text = re.sub(r"([A-Za-z0-9])\s*\^\s*([A-Za-z]+)\b",
                  lambda m: f"{m.group(1)} to the power {m.group(2)}", text)
    text = re.sub(r"([A-Za-z0-9])_\{(\w+)\}", _bare_sub, text)
    text = re.sub(r"([A-Za-z0-9])_(\w+)\b", _bare_sub, text)
    return text


# units written plainly in prose ("5 m/s", "9.8 m/s^2"): spoken in full
_PROSE_UNITS = [
    (re.compile(r"(\d)\s*(?:m/s\^2|m/s²)\b"), "metres per second squared"),
    (re.compile(r"(\d)\s*m/s\b"), "metres per second"),
    (re.compile(r"(\d)\s*km/h\b"), "kilometres per hour"),
    (re.compile(r"(\d)\s*rad/s\b"), "radians per second"),
    (re.compile(r"(\d)\s*cm/s\b"), "centimetres per second"),
]


def _tidy(text: str) -> str:
    text = re.sub(r"\s+", " ", text)
    text = re.sub(r"\s+([,.;:!?])", r"\1", text)
    text = text.replace(" .", ".").replace(" ,", ",")
    text = re.sub(r",\s*,+", ",", text)
    text = re.sub(r"([.!?])\s*,", r"\1", text)
    return text.strip(" ")


def linearise(md: str, max_chars: int = MAX_SPEECH_CHARS) -> str:
    """Full pipeline: answer markdown → speakable plain English."""
    text = _decode_entities(str(md or ""))
    # fenced code: dropped entirely
    text = re.sub(r"```[^\n]*\n.*?```", " ", text, flags=re.S)
    # citations are visual cross-references — dropped (see module docstring)
    text = _CITE_RE.sub("", text)
    # maths spans → spoken TeX
    for rx, _disp in _MATH_SPANS:
        text = rx.sub(lambda m: " " + tex_to_speech(m.group(1)) + " ", text)
    # stray TeX outside delimiters (models do this): linearise \-commands
    # (up to two argument groups, so a stray \frac{a}{b} survives whole)
    text = re.sub(r"\\[a-zA-Z]+(?:\{[^{}]*\}){0,2}",
                  lambda m: " " + tex_to_speech(m.group(0)) + " ", text)
    # units in prose are spoken in full ("5 m/s" -> "5 metres per second")
    for rx, words in _PROSE_UNITS:
        text = rx.sub(lambda m: f"{m.group(1)} {words}", text)
    # scripts and symbols written without $...$ (concept notes do this)
    text = _bare_scripts(text)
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
    # last-resort safety: no markup character may reach the voice — a
    # leftover brace, backslash, caret or underscore is dropped, and its
    # readable core stays.
    text = text.replace("{", " ").replace("}", " ").replace("\\", " ")
    text = text.replace("^", " ").replace("_", " ")
    text = _unicode_superscripts(text)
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


# ---------------------------------------------------------------------------
# Spoken scripts (Listen quality Q1) + per-unit tone shaping (Q2)
# ---------------------------------------------------------------------------
# speech_units() above linearises prose and splits it into sentences — the
# voice then reads a textbook aloud. spoken_units() instead builds the
# SPOKEN SCRIPT a teacher would say, deterministically (no model call, no
# added latency at press time), mirroring the walk's design where every
# line has its own narration:
#
# - a framing line opens a long answer ("Chalo, isko step by step
#   samajhte hain.") — the empathy/orientation beat Quizrr's explainer
#   starts with before any maths;
# - markdown headings become spoken signposts ("Ab dekhte hain — …");
# - a check-in closes each section ("Samajh aa gaya? Aage badhte hain.")
#   and one closes the whole answer;
# - bold key terms are KEPT as markers (key_terms on the unit) instead of
#   being stripped by linearise() the way they are today;
# - every unit carries a kind, and the kind carries the per-unit prosody
#   (rate/pitch) the synthesis layer applies — on the free Edge route
#   per-unit prosody is the only shaping that exists (edge-tts escapes
#   any SSML in the text), so a check-in's questioning lift is pitch
#   +10Hz / rate −5% on that unit, and signposts run slightly slower.
#   (Pitch is in Hz, not percent: the pinned edge-tts validates pitch
#   against ^[+-]\d+Hz$ and refuses "+10%" — every question/checkin
#   unit failed synthesis with it, which is what used to trigger the
#   client's old browser-voice fallback mid-answer.)
#
# Short texts (a drill solution, a one-line card) get no frame and no
# check-ins — a teacher doesn't open a two-line answer with a ceremony.

FRAME_TEXT = "Chalo, isko step by step samajhte hain."
CHECKIN_TEXT = "Samajh aa gaya? Aage badhte hain."
CLOSING_TEXT = "Samajh aa gaya? Ye tha iska pura idea."
_SIGNPOST_PREFIX = "Ab dekhte hain — "
_SCRIPT_MIN_UNITS = 4  # frame + check-ins only at/above this many units

# kind -> edge-tts prosody for that unit (Q2). Frame stays neutral: the
# browser's fast-first-unit path fires it with default prosody before the
# server units arrive, and the two must produce the same cache key.
UNIT_PROSODY = {
    "frame": {"rate": "+0%", "pitch": "+0%"},
    "signpost": {"rate": "-8%", "pitch": "+0%"},
    "body": {"rate": "+0%", "pitch": "+0%"},
    "question": {"rate": "-5%", "pitch": "+10Hz"},
    "checkin": {"rate": "-5%", "pitch": "+10Hz"},
}

_BOLD_MARK = ("\x01", "\x02")  # survive linearise(); never reach synthesis


def unit_key(voice: str, rate: str, pitch: str, text: str) -> str:
    """The one cache key for a unit's audio — server memory/file caches,
    the browser's IndexedDB cache and the units payload all use this, so
    a clip synthesised anywhere is recognised everywhere."""
    import hashlib
    return hashlib.sha256(
        f"{voice}\x00{rate}\x00{pitch}\x00{text}".encode()).hexdigest()


def _protect_bold(text: str) -> str:
    """**term** / __term__ -> marked term, so linearise() cannot strip
    the emphasis signal the way it strips the markdown markers."""
    text = re.sub(r"\*\*(.+?)\*\*", _BOLD_MARK[0] + r"\1" + _BOLD_MARK[1],
                  text, flags=re.S)
    text = re.sub(r"__(.+?)__", _BOLD_MARK[0] + r"\1" + _BOLD_MARK[1],
                  text, flags=re.S)
    return text


def _unmark(spoken: str) -> tuple[str, list[str]]:
    """Strip bold markers from linearised text, returning the clean text
    and the key terms that were marked, in order."""
    terms = re.findall(
        re.escape(_BOLD_MARK[0]) + r"(.*?)" + re.escape(_BOLD_MARK[1]),
        spoken)
    clean = spoken.replace(_BOLD_MARK[0], "").replace(_BOLD_MARK[1], "")
    return _tidy(clean), [t.strip() for t in terms if t.strip()]


def _sentence_units(spoken: str) -> list[str]:
    """Sentence split + scrap merge + long-sentence split (the same
    discipline speech_units applies to a whole text, per section here)."""
    if not spoken:
        return []
    sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+", spoken)
                 if s.strip()]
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


_HEADING_RE = re.compile(r"^\s{0,3}#{1,6}\s+(.+?)\s*$")
# a bare label line ("Formulas:", "How JEE asks it:") — the shape the
# concept-sheet Listen text is assembled in; spoken as a signpost, not
# glued onto the neighbouring sentence.
_LABEL_LINE_RE = re.compile(r"^\s*([A-Za-z][A-Za-z /&'-]{1,40}):\s*$")
# a standalone bold lead-in line, in its bold-protected form (spoken_units
# protects ** before sectioning, so the markers are what a bold line
# looks like by the time _sections sees it)
_BOLD_LINE_RE = re.compile(
    r"^\s*" + re.escape(_BOLD_MARK[0]) + r"(.+?)" + re.escape(_BOLD_MARK[1])
    + r"\s*:?[.]?\s*$")


def _sections(md: str) -> list[tuple[str, str]]:
    """Split markdown into (heading, body) sections. A heading line or a
    standalone bold lead-in line opens a section; text before the first
    heading is the untitled opening section."""
    sections: list[tuple[str, list[str]]] = []
    heading = ""
    body: list[str] = []
    for line in str(md or "").split("\n"):
        m = _HEADING_RE.match(line)
        bold = None if m else _BOLD_LINE_RE.match(line)
        label = None if (m or bold) else _LABEL_LINE_RE.match(line)
        if m or (bold and len(bold.group(1)) <= 80) or label:
            sections.append((heading, body))
            heading = (m.group(1) if m else
                       bold.group(1) if bold else label.group(1))
            body = []
        else:
            body.append(line)
    sections.append((heading, body))
    return [(h, "\n".join(b)) for h, b in sections if h or "\n".join(b).strip()]


def spoken_units(md: str, max_chars: int = MAX_SPEECH_CHARS) -> list[dict]:
    """Build the spoken script for a Listen text: a list of units, each
    {text, kind, key_terms, rate, pitch} with kind one of frame /
    signpost / body / question / checkin. Deterministic; no I/O."""
    script: list[dict] = []

    def add(text: str, kind: str, key_terms: list[str] | None = None):
        prosody = UNIT_PROSODY[kind]
        script.append({"text": text, "kind": kind,
                       "key_terms": key_terms or [],
                       "rate": prosody["rate"], "pitch": prosody["pitch"]})

    content: list[dict] = []  # signposts + body/question units, in order
    for heading, body_md in _sections(_protect_bold(md)):
        if heading:
            h_text, h_terms = _unmark(linearise(heading))
            if h_text:
                h_text = h_text.rstrip(".!?") + "."
                content.append({"text": _SIGNPOST_PREFIX + h_text,
                                "kind": "signpost", "key_terms": h_terms})
        body_text, body_terms = _unmark(linearise(body_md))
        for sent in _sentence_units(body_text):
            # key terms were unmarked section-wide above; re-attach the
            # ones that land in this sentence.
            terms = [t for t in body_terms if t and t in sent]
            kind = "question" if sent.rstrip().endswith("?") else "body"
            content.append({"text": sent, "kind": kind, "key_terms": terms})

    # keep the whole script inside the spoken-length budget
    total, kept = 0, []
    for unit in content:
        total += len(unit["text"])
        if total > max_chars and kept:
            break
        kept.append(unit)
    content = kept

    long_form = len(content) >= _SCRIPT_MIN_UNITS
    seen_signpost = False
    if long_form:
        add(FRAME_TEXT, "frame")
    for unit in content:
        if unit["kind"] == "signpost":
            if long_form and seen_signpost:
                add(CHECKIN_TEXT, "checkin")
            seen_signpost = True
        add(unit["text"], unit["kind"], unit["key_terms"])
    if long_form:
        add(CLOSING_TEXT, "checkin")
    return script
