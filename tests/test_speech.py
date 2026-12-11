"""Unit tests for jeeguru.speech — the markdown+LaTeX → spoken English
lineariser that feeds both the Edge TTS endpoint and the browser
speechSynthesis fallback. Pure function: no network, no fixtures.

Run: python -m unittest tests.test_speech -v   (or discover -s tests)
"""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from jeeguru.speech import linearise, speech_units, tex_to_speech


class TexToSpeechTests(unittest.TestCase):
    def test_simple_fraction(self):
        self.assertEqual(tex_to_speech(r"\frac{1}{2}mv^2"),
                         "one half m v squared")

    def test_fraction_of_expressions(self):
        out = tex_to_speech(r"\frac{K_{rot}}{K_{total}} = \frac{1}{3}")
        self.assertIn("K rot divided by K total", out)
        self.assertIn("one third", out)

    def test_dfrac_and_tfrac(self):
        self.assertEqual(tex_to_speech(r"\dfrac{a}{b}"), "a divided by b")
        self.assertEqual(tex_to_speech(r"\tfrac{x}{y}"), "x divided by y")

    def test_powers(self):
        self.assertEqual(tex_to_speech(r"x^2 + x^3 + x^n"),
                         "x squared + x cubed + x to the power n")

    def test_sqrt(self):
        self.assertEqual(tex_to_speech(r"\sqrt{2}"), "square root of 2")
        self.assertEqual(tex_to_speech(r"\sqrt{x^2 + y^2}"),
                         "square root of x squared + y squared")
        self.assertEqual(tex_to_speech(r"\sqrt[3]{8}"), "cube root of 8")

    def test_boxed_announces_final_answer(self):
        self.assertEqual(tex_to_speech(r"\boxed{\frac{1}{3}}"),
                         "the final answer is one third")

    def test_greek_and_operators(self):
        out = tex_to_speech(r"\mu_s \geq \tan\theta \approx 0.5 \pm 0.1")
        self.assertIn("mu s", out)
        self.assertIn("greater than or equal to", out)
        self.assertIn("tangent theta", out)
        self.assertIn("approximately", out)
        self.assertIn("plus or minus", out)

    def test_integral_with_limits(self):
        out = tex_to_speech(r"\int_0^1 x^2 \, dx")
        self.assertTrue(out.startswith("the integral from 0 to 1 of"), out)
        self.assertIn("x squared", out)

    def test_sum_and_limit(self):
        out = tex_to_speech(r"\sum_{i=1}^{n} i = \frac{n(n+1)}{2}")
        self.assertIn("the sum from i = 1 to n of", out)
        out = tex_to_speech(r"\lim_{x \to 0} \frac{\sin x}{x} = 1")
        self.assertIn("the limit as x approaches 0 of", out)
        self.assertIn("sine x divided by x", out)

    def test_vector_and_text(self):
        out = tex_to_speech(r"\vec{F} = m\vec{a}, \quad \text{KE} = \frac{1}{2}mv^2")
        self.assertIn("vector F = m vector a", out)
        self.assertIn("KE = one half m v squared", out)

    def test_aligned_rows_become_sentences(self):
        out = tex_to_speech(
            r"\begin{aligned} (a+b)^2 &= a^2 + 2ab + b^2 \\ &= a^2 + b^2 \end{aligned}")
        self.assertIn("a + b", out)
        self.assertIn("squared", out)
        self.assertIn(". ", out)  # row break became a sentence break

    def test_cases(self):
        out = tex_to_speech(
            r"f(x) = \begin{cases} x^2, & x \geq 0 \\ -x, & x < 0 \end{cases}")
        self.assertIn("cases:", out)
        self.assertIn("x squared", out)

    def test_matrix(self):
        out = tex_to_speech(r"\begin{pmatrix} a & b \\ c & d \end{pmatrix}")
        self.assertIn("matrix with row 1: a, b; row 2: c, d", out)

    def test_degrees(self):
        self.assertIn("degrees", tex_to_speech(r"90^\circ"))


