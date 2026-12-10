#!/usr/bin/env python3
# render_audit.py -- bank-wide audit through the real React QuestionText pipeline.
# Usage: python web/tests/render_audit.py --bank data/index.db --out render-audit-before.json
# Never modifies the bank. Bank path is a required parameter (SpidR swap gate).
from __future__ import annotations
import argparse, json, os, re, sqlite3, subprocess, sys, time, urllib.request, zlib
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
WEB = ROOT / 'web'
PORT = int(os.environ.get('RENDER_AUDIT_PORT', '24173'))
BASE = f'http://127.0.0.1:{PORT}/tests/render_audit_gate.html'

PW_CANDIDATES = [
    Path('/home/hatch/workspace/tools/pw-venv/bin/python'),
    Path('/tmp/pw-venv/bin/python'),
]
if os.environ.get('RENDER_AUDIT_PY') != '1':
    for _cand in PW_CANDIDATES:
        if _cand.exists():
            _env = dict(os.environ)
            _env['RENDER_AUDIT_PY'] = '1'
            _env.setdefault('PLAYWRIGHT_BROWSERS_PATH', '/home/hatch/.cache/ms-playwright')
            os.execvpe(str(_cand), [str(_cand), __file__, *sys.argv[1:]], _env)

from playwright.sync_api import sync_playwright

# After KaTeX MathML annotation nodes are removed, any remaining backslash command,
# dollar sign, or pipeline placeholder means raw code is visible to the student.
RAW_RE = re.compile(r'(?:\\[A-Za-z]{2,}|\$|JEEMATH|jeemath\.invalid|cite\.invalid)')
ENTITY_RE = re.compile(r'&(?:lt|gt|amp|quot|apos|nbsp|#\d+|#x[0-9a-f]+);', re.I)
# A maths span that closes immediately after '=' means the definition was missing.
MISSING_DEF_RE = re.compile(r'\$[^$]*=\s*\$')

AUDIT_JS = '''() => Array.from(document.querySelectorAll('[data-audit-segment]')).map((el) => {
  const clone = el.cloneNode(true);
  clone.querySelectorAll('.katex-mathml, annotation').forEach((n) => n.remove());
  const text = (clone.textContent || '').replace(/\\s+/g, ' ').trim();
  const spill = [];
  const box = el.getBoundingClientRect();
  // A node wider than the segment is CUT OFF only when nothing between it
  // and the segment can scroll horizontally. Content inside a scroller
  // whose own box fits (display-maths block, .tex-inline) is fully
  // reachable by the student, so it is not a spill; content clipped by a
  // non-scrolling ancestor still is.
  const containedByScroller = (node) => {
    let p = node.parentElement;
    while (p) {
      const ox = getComputedStyle(p).overflowX;
      if (ox === 'auto' || ox === 'scroll') return true;
      if (p === el) break;
      p = p.parentElement;
    }
    return false;
  };
  for (const node of el.querySelectorAll('*')) {
    if (node.closest('.katex-mathml')) continue;
    // An SVG's internal geometry (a KaTeX glyph <path> in its own
    // coordinate space, clipped by the <svg> viewport) is not layout:
    // the <svg> element's own box — still checked — is what the student
    // sees. Counting path extents flagged every \\oint / \\sqrt glyph
    // once fitting formulas stopped sitting inside a scroll box.
    if (node instanceof SVGElement && node.tagName !== 'svg') continue;
    const r = node.getBoundingClientRect();
    if (r.width > 0 && (r.right > box.right + 2 || r.left < box.left - 2) && !containedByScroller(node)) {
      spill.push(String(node.className || node.tagName).slice(0, 60));
      if (spill.length >= 3) break;
    }
  }
  return {
    qid: el.dataset.qid, kind: el.dataset.kind, text,
    empty: text.length === 0,
    overflow: (el.scrollWidth > el.clientWidth + 2) || spill.length > 0,
    spill
  };
})'''


def unpack(value: Any) -> str:
    if value is None:
        return ''
    if isinstance(value, bytes):
        try:
            return zlib.decompress(value).decode('utf-8')
        except Exception:
            return value.decode('utf-8', 'replace')
    return str(value)


def collect_segments(bank: Path) -> tuple[list[dict], dict]:
    uri = f'file:{bank.resolve()}?mode=ro'
    con = sqlite3.connect(uri, uri=True)
    con.row_factory = sqlite3.Row
    cols = {r[1] for r in con.execute('pragma table_info(questions)')}
    need = {'qid', 'stem_html', 'stem_text', 'options_json'}
    if not need <= cols:
        raise SystemExit(f'questions table missing columns: {sorted(need - cols)}')
    segments: list[dict] = []
    source_flags: dict = defaultdict(list)
    for row in con.execute('select qid,stem_html,stem_text,options_json from questions order by qid'):
        qid = str(row['qid'])
        stem = unpack(row['stem_html']) or unpack(row['stem_text'])
        segments.append({'qid': qid, 'kind': 'stem', 'text': stem})
        if not stem.strip():
            source_flags[qid].append('empty_stem_source')
        elif MISSING_DEF_RE.search(stem):
            source_flags[qid].append('content_missing_source')
        try:
            options = json.loads(row['options_json'] or '[]')
        except json.JSONDecodeError:
            options = []
            source_flags[qid].append('options_json_invalid')
        for idx, opt in enumerate(options):
            text = str(opt.get('html') or opt.get('text') or '')
            kind = f"option:{opt.get('id', idx)}"
            segments.append({'qid': qid, 'kind': kind, 'text': text})
            if not text.strip():
                source_flags[qid].append(f'empty_option_source:{kind}')
    con.close()
    return segments, dict(source_flags)


