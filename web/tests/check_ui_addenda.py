#!/usr/bin/env python3
'''TRACK-1 addenda gate, desktop 1280x900 and phone 390x844.

Adds live checks for #12/#27/#28/#38/#40/#20 and Addenda 2/3. It is
separate from check_ui_finish.py to keep the established 67-check gate fast
and stable; run_checks.py invokes both.
'''
from __future__ import annotations

import os
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))
from addenda_chats import check_past_chats  # noqa: E402
from addenda_misc import check_misc  # noqa: E402
from addenda_viewer import check_viewer  # noqa: E402
from uif_common import (  # noqa: E402
    RESULTS, check, install_shell_routes, start_servers, stop_servers,
)

VIEWPORTS = {'desktop': (1280, 900), 'phone': (390, 844)}


def step(label, fn, *args):
    try:
        fn(*args)
    except Exception as e:
        check(label + ' completed', False, type(e).__name__ + ': ' + str(e)[:240])


def main():
    backend, preview = start_servers()
    try:
        if preview is None or any(not r[1] for r in RESULTS):
            return 1
        only = os.environ.get('UIF_ONLY')
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            for vp, size in VIEWPORTS.items():
                if only and only != vp:
                    continue
                ctx = browser.new_context(viewport={'width': size[0], 'height': size[1]},
                                          has_touch=(vp == 'phone'), accept_downloads=True)
                page = ctx.new_page()
                install_shell_routes(page)
                page.goto(os.environ.get('UIF_BASE', 'http://127.0.0.1:4179') + '/',
                          wait_until='networkidle', timeout=60000)
                step('[' + vp + '] viewer', check_viewer, page, vp)
                step('[' + vp + '] chats', check_past_chats, page, vp)
                step('[' + vp + '] misc', check_misc, page, vp)
                ctx.close()
            browser.close()
    finally:
        stop_servers(preview, backend)
    failed = [r for r in RESULTS if not r[1]]
    print('\n' + str(len(RESULTS) - len(failed)) + '/' + str(len(RESULTS)) + ' addenda checks passed')
    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main())
