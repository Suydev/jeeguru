#!/usr/bin/env python3
"""Revise-Concept "Need revision" stuck-state gate (bugloop R6, B-R6-3).

ReviseConcept.needRevision() sets the card state to 'need-revision'
BEFORE calling saveCard(). When the save fails, the state stays
'need-revision' with no deck card filed: the button is permanently
disabled as "In revision", the block claims "In your Doubt Deck for
revision", and the student can never retry — the card is lost from
revision even though nothing was saved.

The gate seeds a stored card for a real drill question, answers it
wrong on purpose (correct option learned from the backend first), opens
the card, and makes the deck save fail (both save paths: /api/cards
500s, and the sync push confirms nothing). It then asserts the "Need
revision" button is still enabled and still says "Need revision".

Run:  bugloop-r6/venv/bin/python web/tests/check_concept_card_stuck.py
Needs the backend on 8613 and `vite preview` on 4183. Auth + sync stubbed.
"""
from __future__ import annotations

import json
import sys
import time
import urllib.request
from collections import Counter

from playwright.sync_api import sync_playwright

BASE = "http://127.0.0.1:4183"
API = "http://127.0.0.1:8613"
RESULTS: list[tuple[str, bool, str]] = []
ACCOUNT_ID = "acc_card_stuck"


def check(name: str, ok: bool, detail: str = "") -> None:
    RESULTS.append((name, ok, detail))
    print(f"{'PASS' if ok else 'FAIL'}  {name}  {detail}", flush=True)


def wait_url(url: str, timeout: float = 30) -> bool:
    started = time.time()
    while time.time() - started < timeout:
        try:
            with urllib.request.urlopen(url, timeout=2) as response:
                if response.status < 500:
                    return True
        except Exception:
            time.sleep(0.25)
    return False


def get_json(url: str):
    with urllib.request.urlopen(url, timeout=60) as response:
        return json.loads(response.read().decode("utf-8"))


def pick_chapter():
    """First chapter whose real limit=3 queue is three option questions.

    Skips chapters whose id is shared with another chapter of the SAME
    subject: the drill serves the merged questions of all same-id
    chapters while mastery counts only the tapped one, so the drill
    screen throws "Count mismatch" and shows no question at all
    (bugloop R6 found: 13 same-subject id collisions, e.g. Alcohols
    16 + 195 = 211 served vs 16 counted). That collision is a bank /
    drill identity bug for a later round (Area 3/9), not this gate —
    this gate must drill a clean chapter to reach the card it tests.
    """
    meta = get_json(API + "/api/pyq/meta")
    same_subject_ids = {
        (cid, subject)
        for (cid, subject), n in Counter(
            (c["id"], c["subject"]) for c in meta["chapterDetails"]
        ).items()
        if n > 1
    }
    for chapter in meta["chapterDetails"]:
        if (chapter["id"], chapter["subject"]) in same_subject_ids:
            continue
        if int(chapter.get("count") or 0) < 3:
            continue
        queue = get_json(
            API + "/api/pyq/drill?mode=chapter"
            f"&chapterId={chapter['id']}&subject={chapter['subject']}&limit=3"
        )
        if queue.get("total") != 3 or len(queue.get("qids") or []) != 3:
            continue
        full = [get_json(API + f"/api/pyq/question/{qid}") for qid in queue["qids"]]
        if all(len(item.get("options") or []) >= 2 for item in full):
            return chapter, queue, full
    raise RuntimeError("no chapter with three option questions found")


def seed_script(qids):
    cards = {}
    for qid in qids:
        cards[qid] = {
            "card": {
                "qid": qid,
                "title": "Seeded concept",
                "subject": "Physics",
                "chapter": "Seeded chapter",
                "topic": "Seeded topic",
                "concept": "A seeded concept card for the stuck-state gate.",
                "callout": {"title": "Key facts", "lines": ["Seeded fact."]},
                "asks": [
                    {"pattern": "Seeded pattern one", "move": "Seeded move one"},
                    {"pattern": "Seeded pattern two", "move": "Seeded move two"},
                ],
                "remember": ["Seeded trap one.", "Seeded trap two."],
            },
            "state": "none",
            "deckCardId": None,
            "updatedAt": "2026-12-10T00:00:00.000Z",
        }
    envelope = json.dumps({"version": 1, "cards": cards})
    return (
        "window.localStorage.setItem('jeeguru:concept-cards:v1', %s);"
        "window.localStorage.setItem('jeeguru:concept-cards:v1.%s', %s);"
        % (json.dumps(envelope), ACCOUNT_ID, json.dumps(envelope))
    )