def wait_for_server() -> None:
    for _ in range(300):
        try:
            urllib.request.urlopen(BASE, timeout=1).close()
            return
        except Exception:
            time.sleep(0.1)
    raise RuntimeError(f'Vite dev server never started at {BASE}')


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument('--bank', type=Path, required=True)
    parser.add_argument('--out', type=Path, required=True)
    parser.add_argument('--batch', type=int, default=120)
    parser.add_argument('--limit', type=int, default=0, help='dev-only segment cap')
    args = parser.parse_args()

    print(f'collecting segments from {args.bank} ...')
    segments, source_flags = collect_segments(args.bank)
    if args.limit:
        segments = segments[:args.limit]
    print(f'{len(segments)} segments for {len({s["qid"] for s in segments})} questions')

    failures: dict = defaultdict(set)
    failure_details: list[dict] = []
    for qid, flags in source_flags.items():
        failures[qid].update(flags)

    server = subprocess.Popen(
        [str(WEB / 'node_modules/.bin/vite'), '--host', '127.0.0.1', '--port', str(PORT), '--strictPort', '--bypass-lock'],
        cwd=WEB, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    try:
        wait_for_server()
        with sync_playwright() as pw:
            chrome = Path('/home/hatch/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome')
            browser = pw.chromium.launch(executable_path=str(chrome) if chrome.exists() else None)
            page = browser.new_page(viewport={'width': 390, 'height': 844})
            page.goto(BASE, wait_until='networkidle')
            total = len(segments)
            done = 0
            for start in range(0, total, args.batch):
                batch = segments[start:start + args.batch]
                page.evaluate('batch => window.renderAuditBatch(batch)', batch)
                results = page.evaluate(AUDIT_JS)
                for src, res in zip(batch, results):
                    classes: list[str] = []
                    if RAW_RE.search(res['text']):
                        classes.append('raw_latex_visible')
                    if ENTITY_RE.search(res['text']):
                        classes.append('html_entity_visible')
                    if res['empty'] and src['text'].strip():
                        classes.append('rendered_empty')
                    if res['overflow']:
                        classes.append('horizontal_overflow_390px')
                    if classes:
                        failures[src['qid']].update(classes)
                        failure_details.append({
                            'qid': src['qid'], 'kind': src['kind'],
                            'classes': sorted(classes),
                            'visibleText': res['text'][:200],
                        })
                done += len(batch)
                if done % (args.batch * 20) == 0 or done == total:
                    print(f'  {done}/{total}', flush=True)
            browser.close()
    finally:
        server.terminate()
        try:
            server.wait(timeout=5)
        except subprocess.TimeoutExpired:
            server.kill()

    class_counts = Counter(c for vals in failures.values() for c in vals)
    records = [
        {
            'qid': qid,
            'classes': sorted(classes),
            'recoverable': not any(c in ('content_missing_source', 'empty_stem_source') for c in classes),
        }
        for qid, classes in sorted(failures.items())
    ]
    report = {
        'schemaVersion': 1,
        'bank': str(args.bank.resolve()),
        'questionCount': len({s['qid'] for s in segments}),
        'segmentCount': len(segments),
        'viewportWidth': 390,
        'renderer': 'web/src/components/question/QuestionText.tsx',
        'counts': {'recordsWithAnyFailure': len(records), **dict(sorted(class_counts.items()))},
        'records': records,
        'segmentFailures': failure_details,
    }
    args.out.write_text(json.dumps(report, indent=2, ensure_ascii=False) + '\n')
    print('\nFinal counts:')
    print(json.dumps(report['counts'], indent=2))
    print(f'Report written to {args.out}')
    n_named = sum(1 for r in records if r['qid'] in {'oiMupxTEt91HOLCK', 'm6w9o8s1'})
    named = {r['qid']: r for r in records if r['qid'] in {'oiMupxTEt91HOLCK', 'm6w9o8s1'}}
    for qid in ['oiMupxTEt91HOLCK', 'm6w9o8s1']:
        if qid in named:
            print(f'  {qid}: {named[qid]["classes"]}')
        else:
            print(f'  {qid}: PASS (no failures)')
    return 1 if class_counts.get('raw_latex_visible', 0) else 0


if __name__ == '__main__':
    raise SystemExit(main())