class LineariseTests(unittest.TestCase):
    def test_full_answer_pipeline(self):
        md = (
            "## Verdict\n\n"
            "For a rolling disc, $I_{cm} = \\frac{1}{2}mR^2$ and $v = \\omega R$.\n\n"
            "$$\\boxed{\\frac{K_{rot}}{K_{total}} = \\frac{1}{3}}$$ "
            "(20 ROTATION NOTES.pdf, p.21)\n\n"
            "**Remember:** the disc note confirms this (30th Jan Shift-2.pdf, p.7)."
        )
        out = linearise(md)
        self.assertNotIn("##", out)
        self.assertNotIn("**", out)
        self.assertNotIn("p.21", out)          # citations dropped
        self.assertNotIn("NOTES.pdf", out)
        self.assertIn("the final answer is K rot divided by K total = one third", out)
        self.assertIn("I c m = one half m R squared", out)

    def test_bracket_delimiters(self):
        out = linearise(r"Energy \(E = mc^2\) and \[ \int_0^1 x^2 dx = \frac{1}{3} \]")
        self.assertIn("E = m c squared", out)
        self.assertIn("the integral from 0 to 1 of", out)

    def test_code_fence_dropped(self):
        out = linearise("Before.\n\n```python\nprint('x')\n```\n\nAfter.")
        self.assertNotIn("print", out)
        self.assertIn("Before.", out)
        self.assertIn("After.", out)

    def test_table_spoken_as_rows(self):
        md = "| Quantity | Value |\n|---|---|\n| Mass | $2\\,\\text{kg}$ |\n"
        out = linearise(md)
        self.assertIn("Quantity, Value.", out)
        # units in \text{...} are spoken in full (deep-sweep rule)
        self.assertIn("Mass, 2 kilograms.", out)

    def test_unicode_physics_symbols(self):
        out = linearise("Limiting friction is μN, at θ = 30°, ω ≈ 5 rad/s.")
        self.assertIn("mu N", out)
        self.assertIn("theta = 30 degrees", out)
        self.assertIn("omega approximately equal to 5", out)

    def test_truncation_at_sentence_boundary(self):
        md = " ".join(f"Sentence number {i} explains rolling." for i in range(200))
        out = linearise(md, max_chars=500)
        self.assertLessEqual(len(out), 501)
        self.assertTrue(out.endswith("."))

    def test_empty_and_plain(self):
        self.assertEqual(linearise(""), "")
        self.assertEqual(linearise("Just words."), "Just words.")


class SpeechUnitsTests(unittest.TestCase):
    """speech_units: the QIS voice standard — one sentence per spoken unit,
    say-line cap 360 chars, tiny fragments merged, maths spoken as words."""

    def test_one_sentence_per_unit(self):
        units = speech_units("The block rests on the table. Friction acts "
                             "along the surface. It never acts vertically.")
        self.assertEqual(units, ["The block rests on the table.",
                                 "Friction acts along the surface.",
                                 "It never acts vertically."])

    def test_maths_inside_units_is_spoken(self):
        units = speech_units(r"Kinetic energy is $\frac{1}{2}mv^2$ here.")
        self.assertEqual(len(units), 1)
        self.assertIn("one half m v squared", units[0])

    def test_tiny_fragment_merges_forward(self):
        units = speech_units("Yes. The normal reaction balances the weight "
                             "of the block on the table.")
        self.assertEqual(len(units), 1)
        self.assertTrue(units[0].startswith("Yes. The normal reaction"))

    def test_long_sentence_splits_at_clauses_under_cap(self):
        s = ("The work done by friction depends on the frame of reference, "
             "and it changes when the observer changes, even though the "
             "underlying physics stays exactly the same, which is the whole "
             "point of this example, so watch the signs carefully, because "
             "the relative displacement is what matters, not the absolute "
             "displacement of either surface taken on its own, and this is "
             "where most students lose the mark in the examination, since "
             "they use the displacement of the block alone, which is only "
             "correct in the ground frame, and not in any other frame, ever.")
        units = speech_units(s)
        self.assertGreater(len(units), 1)
        for u in units:
            self.assertLessEqual(len(u), 360)
        self.assertEqual(" ".join(units), s)

    def test_unpunctuated_run_hard_splits_under_cap(self):
        units = speech_units(" ".join(["word"] * 200))
        self.assertGreater(len(units), 1)
        for u in units:
            self.assertLessEqual(len(u), 360)

    def test_units_are_idempotent_under_linearise(self):
        # /api/tts linearises whatever text it is given; a unit fetched via
        # mode:'units' is later posted back for its audio, so linearising a
        # unit must return the unit unchanged (same words both ways).
        md = (r"The energy is $\frac{1}{2}mv^2$, and $\sqrt{2}$ appears. "
              r"Also $\int_0^1 x^2 \, dx$ equals a third.")
        for u in speech_units(md):
            self.assertEqual(linearise(u), u)

    def test_empty(self):
        self.assertEqual(speech_units(""), [])
        self.assertEqual(speech_units("   "), [])


