'''Addenda gate part 2: Past Chats (Addendum 3A one active row, 3B menu,
confirmed single delete, PDF download of the full conversation).'''
from __future__ import annotations

import json
import time

from uif_common import open_study_action, SHOTS, TOUCH_JS, check, seed_chat, shot
from addenda_viewer import ANSWER, Q1, seeded_exchange

Q2 = 'Second stored chat about electric fields'
DOT = chr(183)


def open_sheet(page):
    open_study_action(page, 'Past chats')
    page.get_by_test_id('chat-options').first.wait_for(timeout=15000)
    page.wait_for_timeout(300)


def active_titles(page):
    rows = page.locator('li').filter(has_text='open now')
    return [t.split(chr(10))[0] for t in rows.all_inner_texts()]


def check_past_chats(page, vp):
    p = '[' + vp + '] '
    seed_chat(page, [seeded_exchange(1, Q1, ANSWER)])
    now = int(time.time() * 1000)
    s1 = {'id': 'uif-seeded', 'title': Q1, 'createdAt': now, 'updatedAt': now,
          'exchangeCount': 1, 'settingsLabel': 'Adaptive ' + DOT + ' Notes + PYQ'}
    s2 = {'id': 'uif-other', 'title': Q2, 'createdAt': now - 60000, 'updatedAt': now - 60000,
          'exchangeCount': 1, 'settingsLabel': 'Quick ' + DOT + ' Notes'}
    b2 = dict(s2, exchanges=[seeded_exchange(1, Q2, 'A stored answer about fields.')])
    page.evaluate('([i, b]) => { localStorage.setItem("jeerag:chats:v2", i); localStorage.setItem("jeerag:chat:v2:uif-other", b); }',
                  [json.dumps([s1, s2]), json.dumps(b2)])
    page.reload(wait_until='networkidle')
    page.wait_for_selector('main h2', timeout=15000)

    # 3A: exactly one active row, and it follows the chat actually opened.
    open_sheet(page)
    a = active_titles(page)
    check(p + 'Addendum 3A chat A open: only A is marked active', len(a) == 1 and Q1[:30] in a[0], str(a))
    page.locator('li', has_text=Q2).locator('button').first.click()
    page.wait_for_timeout(500)
    heading = page.locator('main h2').first.inner_text()
    open_sheet(page)
    b = active_titles(page)
    check(p + 'Addendum 3A open chat B: highlight moves to B, A clears',
          len(b) == 1 and Q2[:30] in b[0] and Q2[:20] in heading, str(b) + ' h2=' + heading[:30])

    # 3B: per-chat menu, 44px trigger.
    opts = page.get_by_test_id('chat-options').first
    tz = opts.evaluate(TOUCH_JS)
    check(p + 'Addendum 3B row options control is a 44px target', not tz['misses'], str(tz['w']) + 'x' + str(tz['h']))
    row_a = page.locator('li', has_text=Q1)
    row_a.get_by_test_id('chat-options').click()
    page.get_by_role('menuitem', name='Download as PDF').wait_for(timeout=10000)
    items = page.locator('[role=menuitem]').all_inner_texts()
    check(p + 'Addendum 3B row menu offers Open, Download as PDF, Delete this chat',
          any('Download as PDF' in i for i in items) and any('Delete this chat' in i for i in items)
          and any('Open' in i for i in items), str(items))
    shot(page, vp + '-past-chats-menu')

    with page.expect_download(timeout=20000) as got:
        page.get_by_role('menuitem', name='Download as PDF').click()
    dl = got.value
    SHOTS.mkdir(parents=True, exist_ok=True)
    path = SHOTS / (vp + '-chat.pdf')
    dl.save_as(str(path))
    raw = path.read_bytes()
    text = raw.decode('latin-1', 'replace')
    check(p + 'Addendum 3B Download as PDF writes a real PDF file',
          raw.startswith(b'%PDF-') and raw.rstrip().endswith(b'%%EOF') and '/Type /Catalog' in text
          and dl.suggested_filename.endswith('.pdf'), dl.suggested_filename + ' bytes=' + str(len(raw)))
    check(p + 'Addendum 3B the PDF holds that chat question, answer and sources',
          'Q1. ' + Q1[:25] in text and 'kinetic' in text and 'Sources' in text and Q2[:20] not in text,
          'bytes=' + str(len(raw)))

    # Delete chat A (not open): confirm first, then only A goes.
    row_a.get_by_test_id('chat-options').click()
    page.get_by_role('menuitem', name='Delete this chat').click()
    page.wait_for_timeout(300)
    confirm = page.get_by_role('group', name='Confirm delete chat')
    check(p + 'Addendum 3B single delete asks for a confirm first',
          confirm.count() == 1 and page.get_by_test_id('chat-options').count() == 2, 'confirms=' + str(confirm.count()))
    shot(page, vp + '-past-chats-confirm')
    confirm.get_by_role('button', name='Delete this chat').click()
    page.wait_for_timeout(600)
    left = page.locator('li').filter(has=page.get_by_test_id('chat-options')).all_inner_texts()
    check(p + 'Addendum 3B confirming deletes only that chat; open chat untouched',
          len(left) == 1 and Q2[:20] in left[0] and page.locator('main h2').count() == 1, str([l[:25] for l in left]))

    # Delete the open chat B: the thread clears and it stays gone on reload.
    page.get_by_test_id('chat-options').first.click()
    page.get_by_role('menuitem', name='Delete this chat').click()
    page.get_by_role('group', name='Confirm delete chat').get_by_role('button', name='Delete this chat').click()
    page.wait_for_timeout(600)
    page.keyboard.press('Escape')
    page.wait_for_timeout(300)
    h2 = page.locator('main h2').count()
    page.reload(wait_until='networkidle')
    page.wait_for_timeout(600)
    back = page.locator('main h2').count()
    stored = page.evaluate('() => localStorage.getItem("jeerag:chats:v2") || "[]"')
    check(p + 'Addendum 3B deleting the open chat clears the thread and it stays gone',
          h2 == 0 and back == 0 and 'uif-other' not in stored, 'h2=' + str(h2) + ' after_reload=' + str(back))
    page.evaluate('() => localStorage.clear()')
