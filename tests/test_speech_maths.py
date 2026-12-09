"""Corpus tests for jeerag.speech maths reading — Suyash's standard
(2026-12-09): a formula must turn into the words a teacher would say,
automatically. \\frac{q}{p} is "q divided by p", never raw KaTeX and
never a dumb reading.

Every case below is a formula of the kind that appears in real jeerag
answers — the rotational-mechanics set is the one from Suyash's own
chat (torque about a hinge, string-cut twins, R_A = mg/4), the rest are
Gauss's law, SHM, derivatives, inverse trig, combinatorics and the
other shapes the teacher writes daily. Expected strings are exact:
this suite must pass 100%.

Run: python -m unittest tests.test_speech_maths -v
"""
import re
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from jeerag.speech import linearise, tex_to_speech

CASES = [
    # --- fractions: divided by, natural names, grouping ---------------
    (r"\frac{q}{p}", "q divided by p"),
    (r"\frac{3g}{2L}", "3 g divided by 2 L"),
    (r"\frac{mg}{4}", "m g divided by 4"),
    (r"\frac{1}{2}", "one half"),
    (r"\frac{1}{4}", "one fourth"),
    (r"\frac{1}{3}", "one third"),
    (r"\frac{2}{3}", "two thirds"),
    (r"\frac{3}{4}", "three fourths"),
    (r"\frac{5}{2}", "5 divided by 2"),
    (r"\frac{-3}{4}", "-3 divided by 4"),
    (r"\frac{a+b}{2}", "a + b, the whole divided by 2"),
    (r"\frac{x}{a+b}", "x divided by the quantity a + b"),
    (r"\frac{a+b}{c+d}", "a + b, the whole divided by the quantity c + d"),
    (r"\frac{\frac{a}{b}}{c}", "a divided by b, the whole divided by c"),
    (r"\frac{1}{1 + \frac{1}{x}}", "1 divided by the quantity 1 + 1 divided by x"),
    (r"\frac{n(n+1)}{2}", "n ( n + 1 ), the whole divided by 2"),
    (r"a/b", "a divided by b"),
    # --- rotational mechanics (Suyash's real chat) --------------------
    (r"\tau = I\alpha", "tau = I alpha"),
    (r"a_{CM} = \frac{L}{2}\alpha", "a C M = L divided by 2 alpha"),
    (r"\alpha = \frac{3g}{2L}", "alpha = 3 g divided by 2 L"),
    (r"R_A = \frac{mg}{4}", "R A = m g divided by 4"),
    (r"\alpha = \frac{12g}{7L}", "alpha = 12 g divided by 7 L"),
    (r"T = \frac{4mg}{7}", "T = 4 m g divided by 7"),
    (r"I_A = \frac{mL^2}{3}", "I A = m L squared divided by 3"),
    (r"I_{cm} = \frac{1}{2}mR^2", "I c m = one half m R squared"),
    (r"\vec{\tau} = \vec{r} \times \vec{F}",
     "vector tau = vector r cross vector F"),
    (r"a_{CM,x} = 0", "a C M, x = 0"),
    (r"\frac{K_{rot}}{K_{total}} = \frac{1}{3}",
     "K rot divided by K total = one third"),
    (r"K_{total}", "K total"),
    (r"\mu_k N", "mu k N"),
    # --- Gauss's law / electrostatics ---------------------------------
    (r"\oint \vec{E} \cdot d\vec{A} = \frac{Q_{enc}}{\epsilon_0}",
     "the closed integral vector E dot d vector A = Q enc divided by epsilon zero"),
    (r"E = \frac{\sigma}{2\epsilon_0}", "E = sigma divided by 2 epsilon zero"),
    (r"\epsilon_0 = 8.85 \times 10^{-12}",
     "epsilon zero = 8.85 times 10 to the power minus 12"),
    (r"\vec{E} \cdot \vec{B}", "vector E dot vector B"),
    (r"\hat{i} \times \hat{j} = \hat{k}", "i hat cross j hat = k hat"),
    # --- SHM / waves ----------------------------------------------------
    (r"\omega = \sqrt{\frac{k}{m}}",
     "omega = square root of the quantity k divided by m"),
    (r"T = 2\pi\sqrt{\frac{l}{g}}",
     "T = 2 pi square root of the quantity l divided by g"),
    (r"\sqrt{A^2 - x^2}", "square root of A squared - x squared"),
    (r"\sin^2\theta + \cos^2\theta = 1",
     "sine squared theta + cosine squared theta = 1"),
    (r"\sin\theta = \frac{\text{opp}}{\text{hyp}}",
     "sine theta = opp divided by hyp"),
    # --- powers, roots, exponents --------------------------------------
    (r"x^{1/2}", "square root of x"),
    (r"x^{\frac{1}{2}}", "square root of x"),
    (r"x^{-1}", "x to the power minus 1"),
    (r"10^{-3}", "10 to the power minus 3"),
    (r"e^{x^2}", "e to the power x squared"),
    (r"\sqrt[3]{8}", "cube root of 8"),
    (r"\sqrt[4]{x}", "fourth root of x"),
    (r"\frac{1}{\sqrt{2}}", "1 divided by square root of 2"),
    (r"v = \sqrt{\frac{2gh}{1 + \frac{I}{mR^2}}}",
     "v = square root of the quantity 2 g h divided by the quantity 1 + I divided by m R squared"),
    (r"90^\circ", "90 degrees"),
    (r"x^\prime", "x prime"),
    # --- calculus -------------------------------------------------------
    (r"\frac{dy}{dx}", "d y by d x"),
    (r"\frac{d}{dx}(x^2)", "d by d x ( x squared )"),
    (r"\frac{\partial y}{\partial x}", "partial y by partial x"),
    (r"\frac{d^2y}{dx^2}", "d squared y by d x squared"),
    (r"\frac{dx}{dt}", "d x by d t"),
    (r"\sum_{n=1}^{\infty} \frac{1}{n^2}",
     "the sum from n = 1 to infinity of 1 divided by n squared"),
    # --- trig / log ------------------------------------------------------
    (r"\sin^{-1} x", "inverse sine x"),
    (r"\tan^{-1}\left(\frac{1}{2}\right)", "inverse tangent ( one half )"),
    (r"\log_{10} x", "log base 10 x"),
    (r"\log_a b", "log base a b"),
    # --- combinatorics / modulus ----------------------------------------
    (r"\binom{n}{r}", "n choose r"),
    (r"\binom{10}{3}", "10 choose 3"),
    (r"|a - b|", "modulus of a - b"),
    (r"\|v\|", "magnitude of v"),
    (r"\left| \vec{a} \right|", "modulus of vector a"),
    # --- misc real shapes --------------------------------------------------
    (r"\frac{W}{t} = P", "W divided by t = P"),
    (r"\frac{1}{2} + \frac{1}{3}", "one half + one third"),
    (r"\omega \approx 5", "omega approximately equal to 5"),
    (r"\Delta x", "delta x"),
    (r"\text{m/s}", "metres per second"),
    # --- deep bank sweep (2026-12-09): shapes found by running the
    # converter over all 19,216 PYQ questions; qids are the real bank
    # questions each shape was taken from -------------------------------
    # \over is infix in the bank, not \frac syntax
    (r"{a+b \over c}", "a + b, the whole divided by c"),
    (r"{3 \over 4}", "three fourths"),
    (r"{dy \over dx}", "d y by d x"),
    # qid EU70jCKPetmQwgi9: conditional probability + \over together
    (r"P({B_G}|G) = {{10} \over {16}} = {5 \over 8}",
     "P ( B G given G ) = 10 divided by 16 = five eighths"),
    (r"P(A|B)", "P ( A given B )"),
    # qid ljadq9q3: set-builder \mid is "such that", not silence
    (r"\{(x, y) \in W \times W \mid x + y > 0\}",
     "( x, y ) in W times W such that x + y > 0"),
    (r"\{x \mid x > 0\}", "x such that x > 0"),
    # qid ntSo8ltNI3kPao4H: \overrightarrow, braced and bare
    (r"\overrightarrow{AB}", "vector A B"),
    (r"\overrightarrow a", "vector a"),
    # qid SUoKDdZSEYkrRjwJ: \widehat i is a unit vector; \widehat{ABC} an arc
    (r"\widehat i", "i hat"),
    (r"\widehat{ABC}", "ABC"),
    # qid j2lxIWGAe1k1pqXc: the prime in f'(x) must be spoken
    (r"f'(x) = 4", "f prime ( x ) = 4"),
    (r"f''(x)", "f double prime ( x )"),
    (r"A'", "A prime"),
    # qid 5d6Ld5edVvT7r0SH: factorial inside a fraction
    (r"\frac{1}{r!}", "1 divided by r factorial"),
    (r"n!", "n factorial"),
    # qid Ae3bAf5clPJFkbtA: \Omega after a value is the unit ohm; the
    # sample space at the head of a span stays omega
    (r"R = 6\Omega", "R = 6 ohm"),
    (r"\Omega = \{1, 2, 3\}", "omega = 1, 2, 3"),
    # qid h4URh3UyijpeHvTH: the equilibrium arrow is a phrase, not a name
    (r"A \rightleftharpoons B", "A is in equilibrium with B"),
    # qid mp9u5cn0: vmatrix is a determinant; so is a bar-wrapped matrix
    (r"\begin{vmatrix} a & b \\ c & d \end{vmatrix}",
     "determinant with row 1: a, b; row 2: c, d"),
    (r"\left| \begin{matrix} a & b \\ c & d \end{matrix} \right|",
     "determinant with row 1: a, b; row 2: c, d"),
    (r"\begin{matrix} a & b \\ c & d \end{matrix}",
     "matrix with row 1: a, b; row 2: c, d"),
    # \sim: distribution, logic negation, similarity, order of magnitude
    (r"X \sim N(0, 1)", "X is distributed as N ( 0, 1 )"),
    # qid IKF8zEfPChsloJ2J: \sim p is "not p" in the reasoning chapter
    (r"\sim \left( {p \leftrightarrow \sim q} \right)",
     "not ( p if and only if not q )"),
    (r"\triangle ABC \sim \triangle DEF",
     "triangle ABC similar to triangle DEF"),
    (r"t \sim 10^{-3}", "t approximately 10 to the power minus 3"),
    # qid 9o9lRt7vfpS59rnX: \sum\limits and the prescript {}^nC_r together
    (r"\sum\limits_{r = 0}^n \frac{1}{{}^nC_r}",
     "the sum from r = 0 to n of 1 divided by n C r"),
    (r"{{}^n{C_r}}", "n C r"),
    # qid kJAXWKzFjLzd8NnZ: bare ln, no backslash in the bank text
    (r"\ln K_{eq}", "natural log K e q"),
    (r"ln x", "natural log x"),
    # units inside \text{} / \mathrm{} are spoken in full
    (r"\mathrm{~cm}", "centimetres"),
    (r"5 \text{ cm}", "5 centimetres"),
    (r"\text{cm}^2", "square centimetres"),
    (r"\text{cm}^3", "cubic centimetres"),
    (r"\text{cm}^{-1}", "per centimetre"),
    (r"\text{g/mol}", "grams per mole"),
    (r"\text{kg}", "kilograms"),
    # qid 1lgvv7bnc: \ce formulae read letter by letter with numbers bare
    (r"\ce{H2SO4}", "H 2 S O 4"),
    # command names that used to be spoken raw
    (r"\ldots", "dot dot dot"),
    (r"a \wedge b", "a and b"),
    (r"p \vee q", "p or q"),
    (r"\underline{AB}", "A B"),
    (r"\boldsymbol{\alpha}", "alpha"),
    (r"\therefore x = 1", "therefore x = 1"),
    (r"a \geqslant b", "a greater than or equal to b"),
    (r"a \gg b", "a much greater than b"),
    (r"\lfloor x \rfloor", "floor of x"),
    (r"\gcd(a, b)", "g c d ( a, b )"),
    (r"a \pmod{n}", "a mod n"),
    # old-style and stacked constructs
    (r"\root 3 \of{x}", "cube root of x"),
    (r"\mathop{\rm lim}_{x \to 0} f(x)", "lim x goes to 0 f ( x )"),
    (r"\underset{x \to 0}{\lim} f(x)",
     "the limit as x approaches 0 of f ( x )"),
    (r"\stackrel{\text{def}}{=}", "="),
    (r"\eqalign{a &= b \cr c &= d}", "a = b. c = d"),
    (r"{\buildrel \alpha \over =}", "="),
    (r"\kern 2pt x", "x"),
    (r"\phantom{xyz} a", "a"),
    # qid 1l4aufqso: \hbar is "h bar"; qid lv0vxbzn: A^\top is a transpose
    (r"L = n\hbar", "L = n h bar"),
    (r"A^\top", "A transpose"),
    # qid kGFNoDOimVAYdSaC: a bare arrow keeps its plain name
    (r"M \leftarrow SCN", "M left arrow SCN"),
    # qid 1l6nxtp6c: the other equilibrium arrow pair; a subscript typed
    # inside \mathrm{...} must not leak its underscore
    (r"2\mathrm{NO} \rightleftarrows 2\mathrm{NO_2}",
     "2 NO is in equilibrium with 2 NO 2"),
]