class ProsodyContractTests(unittest.TestCase):
    """UNIT_PROSODY values must be synthesisable by the pinned edge-tts:
    it validates rate as ^[+-]\\d+%$ and pitch as ^[+-]\\d+Hz$ and raises
    ValueError otherwise. Pitch "+10%" did exactly that — every
    question/checkin unit 502'd, which is what used to trigger the
    client's old browser-voice fallback mid-answer. The neutral pitch
    "+0%" is a sentinel the synth layer never passes through, so it is
    the one allowed non-Hz value."""

    def test_prosody_values_match_edge_tts_validation(self):
        import re
        from jeeguru.speech import UNIT_PROSODY
        for kind, p in UNIT_PROSODY.items():
            self.assertRegex(p["rate"], r"^[+-]\d+%$", f"{kind} rate")
            if p["pitch"] != "+0%":
                self.assertRegex(p["pitch"], r"^[+-]\d+Hz$", f"{kind} pitch")

    def test_spoken_units_carry_valid_prosody(self):
        from jeeguru.speech import spoken_units
        md = ("## Torque\nTorque is the turning effect of a force. "
              "It depends on the lever arm. The formula uses sine of the "
              "angle between them. Samajh aa gaya? The torque is "
              r"$\tau = rF\sin\theta$ here and it is a vector quantity.")
        kinds = {u["kind"] for u in spoken_units(md)}
        self.assertIn("checkin", kinds)
        for u in spoken_units(md):
            if u["pitch"] != "+0%":
                self.assertTrue(u["pitch"].endswith("Hz"), u)