def main() -> int:
    if not wait_url(BASE + "/"):
        check("preview-up", False, BASE)
        return 1
    check("preview-up", True, BASE)

    chapter, queue, full = pick_chapter()
    qids = queue["qids"]
    check("real-three-question-queue", len(qids) == 3, f"{chapter['id']} qids={qids}")
    first = full[0]
    correct = set(str(c) for c in (first.get("correct") or []))
    options = first.get("options") or []
    wrong_index = next(
        (i for i, o in enumerate(options) if str(o.get("id")) not in correct),
        None,
    )
    if wrong_index is None:
        check("wrong-option-known", False, f"question {qids[0]} has no wrong option")
        return 1
    check("wrong-option-known", True, f"qid={qids[0]} wrong_index={wrong_index}")

    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        page = browser.new_page(viewport={"width": 1280, "height": 800})
        errors: list[str] = []
        page.on("pageerror", lambda exc: errors.append(str(exc)))
        page.add_init_script(seed_script(qids))

        page.route(
            "**/api/auth/session*",
            lambda route: route.fulfill(
                status=200,
                content_type="application/json",
                body=json.dumps(
                    {
                        "authenticated": True,
                        "account": {"id": ACCOUNT_ID, "name": "CardStuck"},
                        "expiresAt": "2099-01-01T00:00:00+00:00",
                    }
                ),
            ),
        )
        # Sync confirms nothing (account deck path) and /api/cards 500s
        # (local deck path): every deck save fails, honestly.
        page.route(
            "**/api/sync/**",
            lambda route: route.fulfill(
                status=200,
                content_type="application/json",
                body=json.dumps(
                    {
                        "collection": "deck_entries",
                        "serverNow": "2026-12-10T00:00:00+00:00",
                        "records": [],
                        "accepted": [],
                    }
                ),
            ),
        )
        page.route(
            "**/api/cards",
            lambda route: route.fulfill(status=500, content_type="application/json",
                                        body=json.dumps({"error": "boom"})),
        )

        page.goto(BASE + "/", wait_until="networkidle", timeout=60000)
        page.get_by_role("button", name="PYQ Practice").first.click(timeout=15000)
        page.get_by_role("button", name="Chapter mastery").click(timeout=10000)
        tab = page.get_by_role("tab", name=chapter["subject"], exact=False)
        if tab.count() and tab.first.get_attribute("aria-selected") != "true":
            tab.first.click()
        tile = page.locator(f'button[aria-label^="{chapter["name"]},"]')
        tile.wait_for(timeout=15000)
        tile.click()
        screen = page.locator("[data-pyq-drill-screen]")
        screen.wait_for(timeout=15000)
        check("drill-opens", True, chapter["name"])

        opts = page.locator("[data-pyq-drill-screen] div.mt-4.grid.gap-3 > button")
        opts.nth(wrong_index).wait_for(timeout=15000)
        opts.nth(wrong_index).click()
        # Image options open the Lightbox viewer on tap (the tap also
        # selects the option — the selection survives closing the
        # viewer). Dismiss it so the drill underneath is usable again;
        # text-only options open nothing and this is a no-op for them.
        # (Scoped to the Lightbox itself: the drill lives inside the
        # PYQ Practice dialog, which is a dialog too and must stay.)
        page.wait_for_timeout(500)
        lightbox = page.locator('[aria-label="Lightbox"]')
        if lightbox.count() > 0:
            page.keyboard.press("Escape")
            lightbox.wait_for(state="detached", timeout=10000)
        page.get_by_role("button", name="Check answer").click()
        page.locator('[aria-label="Solution review"]').wait_for(timeout=10000)
        check("wrong-answer-checked", True)

        block = page.locator("[data-missed-concept-block]")
        block.wait_for(timeout=10000)
        check("missed-concept-block-shows", True)
        page.locator("[data-open-concept-card]").click(timeout=10000)
        page.locator("[data-concept-card-modal]").wait_for(timeout=10000)
        check("card-modal-opens", True)

        need = page.locator("[data-need-revision]")
        need.wait_for(timeout=10000)
        need.click()
        page.wait_for_timeout(1500)
        toast = page.locator("text=Could not add this card to your Doubt Deck")
        check("save-failure-surfaces", toast.count() >= 1,
              "no error toast after the failed save")
        label = (need.inner_text() or "").strip()
        disabled = need.is_disabled()
        check(
            "need-revision-retryable-after-failed-save",
            (not disabled) and "Need revision" in label,
            f"button disabled={disabled} label={label!r} (want enabled 'Need revision')",
        )
        badge = page.locator("text=In your Doubt Deck for revision")
        check(
            "no-false-in-deck-badge",
            badge.count() == 0,
            "block claims the card is in the Doubt Deck although the save failed",
        )

        if errors:
            print(f"      page errors: {errors[:3]}", flush=True)
        browser.close()

    failed = [r for r in RESULTS if not r[1]]
    print(f"\n{len(RESULTS) - len(failed)}/{len(RESULTS)} checks passed", flush=True)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
