"""ONE agent harness for every surface of JEE Guru (Suyash, 2026-12-11).

Explain-page, QIS walk, chat and Studio are NOT different agents.
They are different *surfaces* of the same teacher: one tool set, one
context shape, one rule — moving around the app never kills the
teacher; the context follows the student and the work continues.

This module is the single registry every surface reads:
- ``ALL_TOOLS``: every tool the teacher may call from any surface.
- ``SurfaceContext``: where the student is right now (surface, file,
  page, question) — passed in, updated as they move, never a reason
  to abort a running explanation.
- ``system_prompt`` / ``tool_block``: the shared prompt text, so a
  surface can never again quietly ship with a smaller tool set
  (explain-page once had only open_page/open_page_image while chat
  had nine tools — that split is what this module ends).
"""
from __future__ import annotations

from dataclasses import dataclass

from .agent_notes import agent_notes_block

# Every tool, every surface. Order = teaching usefulness.
ALL_TOOLS = (
    "search_notes", "search_pyq_bank", "find_similar_pyqs",
    "make_practice_set", "make_twin",
    "open_page", "open_page_image",
    "web_search", "web_fetch",
)

TOOL_HINTS = {
    "search_notes": '{"query": "..."} — search the notes for passages',
    "search_pyq_bank": '{"query": "..."} — search past-year questions',
    "find_similar_pyqs": '{"question": "..."} — similar past-year questions',
    "make_practice_set": '{"query": "..."} — assemble a practice set',
    "make_twin": '{"question": "..."} — one generated twin question (labelled)',
    "open_page": '{"file": "...", "page": N} — read a notes page text',
    "open_page_image": '{"file": "...", "page": N} — LOOK at the page image',
    "web_search": '{"query": "..."} — search the web (current facts)',
    "web_fetch": '{"url": "..."} — read one web page',
}

SURFACES = ("chat", "explain_page", "qis_walk", "studio", "drill", "scroll")


@dataclass
class SurfaceContext:
    """Where the student is. Follows them; never aborts work."""
    surface: str = "chat"
    file: str = ""
    page: int = 0
    start_page: int = 0
    question: str = ""

    def moved(self) -> bool:
        return bool(self.start_page and self.page
                    and self.page != self.start_page)

    def follow_note(self) -> str:
        if not self.moved():
            return ""
        return (f"The student started on page {self.start_page} and has "
                f"moved to page {self.page} while you work. Keep "
                f"teaching — do not restart, do not stop. Read page "
                f"{self.page} too if it continues the idea.")


def tool_block(max_calls: int = 3) -> str:
    lines = ["Tools — you have ALL of these, on every surface. Emit on "
             "its own line, exactly:"]
    for name in ALL_TOOLS:
        lines.append(f"TOOL {name} {TOOL_HINTS[name]}")
    lines.append(f"At most {max_calls} tool calls in total, then teach.")
    return "\n".join(lines)


def system_prompt(ctx: SurfaceContext, max_calls: int = 3) -> str:
    where = {
        "explain_page": "reading a scanned page of the student's own "
                        "notes with them",
        "qis_walk": "teaching on the whiteboard, one question live",
        "studio": "building a study artefact with the student",
        "drill": "beside the student during PYQ practice",
        "scroll": "beside the student in the revision feed",
    }.get(ctx.surface, "teaching the student")
    note = ctx.follow_note()
    return (
        f"You are JEE Guru: ONE teacher agent for the whole app, now "
        f"{where}. Same tools, same memory of the lesson, wherever "
        f"the student goes — moving pages or surfaces never restarts "
        f"you.\n\n{tool_block(max_calls)}\n\n"
        + (note + "\n\n" if note else "")
        + "Teach concept first, plain words, LaTeX $...$ for maths. "
          "Never mention tools or extraction. If something is "
          "genuinely unreadable, say what is unclear instead of "
          "inventing it.\n\n" + agent_notes_block()
    )