class SpokenVsCaptionTests(unittest.TestCase):
    """Caption = what the voice says (Suyash, 2026-12-11): captions are
    rewritten for voice reading. JEE is never said "jee"; ion charges
    are never powers; English default, no Hindi."""

    def test_jee_spoken_as_letters(self):
        out = linearise("In JEE Main, this PYQ is from NCERT.")
        self.assertIn("J E E Main", out)
        self.assertIn("P Y Q", out)
        self.assertIn("N C E R T", out)
        self.assertNotIn(" JEE ", f" {out} ")

    def test_reaction_spoken_naturally(self):
        out = linearise("CaCO3 + 2HCl \u2192 CaCl2 + CO2. NH4+ is not one.")
        self.assertIn("Ca C O 3 + 2 H C l gives Ca Cl 2 + C O 2", out)
        self.assertIn("N H 4 plus", out)

    def test_caption_is_exactly_what_voice_says(self):
        from jeeguru.speech import spoken_units
        units = spoken_units(
            "# How JEE asks it\nIn JEE Main, H2SO4 reacts. "
            "CaCO3 + 2HCl \u2192 CaCl2.")
        self.assertTrue(units)
        for u in units:  # frame/signpost/body/checkin alike
            self.assertEqual(u["caption"], u["text"], u)
        body = [u for u in units if u["kind"] == "body"]
        self.assertIn("J E E", body[0]["caption"])
        self.assertIn("H 2 S O 4", body[0]["caption"])

    def test_ion_charges_never_powers(self):
        from jeeguru.speech import tex_to_speech
        cases = [
            # plain, as concept notes write them
            ("O2+", "O 2 plus"), ("O2-", "O 2 minus"),
            ("Fe2+", "F e 2 plus"), ("Fe3+", "F e 3 plus"),
            ("Ca2+", "C a 2 plus"), ("NH4+", "N H 4 plus"),
            ("H3O+", "H 3 O plus"), ("OH-", "O H minus"),
            ("SO42-", "S O 4 2 minus"), ("SO4 2-", "S O 4 2 minus"),
            ("CO32-", "C O 3 2 minus"),
            # bare scripts
            ("O_2^+", "O 2 plus"), ("SO_4^{2-}", "S O 4 2 minus"),
            ("Fe^2+", "F e 2 plus"),
            # Unicode sub/superscripts
            ("O\u2082\u207a", "O 2 plus"), ("Fe\u00b2\u207a", "F e 2 plus"),
            ("SO\u2084\u00b2\u207b", "S O 4 2 minus"),
            ("NH\u2084\u207a", "N H 4 plus"), ("H\u2082SO\u2084", "H 2 S O 4"),
        ]
        for written, spoken in cases:
            self.assertEqual(linearise(written), spoken, written)
        for tex, spoken in [(r"O_2^+", "O 2 plus"),
                            (r"O^{2+}", "O 2 plus"),
                            (r"Fe^{2+}", "F e 2 plus"),
                            (r"SO_4^{2-}", "S O 4 2 minus"),
                            (r"\ce{O2+}", "O 2 plus"),
                            (r"\ce{SO4^2-}", "S O 4 2 minus"),
                            (r"e^-", "e minus")]:
            self.assertEqual(tex_to_speech(tex), spoken, tex)
        # real powers stay powers
        self.assertEqual(tex_to_speech(r"x^2"), "x squared")
        self.assertEqual(linearise("10\u207b\u00b3"),
                         "10 to the power minus 3")

    def test_chemistry_writers_caption_design(self):
        # Suggestions from the chemistry concept-note writers
        # (Suyash, 2026-12-11): reagents letter-spaced, radicals
        # named, caption = voice on the exact screenshot lines.
        from jeeguru.speech import spoken_units, tex_to_speech
        out = linearise(
            "NBS keeps the $Br_2$ concentration low: NBS reacts "
            "with HBr impurity to release $Br_2$.")
        self.assertIn("N B S keeps the B r 2 concentration", out)
        self.assertIn("with H B r impurity", out)
        self.assertEqual(tex_to_speech(r"Br^\bullet"),
                         "bromine radical")
        self.assertEqual(tex_to_speech(r"Cl^\bullet"),
                         "chlorine radical")
        units = spoken_units(
            "## NBS bromination\n"
            "- The slow step is $Br^\\bullet$ tearing the "
            "allylic H off. $NH_3$ gives succinimide.\n")
        for u in units:
            self.assertEqual(u["caption"], u["text"], u)
        joined = " ".join(u["text"] for u in units)
        self.assertIn("bromine radical tearing", joined)
        self.assertIn("N H 3 gives succinimide", joined)
        self.assertNotIn("dot", joined)

    def test_concept_note_rewritten_for_voice_english(self):
        from jeeguru.speech import spoken_units
        units = spoken_units(
            "## Equilibrium\n"
            "- O2+ forms when O2 loses one electron. "
            "Fe2+ becomes Fe3+ on oxidation.\n"
            "- Remember: SO4^2- carries two units of negative charge.\n")
        for u in units:
            self.assertEqual(u["caption"], u["text"], u)
            self.assertNotIn("to the power", u["text"])
            self.assertFalse(any("\u0900" <= c <= "\u097f"
                                 for c in u["text"]), u)
        joined = " ".join(u["text"] for u in units)
        self.assertIn("Next, Equilibrium.", joined)
        self.assertIn("O 2 plus forms when O 2 loses", joined)
        self.assertIn("S O 4 2 minus", joined)
        self.assertNotIn("Chalo", joined)      # no Hinglish by default
        self.assertNotIn("Samajh", joined)


if __name__ == "__main__":
    unittest.main()