class MathsCorpusTests(unittest.TestCase):
    def test_corpus(self):
        self.assertGreaterEqual(len(CASES), 60)
        for tex, expected in CASES:
            with self.subTest(tex=tex):
                self.assertEqual(tex_to_speech(tex), expected)

    def test_no_markup_survives_any_case(self):
        for tex, _expected in CASES:
            out = tex_to_speech(tex)
            with self.subTest(tex=tex):
                self.assertNotIn("\\", out)
                self.assertNotIn("{", out)
                self.assertNotIn("}", out)
                self.assertIsNone(re.search(
                    r"\b(frac|sqrt|binom|langle|rangle|tilde)\b", out), out)
                self.assertIsNone(re.search(r"\bsub\b", out), out)


class LineariseMathsTests(unittest.TestCase):
    def test_prose_units_spoken_in_full(self):
        out = linearise("The speed is 5 m/s and g is 9.8 m/s^2 here.")
        self.assertIn("5 metres per second", out)
        self.assertIn("9.8 metres per second squared", out)

    def test_entities_become_words(self):
        out = linearise(r"Check $x &lt; 2$ and a &lt; b.")
        self.assertNotIn("&lt;", out)
        self.assertIn("less than", out)

    def test_bank_unicode_and_entities(self):
        # qid mav07qvi's solution uses &reals;; bank prose also carries
        # the ƒ function sign, Unicode superscripts and set symbols
        out = linearise("Let &reals; be the set, ƒ(x) = 2x, "
                        "A ⇌ B at 10⁻¹⁰ mol, A ∩ B, p ⇒ q, 45º")
        self.assertNotIn("&reals;", out)
        self.assertIn("f (x)", out)
        self.assertIn("is in equilibrium with", out)
        self.assertIn("10 to the power minus 10", out)
        self.assertIn("intersection", out)
        self.assertIn("implies", out)
        self.assertIn("45 degrees", out)

    def test_stray_frac_outside_dollars(self):
        out = linearise(r"Energy is \frac{1}{2}mv^2 always.")
        self.assertIn("one half", out)
        self.assertIn("mv squared", out)
        self.assertNotIn("\\", out)
        self.assertNotIn("{", out)
        self.assertNotIn("^", out)

    def test_full_answers_have_no_markup_left(self):
        answers = [
            # rotational mechanics, in the shape of Suyash's real chat
            ("Torque about fixed $A$ gives $mg\\frac{L}{2} = I_A\\alpha$ "
             "with $I_A = \\frac{mL^2}{3}$, so $\\alpha = \\frac{3g}{2L}$ "
             "clockwise. Also $a_{CM} = \\frac{L}{2}\\alpha = \\frac{3g}{4}$ "
             "downward, and $A_y = \\frac{mg}{4}$ upward: "
             "$\\boxed{R_A = \\frac{mg}{4} \\text{ vertical}}$"),
            # Gauss's law
            ("By Gauss's law, $\\oint \\vec{E} \\cdot d\\vec{A} = "
             "\\frac{Q_{enc}}{\\epsilon_0}$, so the field at distance $r$ "
             "is $E = \\frac{\\sigma}{2\\epsilon_0}$ and the flux through "
             "the cap is $\\Phi = \\frac{Q}{2\\epsilon_0}$."),
            # SHM
            ("For the pendulum, $\\omega = \\sqrt{\\frac{g}{l}}$ and "
             "$T = 2\\pi\\sqrt{\\frac{l}{g}}$; the velocity is "
             "$v = \\omega\\sqrt{A^2 - x^2}$, maximal at the mean position."),
        ]
        for md in answers:
            out = linearise(md)
            with self.subTest(md=md[:40]):
                self.assertNotIn("\\", out)
                self.assertNotIn("{", out)
                self.assertNotIn("}", out)
                self.assertNotIn("$", out)
                self.assertIsNone(re.search(
                    r"\b(frac|sqrt|binom|langle|rangle|tilde)\b", out), out)
                self.assertIsNone(re.search(r"\bsub\b", out), out)


if __name__ == "__main__":
    unittest.main()
