#!/usr/bin/env python3
'''STRIP-HEADER gate - the Ambarish Sir / YouTube boilerplate must never
reach a student's screen.

Two parts, both driven by REAL data from data/index.db:

  (a) corpus probe - runs the REAL TypeScript strip (web/src/lib/sourceText.ts,
      imported by node, never re-implemented in Python) over every chunk text
      in the index. Asserts zero stripped texts contain AMBARISH or
      youtube.com/@ambarishphysics, and that the 4 genuine prose mentions of
      youtube keep their sentences.

  (b) rendered-DOM check - web/tests/strip_header_dom.mjs serves the BUILT
      app (web/dist) with stub /api routes carrying real index passages,
      drives it through the Obscura headless browser (Playwright is not
      installed on this VM), and asserts the Sources panel (Cited + Also
      retrieved), the fallback passage cards and a citation excerpt render
      with zero boilerplate, each starting at the stripped first words.
'''
from __future__ import annotations

import json
import os
import re
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

WEB = Path(__file__).resolve().parent.parent
REPO = WEB.parent
INDEX_DB = REPO / 'data' / 'index.db'
SOURCE_TEXT_TS = WEB / 'src' / 'lib' / 'sourceText.ts'
DOM_DRIVER = WEB / 'tests' / 'strip_header_dom.mjs'
SHOTS = REPO / 'shots'
WORKSPACE = Path(os.environ.get('JEEGURU_WORKSPACE', '/home/hatch/workspace'))
OBSCURA = Path(os.environ.get('OBSCURA_BIN', str(WORKSPACE / 'tools/obscura/release/obscura')))
PUPPETEER = Path(os.environ.get(
    'PUPPETEER_CORE', str(WORKSPACE / 'obscura-proof/node_modules/puppeteer-core')))
RESULTS = []

AMB = re.compile(r'AMBARISH', re.I)
CHAN = re.compile(r'youtube\.com/@ambarishphysics', re.I)

# The 4 texts where youtube is the teacher's own prose, not boilerplate.
# The strip must NOT remove these sentences.
PROSE = {
    ('9 LAWS OF MOTION T25J1-min.pdf', 32): 'www.youtube.com',
    ('24 MECHANICAL PROPERTIES OF SOLIDS T25J1-min.pdf', 38): 'youtube',
    ('59 ELECTROMAGNETIC WAVES T24J1-min.pdf', 11): 'youtube channel',
    ('72 COMMUNICATION SYSTEMS T24J1-min.pdf', 3): 'such as on youtube',
}


def check(name, ok, detail=''):
    RESULTS.append((name, bool(ok), detail))
    print(('PASS' if ok else 'FAIL') + '  ' + name + '  ' + detail)


def free_port(start, end):
    for p in range(start, end):
        with socket.socket() as s:
            if s.connect_ex(('127.0.0.1', p)) != 0:
                return p
    raise RuntimeError('no free port in range')


def load_chunks():
    con = sqlite3.connect('file:' + str(INDEX_DB) + '?mode=ro', uri=True)
    try:
        rows = con.execute('select file, page, text from chunks').fetchall()
    finally:
        con.close()
    return [{'file': f, 'page': p, 'text': t} for f, p, t in rows]


def run_real_strip(texts):
    '''Apply the REAL sourceText.ts strip via node; one output per input.'''
    with tempfile.TemporaryDirectory() as tmp:
        inp = Path(tmp) / 'in.json'
        out = Path(tmp) / 'out.json'
        script = Path(tmp) / 'probe.mjs'
        inp.write_text(json.dumps(texts))
        lines = [
            'import { readFileSync, writeFileSync } from ' + json.dumps('node:fs'),
            'import { stripExtractionDebris } from ' + json.dumps(str(SOURCE_TEXT_TS)),
            'const texts = JSON.parse(readFileSync(' + json.dumps(str(inp)) + ', ' + json.dumps('utf8') + '))',
            'writeFileSync(' + json.dumps(str(out)) + ', JSON.stringify(texts.map(stripExtractionDebris)))',
        ]
        script.write_text('\n'.join(lines))
        proc = subprocess.run(['node', str(script)], capture_output=True,
                              text=True, timeout=600)
        if proc.returncode != 0:
            raise RuntimeError('node strip failed: ' + proc.stderr[:2000])
        return json.loads(out.read_text())


def corpus_probe(chunks):
    stripped = run_real_strip([c['text'] for c in chunks])
    check('CORPUS-SIZE', len(stripped) == len(chunks) and len(chunks) > 2000,
          str(len(chunks)) + ' chunk texts stripped by the real TS function')

    bad_amb = [c['file'] + ' p.' + str(c['page'])
               for c, s in zip(chunks, stripped) if AMB.search(s)]
    check('CORPUS-NO-AMBARISH', not bad_amb,
          '0/' + str(len(chunks)) + ' stripped texts contain AMBARISH'
          if not bad_amb else str(len(bad_amb)) + ' leak, e.g. ' + str(bad_amb[:3]))

    bad_chan = [c['file'] + ' p.' + str(c['page'])
                for c, s in zip(chunks, stripped) if CHAN.search(s)]
    check('CORPUS-NO-CHANNEL-URL', not bad_chan,
          '0/' + str(len(chunks)) + ' contain youtube.com/@ambarishphysics'
          if not bad_chan else str(len(bad_chan)) + ' leak, e.g. ' + str(bad_chan[:3]))

    raw_header = sum(1 for c in chunks if AMB.search(c['text']))
    check('CORPUS-RAW-HEADER-PRESENT', raw_header > 2000,
          str(raw_header) + ' raw texts carry the header (stored text untouched)')

    kept, missing = [], []
    for c, s in zip(chunks, stripped):
        key = (c['file'], c['page'])
        if key in PROSE:
            where = kept if PROSE[key].lower() in s.lower() else missing
            where.append(c['file'] + ' p.' + str(c['page']))
    check('PROSE-MENTIONS-KEPT', len(kept) == len(PROSE) and not missing,
          str(len(kept)) + '/' + str(len(PROSE)) + ' prose texts keep their sentence'
          + ('; lost ' + str(missing) if missing else ''))

    survivors = sorted({c['file'] + ' p.' + str(c['page'])
                        for c, s in zip(chunks, stripped) if 'youtube' in s.lower()})
    expected = sorted(f + ' p.' + str(p) for f, p in PROSE)
    check('ONLY-PROSE-YOUTUBE-SURVIVES', survivors == expected,
          'surviving youtube mentions = ' + str(len(survivors)) + ' (the prose ones)'
          if survivors == expected
          else 'unexpected: ' + str(set(survivors) ^ set(expected)))


def pick_passages(chunks):
    '''Real passages: conical-pendulum Circular Motion pp.6-7 plus the
    Gauss Law page carrying the OCR watermark line.'''
    picked = [c for c in chunks
              if 'CIRCULAR MOTION' in c['file'].upper() and c['page'] in (6, 7)]
    for c in chunks:
        if 'GAUSS' in c['file'].upper() and 'AMBARISHORIGINAL' in c['text'].upper():
            picked.append(c)
            break
    if len(picked) < 3:
        picked += [c for c in chunks if AMB.search(c['text'])][:3]
    return picked[:4]


def wait_cdp(port, timeout=30):
    started = time.time()
    while time.time() - started < timeout:
        try:
            with urllib.request.urlopen('http://127.0.0.1:' + str(port) + '/json/version',
                                        timeout=2) as r:
                return json.loads(r.read().decode()).get('webSocketDebuggerUrl')
        except Exception:
            time.sleep(0.3)
    return None


def dom_check(chunks):
    passages = pick_passages(chunks)
    if not passages:
        check('DOM-FIXTURE-IS-REAL', False, 'no real passages selected')
        return
    stripped = run_real_strip([p['text'] for p in passages])
    check('DOM-FIXTURE-IS-REAL',
          len(passages) >= 3 and all(AMB.search(p['text']) for p in passages),
          str(len(passages)) + ' real index passages, all carrying the raw header: '
          + ', '.join(p['file'] + ' p.' + str(p['page']) for p in passages))
    for name, path in (('obscura', OBSCURA), ('puppeteer-core', PUPPETEER),
                       ('web/dist', WEB / 'dist' / 'index.html')):
        if not path.exists():
            check('DOM-PREREQ', False, name + ' missing at ' + str(path))
            return

    cdp_port = free_port(9300, 9360)
    app_port = free_port(4240, 4290)
    SHOTS.mkdir(exist_ok=True)
    obscura = subprocess.Popen(
        [str(OBSCURA), 'serve', '--port', str(cdp_port), '--allow-private-network', '--quiet'],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        ws = wait_cdp(cdp_port)
        if not ws:
            check('DOM-BROWSER', False, 'obscura CDP endpoint did not come up')
            return
        with tempfile.TemporaryDirectory() as tmp:
            cfg = Path(tmp) / 'cfg.json'
            cfg.write_text(json.dumps({
                'dist': str(WEB / 'dist'), 'shots': str(SHOTS), 'cdp': ws,
                'port': app_port, 'passages': passages, 'stripped': stripped,
                'puppeteer': str(PUPPETEER / 'lib/puppeteer/puppeteer-core.js'),
            }))
            proc = subprocess.run(['node', str(DOM_DRIVER), str(cfg)],
                                  capture_output=True, text=True, timeout=600)
        line = next((l for l in proc.stdout.splitlines() if l.startswith('__RESULTS__')), None)
        if line is None:
            check('DOM-DRIVER', False, 'no results; rc=' + str(proc.returncode)
                  + ' stderr=' + proc.stderr[-1500:])
            return
        for r in json.loads(line[len('__RESULTS__'):]):
            check(r['name'], r['ok'], r['detail'])
    finally:
        obscura.terminate()
        try:
            obscura.wait(timeout=5)
        except subprocess.TimeoutExpired:
            obscura.kill()


def main():
    if not INDEX_DB.exists():
        print('missing ' + str(INDEX_DB), file=sys.stderr)
        return 2
    chunks = load_chunks()
    corpus_probe(chunks)
    dom_check(chunks)

    print('\nFINAL RESULTS')
    for name, ok, detail in RESULTS:
        print(('PASS' if ok else 'FAIL') + '  ' + name + '  ' + detail)
    passed = sum(1 for _, ok, _ in RESULTS if ok)
    print('\n' + str(passed) + '/' + str(len(RESULTS)) + ' checks passed')
    return 0 if passed == len(RESULTS) and RESULTS else 1


if __name__ == '__main__':
    raise SystemExit(main())
