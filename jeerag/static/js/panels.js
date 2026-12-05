/* ==========================================================================
   panels.js — sources drawer, page viewer, Doubt Deck, settings, study
   stats, PYQ exam cards and the solution sidebar. Each overlay
   self-registers with the global Esc stack.
   ========================================================================== */

import { api } from './api.js';
import { loadChats, removeChat } from './history.js';
import { el, esc, iconEl, overlayStack } from './ui.js';
import { renderRich, renderMath } from './markdown.js';
import { toast } from './toasts.js';
import { store } from './store.js';
import { currentTheme, setTheme } from './theme.js';
import { gradeInfo, EVIDENCE } from './research.js';

const $ = (id) => document.getElementById(id);
const shortFile = (f) => String(f || '').replace(/\.pdf$/i, '');

/* ==========================================================================
   Drawer (sources / notes search / figures) — the single audit home
   ========================================================================== */

let drawerMode = null; // 'citations' | 'search' | 'history'
let drawerOpen = false;

function closeDrawer() {
  if (!drawerOpen) return;
  drawerOpen = false;
  drawerMode = null;
  $('drawer').classList.remove('open');
  $('drawer').setAttribute('aria-hidden', 'true');
  $('scrim').hidden = true;
  overlayStack.remove(closeDrawer);
}

export function drawerIsOpen() { return drawerOpen; }

function openDrawer(mode, title) {
  if (drawerOpen && drawerMode === mode) {
    $('drawerTitle').textContent = title;
    return;
  }
  if (!drawerOpen) {
    drawerOpen = true;
    $('drawer').classList.add('open');
    $('drawer').setAttribute('aria-hidden', 'false');
    $('scrim').hidden = false;
    overlayStack.push(closeDrawer);
  }
  drawerMode = mode;
  $('drawerTitle').textContent = title;
}

function passageGrade(ctx, p) {
  const g = (ctx.evidence?.grades || []).find((x) => x.file === p.file && x.page === p.page);
  return g?.label || null;
}

function srcRow(ctx, entry, { cited }) {
  const gradeLabel = passageGrade(ctx, entry);
  const row = el('div', { class: 'src-row', 'data-key': `${entry.file}|${entry.page}` });
  const head = el('div', { class: 'src-head' });
  if (cited && entry.n) head.append(el('span', { class: 'src-n', text: `[${entry.n}]` }));
  head.append(el('span', { class: 'pl', text: `${entry.file} · p.${entry.page}` }));
  if (gradeLabel) {
    head.append(el('span', { class: `src-grade g-${gradeLabel.toLowerCase()}` },
      el('i', { class: 'dot', 'aria-hidden': 'true' }),
      document.createTextNode((EVIDENCE[gradeLabel]?.[0] || '').replace('Match: ', ''))));
  }
  const wrong = el('button', { class: 'wrong-page', type: 'button', text: 'Wrong page',
    title: 'Mark this page as a wrong match' });
  wrong.addEventListener('click', () => {
    const key = `${entry.file}|${entry.page}`;
    const list = store.get('wrongPages', []);
    if (!list.includes(key)) { list.push(key); store.set('wrongPages', list.slice(-200)); }
    wrong.textContent = 'Marked';
    wrong.disabled = true;
    toast('Noted — that page is marked as a wrong match on this device.', { type: 'ok' });
  });
  head.append(wrong);
  row.append(head);
  const full = entry.excerpt || '';
  const teaser = el('p', { class: 'src-teaser', text: full.slice(0, 180) + (full.length > 180 ? '…' : '') });
  const fullEl = el('p', { class: 'src-full', text: full.slice(0, 600) + (full.length > 600 ? '…' : ''), hidden: true });
  teaser.addEventListener('click', () => {
    const open = fullEl.hidden;
    fullEl.hidden = !open;
    teaser.classList.toggle('open', open);
  });
  row.append(teaser, fullEl);
  row.append(el('button', { class: 'btn ghost small-p', type: 'button',
    'data-file': entry.file, 'data-page': String(entry.page),
    onclick: () => showPage(entry.file, entry.page,
      { excerpt: full, topic: entry.topic || '', citedPages: citedPagesFor(ctx, entry.file) }) },
    iconEl('doc'), `Open p.${entry.page}`));
  return row;
}

function citedPagesFor(ctx, file) {
  return [...new Set([...(ctx.passages || []), ...(ctx.pyq || [])]
    .filter((p) => p.file === file).map((p) => p.page))];
}

export function showCitations(ctx, { bringToFront = false, citeCtx = null, focusKey = null } = {}) {
  const body = $('drawerBody');
  body.replaceChildren();
  openDrawer('citations', 'Sources for this answer');

  const cited = citeCtx
    ? citeCtx.list.filter((e) => e.used).sort((a, b) => a.n - b.n)
    : [...(ctx.passages || []), ...(ctx.pyq || [])].map((p, i) => ({
      n: i + 1, file: p.file, page: p.page, topic: p.topic || '',
      excerpt: (p.text || '').slice(0, 600), isPyq: (ctx.pyq || []).includes(p),
    }));
  const rest = citeCtx ? citeCtx.list.filter((e) => !e.used) : [];

  const cSec = el('div', { class: 'drawer-sec' },
    el('h3', {}, el('span', { text: 'Cited in this answer' }), el('span', { class: 'count', text: String(cited.length) })));
  if (!cited.length) {
    cSec.append(el('p', { class: 'small',
      text: 'The answer did not cite any page directly. Everything retrieved is listed below.' }));
  }
  for (const e of cited) cSec.append(srcRow(ctx, e, { cited: true }));
  body.append(cSec);

  if (rest.length) {
    const rSec = el('div', { class: 'drawer-sec' },
      el('h3', {}, el('span', { text: 'Also retrieved' }), el('span', { class: 'count', text: String(rest.length) })));
    for (const e of rest) {
      rSec.append(el('button', { class: 'also-row', type: 'button',
        'data-file': e.file, 'data-page': String(e.page),
        onclick: () => showPage(e.file, e.page, { excerpt: e.excerpt, topic: e.topic || '' }) },
        el('span', { class: 'pl', text: `${e.file} · p.${e.page}` }),
        el('span', { class: 'pt', text: e.topic || '' })));
    }
    body.append(rSec);
  }

  const diags = ctx.diagrams || [];
  const dSec = el('div', { class: 'drawer-sec' },
    el('h3', {}, el('span', { text: 'Diagrams' }), el('span', { class: 'count', text: String(diags.length) })));
  if (diags.length) {
    const gal = el('div', { class: 'gal' });
    for (const g of diags) gal.append(figureCard(g));
    dSec.append(gal);
  } else {
    dSec.append(el('p', { class: 'small', text: 'No diagrams on these pages.' }));
  }
  body.append(dSec);

  // retrieval details — the audit trail, collapsed by default
  const grade = gradeInfo(ctx);
  const det = el('details', { class: 'drawer-details' },
    el('summary', { text: 'Retrieval details' }));
  const db = el('div', { class: 'dd-body' });
  db.append(el('p', { class: 'small', text: ctx.warning || grade.caveat }));
  const facts = [`Method: ${ctx.method || 'bm25'}`];
  if (ctx.mode) facts.push(`Mode: ${ctx.mode}`);
  if (Number.isFinite(ctx.elapsed_ms)) facts.push(`Took ${(ctx.elapsed_ms / 1000).toFixed(1)}s`);
  if ((ctx.loops || 1) > 1) facts.push(`${ctx.loops} rounds`);
  db.append(el('p', { class: 'small', text: facts.join(' · ') }));
  if ((ctx.query_variants || []).length) {
    db.append(el('h4', { text: 'Queries explored' }),
      el('div', { class: 'query-list' },
        ctx.query_variants.slice(0, 24).map((q) => el('span', { class: 'query-token', text: q }))));
  }
  if ((ctx.trace || []).length) {
    db.append(el('h4', { text: 'Evidence checks' }),
      el('ol', { class: 'research-rounds' }, ctx.trace.map((t) => el('li', {
        text: `Round ${t.loop} · ${t.n_passages} passages · ${EVIDENCE[t.crag?.label]?.[0] || 'Not assessed'} · ${t.elapsed}s`,
      }))));
  }
  det.append(db);
  body.append(det);

  if (focusKey) {
    const row = body.querySelector(`[data-key="${CSS.escape(focusKey)}"]`);
    if (row) {
      row.classList.add('flash-hl');
      row.scrollIntoView({ block: 'center' });
    }
  }
  if (bringToFront) $('drawer').querySelector('.drawer-head h2')?.scrollIntoView();
}

/* ---------- notes / figures search ---------- */

export function figureCard(g) {
  const fig = el('figure', {},
    el('img', { src: g.url, alt: `figure · ${g.file} p.${g.page}`, loading: 'lazy',
      onclick: () => showPage(g.file, g.page) }),
    el('figcaption', {},
      el('b', { text: `${g.file} · p.${g.page}`, onclick: () => showPage(g.file, g.page) }),
      document.createTextNode((g.caption || '').slice(0, 110)),
    ),
  );
  const img = fig.querySelector('img');
  img.addEventListener('error', () => fig.classList.add('fig-broken'));
  return fig;
}

/** One harvested page: relation lines (OCR'd, folded to Unicode) + recaps. */
function formulaSection(s) {
  const body = el('div', { class: 'p-body' });
  if ((s.formulas || []).length) {
    const fx = el('div', { class: 'fx' });
    for (const f of s.formulas) fx.append(el('div', { class: 'fx-row', text: f }));
    body.append(fx);
  }
  if ((s.recaps || []).length) {
    body.append(el('ul', { class: 'recap' },
      ...s.recaps.map((r) => el('li', { text: r }))));
  }
  if ((s.images || []).length) {
    const gal = el('div', { class: 'gal' });
    for (const g of s.images) gal.append(figureCard({ url: g.url, file: s.file, page: s.page, caption: '' }));
    body.append(gal);
  }
  body.append(el('button', { class: 'btn ghost small-p', type: 'button',
    'data-file': s.file, 'data-page': String(s.page),
    onclick: () => showPage(s.file, s.page) }, iconEl('doc'), `Open p.${s.page}`));
  return el('details', { class: 'passage' },
    el('summary', {},
      iconEl('chevR'),
      el('span', { class: 'pl', text: `${s.file} · p.${s.page}` }),
      el('span', { class: 'pt', text: s.topic || '' })),
    body);
}

function passageRow(p, badge = '') {
  return el('details', { class: 'passage' },
    el('summary', {},
      iconEl('chevR'),
      el('span', { class: 'pl', text: `${p.file} · p.${p.page}` }),
      badge ? el('span', { class: 'badge-pyq', text: badge }) : null,
      el('span', { class: 'pt', text: p.topic || '' }),
    ),
    el('div', { class: 'p-body' },
      el('div', { text: (p.text || '').slice(0, 500) }),
      el('button', { class: 'btn ghost small-p', type: 'button',
        onclick: () => showPage(p.file, p.page) }, iconEl('doc'), `Open p.${p.page}`),
    ),
  );
}

/** Past chats: the on-device archive (history.js). Clicking a row
    restores the conversation through chat.js's normal render path. */
export function openPastChats() {
  const body = $('drawerBody');
  body.replaceChildren();
  openDrawer('history', 'Past chats');
  const chats = loadChats();
  const sec = el('div', { class: 'drawer-sec' },
    el('h3', {}, el('span', { text: 'Saved on this device' }),
      el('span', { class: 'count', text: String(chats.length) })));
  if (!chats.length) {
    sec.append(el('p', { class: 'small',
      text: 'No past chats yet. When you start a new chat, the conversation you leave is saved here automatically.' }));
  }
  for (const c of chats) {
    const when = new Date(c.updatedAt || c.createdAt || 0);
    const meta = `${when.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })}`
      + ` · ${when.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
      + ` · ${c.exchanges} question${c.exchanges === 1 ? '' : 's'}`;
    const del = el('button', { class: 'hist-del', type: 'button',
      'aria-label': `Delete chat: ${c.title}`, title: 'Delete this chat' }, iconEl('trash'));
    del.addEventListener('click', (e) => {
      e.stopPropagation();
      removeChat(store, c.id);
      openPastChats(); // re-render the list in place
      toast('Chat deleted', { type: 'ok' });
    });
    const open = () => {
      closeDrawer();
      window.dispatchEvent(new CustomEvent('restore-chat', { detail: c }));
    };
    const row = el('div', { class: 'hist-row', role: 'button', tabindex: '0',
      'aria-label': `Restore chat: ${c.title}`,
      onclick: open,
      onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } } },
      el('span', { class: 'hist-main' },
        el('span', { class: 'hist-title', text: c.title }),
        el('span', { class: 'hist-meta', text: meta })),
      del);
    sec.append(row);
  }
  body.append(sec);
}

export function openSearch({ tab = 'notes', initial = '' } = {}) {
  openDrawer('search', 'Search notes');
  const body = $('drawerBody');
  body.replaceChildren();

  const input = el('input', { type: 'search', placeholder: 'Search the index…', value: initial,
    'aria-label': 'Search query' });
  const go = el('button', { class: 'btn primary', type: 'button', text: 'Search' });
  const tabs = el('div', { class: 'seg', role: 'tablist' },
    el('button', { role: 'tab', 'aria-selected': String(tab === 'notes'), text: 'Notes',
      onclick: () => setTab('notes') }),
    el('button', { role: 'tab', 'aria-selected': String(tab === 'figures'), text: 'Figures',
      onclick: () => setTab('figures') }),
    el('button', { role: 'tab', 'aria-selected': String(tab === 'formulas'), text: 'Formulas',
      onclick: () => setTab('formulas') }),
    el('button', { role: 'tab', 'aria-selected': String(tab === 'pyq'), text: 'PYQ',
      onclick: () => setTab('pyq') }),
  );
  const results = el('div', {});

  let curTab = tab;
  function setTab(t) {
    curTab = t;
    for (const b of tabs.querySelectorAll('[role="tab"]')) {
      b.setAttribute('aria-selected', String(b.textContent.trim().toLowerCase() === t));
    }
    if (input.value.trim()) run();
  }

  async function run() {
    const q = input.value.trim();
    if (!q) return;
    results.replaceChildren(el('div', { class: 'retrieve-skel' },
      el('div', { class: 'skel' }), el('div', { class: 'skel' }), el('div', { class: 'skel' })));
    try {
      if (curTab === 'notes') {
        const { passages } = await api.search(q);
        results.replaceChildren();
        if (!passages.length) results.append(el('p', { class: 'small', text: 'No passages matched.' }));
        for (const p of passages.slice(0, 12)) results.append(passageRow(p));
      } else if (curTab === 'formulas') {
        const { sections = [], error } = await api.formulas(q);
        results.replaceChildren();
        if (error) {
          results.append(el('p', { class: 'small', text: `Formula harvest failed: ${error}` }));
        } else if (!sections.length) {
          results.append(el('p', { class: 'small',
            text: 'No formula-bearing pages matched this topic.' }));
        }
        for (const s of sections) results.append(formulaSection(s));
      } else if (curTab === 'pyq') {
        const { passages = [], diagrams = [], years = {}, error } = await api.pyq(q);
        results.replaceChildren();
        if (error) {
          results.append(el('p', { class: 'small', text: `PYQ search failed: ${error}` }));
        } else if (!passages.length) {
          results.append(el('p', { class: 'small',
            text: 'No past-year questions matched. Index official papers/keys first: '
              + '`python -m jeerag.pyq_sources --fetch-verified` then `--index papers/`.' }));
        }
        if (years && Object.keys(years).length) {
          const yl = Object.keys(years).sort().reverse().slice(0, 12)
            .map((y) => el('span', { class: 'year-chip', text: `${y} · ${years[y]}` }));
          results.append(el('div', { class: 'year-row' }, ...yl));
        }
        for (const p of passages.slice(0, 6)) {
          const dg = diagrams.find((d) => d.file === p.file && Number(d.page) === Number(p.page));
          results.append(buildPyqCard(p, { diagram: dg || null }));
        }
        if (diagrams.length) {
          const gal = el('div', { class: 'gal' });
          for (const g of diagrams.slice(0, 6)) gal.append(figureCard(g));
          results.append(gal);
        }
      } else {
        const { diagrams } = await api.diagrams(q);
        results.replaceChildren();
        if (!diagrams.length) {
          results.append(el('p', { class: 'small',
            text: 'No figures matched — run `python -m jeerag.caption` first.' }));
        } else {
          const gal = el('div', { class: 'gal' });
          for (const g of diagrams.slice(0, 24)) gal.append(figureCard(g));
          results.append(gal);
        }
      }
    } catch (e) {
      results.replaceChildren(el('p', { class: 'small', text: `Search failed: ${e.message}` }));
    }
  }

  go.addEventListener('click', run);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); run(); } });

  body.append(
    el('div', { class: 'search-row' }, input, go),
    el('div', { style: 'margin-bottom:12px' }, tabs),
    results,
  );
  if (initial) run();
  input.focus();
}

/** Composer 🖼 button: search figures for the drafted text, else open search. */
export function figuresFromDraft() {
  const draft = $('q').value.trim();
  openSearch({ tab: 'figures', initial: draft });
}

/* ==========================================================================
   Page viewer — the scanned page, with the cited excerpt pinned on top
   when no reliable on-page region exists (never a faked highlight).
   ========================================================================== */

let pvFile = null;
let pvPage = 1;
let pvOpen = false;
let pvCtx = { topic: '', excerpt: '', citedPages: [], origin: null };

function closePageview() {
  if (!pvOpen) return;
  pvOpen = false;
  $('pageview').hidden = true;
  overlayStack.remove(closePageview);
  const origin = pvCtx.origin;
  if (origin && document.contains(origin)) origin.focus?.();
}

function pvRenderChrome() {
  $('pvCap').textContent = `${shortFile(pvFile)} · p.${pvPage}`;
  $('pvTopic').textContent = pvCtx.topic || '';
  const ex = $('pvExcerpt');
  if (pvCtx.excerpt) {
    ex.hidden = false;
    ex.replaceChildren(
      el('b', { text: 'Look for this on the page:' }),
      document.createTextNode(' ' + pvCtx.excerpt.slice(0, 400) + (pvCtx.excerpt.length > 400 ? '…' : '')),
    );
  } else {
    ex.hidden = true;
  }
  const strip = $('pvCited');
  const pages = pvCtx.citedPages || [];
  if (pages.length > 1) {
    strip.hidden = false;
    strip.replaceChildren(
      el('span', { text: 'Cited pages:' }),
      ...pages.map((p) => el('button', { type: 'button',
        class: p === pvPage ? 'on' : '',
        onclick: () => { pvPage = p; pvLoad(); } }, document.createTextNode(String(p)))),
    );
  } else {
    strip.hidden = true;
  }
}

function pvLoad() {
  const img = $('pvImg');
  const note = $('pvNote');
  $('pvLoad').hidden = false;
  note.hidden = true;
  img.hidden = false;
  img.style.opacity = '0';
  img.onload = () => {
    $('pvLoad').hidden = true;
    img.style.opacity = '1';
  };
  img.onerror = () => {
    // No toast, no fake range error: an honest inline state. On the
    // hosted build the page images may simply not be bundled.
    $('pvLoad').hidden = true;
    img.hidden = true;
    note.hidden = false;
    note.textContent = 'This page image is not available in this build. '
      + 'The passage text is in the sources drawer.';
  };
  pvRenderChrome();
  img.src = `/pdfpage/${encodeURIComponent(pvFile)}/${pvPage}.png`;
}

export function showPage(file, page = 1, opts = {}) {
  if (!file) return;
  markOpened(file, page);
  pvFile = file;
  pvPage = page;
  pvCtx = {
    topic: opts.topic || '',
    excerpt: opts.excerpt || '',
    citedPages: opts.citedPages || [],
    origin: document.activeElement,
  };
  if (!pvOpen) {
    pvOpen = true;
    $('pageview').hidden = false;
    overlayStack.push(closePageview);
  }
  pvLoad();
  markOpenedCitations(document);
}

window.addEventListener('open-page', (e) => showPage(e.detail.file, e.detail.page, e.detail));

/* ---------- OMR bubbles: remember which citations were opened ---------- */

function openedMap() {
  const v = store.get('opened', {});
  return (v && typeof v === 'object' && !Array.isArray(v)) ? v : {};
}

function markOpened(file, page) {
  const p = Number(page);
  if (!file || !p) return;
  const m = openedMap();
  const key = `${file}#p${p}`;
  if (m[key]) return;
  m[key] = Date.now();
  const keys = Object.keys(m);
  if (keys.length > 200) {
    keys.sort((a, b) => m[a] - m[b]);
    for (const k of keys.slice(0, keys.length - 200)) delete m[k];
  }
  store.set('opened', m);
}

/** Add class `bubbled` to any [data-file][data-page] element already opened. */
export function markOpenedCitations(root = document) {
  try {
    const m = openedMap();
    for (const node of root.querySelectorAll('[data-file][data-page]')) {
      if (m[`${node.dataset.file}#p${Number(node.dataset.page)}`]) node.classList.add('bubbled');
    }
  } catch { /* cosmetic only — never break rendering */ }
}

/* ==========================================================================
   PYQ exam cards — attempt first, solution behind the ladder
   ========================================================================== */

const PUA_MAP = {
  '\uf03d': '=', '\uf077': 'ω', '\uf061': 'α', '\uf062': 'β', '\uf064': 'δ',
  '\uf071': 'θ', '\uf070': 'π', '\uf06c': 'λ', '\uf06d': 'μ', '\uf073': 'σ',
  '\uf072': 'ρ', '\uf066': 'φ', '\uf0ae': '→', '\uf0b7': '•', '\uf0d7': '×',
};

export function cleanOcr(t) {
  return String(t || '').replace(/[\uf000-\uf8ff]/g, (c) => PUA_MAP[c] || '');
}

function splitPyq(text) {
  const t = cleanOcr(text);
  const m = t.slice(60).match(/\n\s*(Official Ans\.?|Allen Ans\.?|Sol\.|Solution\b|Answer\s*[:.])/);
  if (!m) return { stem: t, solution: '' };
  const idx = 60 + m.index;
  return { stem: t.slice(0, idx).trim(), solution: t.slice(idx).trim() };
}

function pyqAnswerKey(solution) {
  if (!solution) return null;
  const m = solution.match(/(?:Official Ans\.?|Allen Ans\.?|Ans\.?|Answer)\s*(?:by NTA)?\s*[:.]?\s*\(?([1-4A-D])\)?/i);
  if (m) return m[1].toUpperCase();
  const n = solution.match(/(?:Ans\.?|Answer)\s*[:.]?\s*\(?(\d+(?:\.\d+)?)\)?/i);
  return n ? n[1] : null;
}

function parseOptions(stem) {
  const marks = [];
  const re = /(?:^|\n)\s*\(?([1-4A-D])\)?[.)]\s+/g;
  let m;
  while ((m = re.exec(stem))) marks.push({ key: m[1].toUpperCase(), at: m.index, end: re.lastIndex });
  const seq = ['1', '2', '3', '4'];
  const alt = ['A', 'B', 'C', 'D'];
  const use = marks.filter((x) => seq.includes(x.key)).length >= 4
    ? marks.filter((x) => seq.includes(x.key)).slice(0, 4)
    : marks.filter((x) => alt.includes(x.key)).slice(0, 4);
  if (use.length < 4) return null;
  return {
    cut: use[0].at, // stem display stops where the options begin
    options: use.map((x, i) => ({
      key: alt[i],
      text: stem.slice(x.end, i + 1 < use.length ? use[i + 1].at : stem.length)
        .replace(/\s+/g, ' ').trim().slice(0, 400),
    })),
  };
}

export function pyqTag(file) {
  const name = shortFile(file);
  const parts = [];
  if (/advanced/i.test(name)) parts.push('JEE ADVANCED');
  else if (/main/i.test(name)) parts.push('JEE MAIN');
  else parts.push('PYQ');
  const year = name.match(/20\d{2}/);
  if (year) parts.push(year[0]);
  const date = name.match(/(\d{1,2})(?:st|nd|rd|th)?\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)/i)
    || name.match(/(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(\d{1,2})/i);
  if (date) parts.push(date[0].replace(/\s+/g, ' ').toUpperCase());
  const shift = name.match(/Shift[-\s]?([12])/i);
  if (shift) parts.push(`SHIFT ${shift[1]}`);
  return { tag: parts.join(' · '), isMain: /main/i.test(name) };
}

export function recordAttempt(a) {
  const list = store.get('pyqAttempts', []);
  list.push({ ts: Date.now(), ...a });
  store.set('pyqAttempts', list.slice(-500));
}

export function buildPyqCard(p, { diagram = null, hintText = '' } = {}) {
  const split = splitPyq(p.text || '');
  const solution = split.solution;
  const key = pyqAnswerKey(solution);
  const parsed = parseOptions(split.stem);
  const options = parsed?.options || null;
  const stem = parsed ? split.stem.slice(0, parsed.cut).trim() : split.stem;
  const { tag, isMain } = pyqTag(p.file || '');
  const startedAt = Date.now();
  let attempted = false;
  let picked = null;

  const card = el('article', { class: 'pyq-card' });
  const resultChip = el('span', { class: 'pyq-result', hidden: true });
  const head = el('div', { class: 'pyq-head' },
    el('span', { class: 'pyq-tags', text: tag }),
    isMain ? el('span', { class: 'pyq-marks', text: '+4 / −1' }) : null,
    resultChip);
  card.append(head);
  if (p.topic && !/shift/i.test(p.topic)) {
    card.append(el('div', { class: 'pyq-topic', text: p.topic }));
  }
  const stemEl = el('div', { class: 'pyq-stem md' });
  renderRich(stemEl, stem || '(question text unavailable)');
  card.append(stemEl);
  if (diagram) card.append(figureCard(diagram));

  const solBtn = el('button', { class: 'btn ghost small-p', type: 'button', disabled: true,
    title: 'Attempt the question first' }, iconEl('eye'), 'View solution');
  const hintBox = el('div', { class: 'pyq-hint', hidden: true });

  function finishAttempt(correct) {
    attempted = true;
    solBtn.disabled = false;
    solBtn.title = '';
    recordAttempt({
      file: p.file, page: p.page, topic: p.topic || shortFile(p.file || ''),
      correct, ms: Date.now() - startedAt,
    });
  }

  if (options) {
    const opts = el('div', { class: 'pyq-opts' });
    for (const o of options) {
      const row = el('button', { class: 'pyq-opt', type: 'button' },
        el('span', { class: 'opt-letter', text: o.key }),
        el('span', { class: 'opt-text', text: o.text }));
      row.addEventListener('click', () => {
        if (attempted) return;
        picked = o.key;
        const correctKey = key && /^[1-4]$/.test(key) ? 'ABCD'[Number(key) - 1] : key;
        const isRight = correctKey ? o.key === correctKey : null;
        for (const r of opts.querySelectorAll('.pyq-opt')) {
          const k = r.querySelector('.opt-letter').textContent;
          if (correctKey && k === correctKey) r.classList.add('correct');
          if (k === o.key && isRight === false) r.classList.add('wrong');
          if (k === o.key) r.classList.add('picked');
          r.disabled = true;
        }
        resultChip.hidden = false;
        if (isRight === true) { resultChip.textContent = 'Correct · +4'; resultChip.className = 'pyq-result ok'; }
        else if (isRight === false) { resultChip.textContent = 'Wrong · −1'; resultChip.className = 'pyq-result bad'; }
        else { resultChip.textContent = 'Attempted'; resultChip.className = 'pyq-result'; }
        finishAttempt(isRight);
      });
      opts.append(row);
    }
    card.append(opts);
  } else if (/_{4,}/.test(stem)) {
    const input = el('input', { type: 'text', inputmode: 'decimal', class: 'pyq-num',
      placeholder: 'Your answer', 'aria-label': 'Your numerical answer' });
    const check = el('button', { class: 'btn ghost small-p', type: 'button', text: 'Check',
      onclick: () => {
        if (attempted) return;
        const val = input.value.trim();
        if (!val) return;
        const want = key && /^\d/.test(key) ? parseFloat(key) : null;
        const got = parseFloat(val);
        const isRight = want != null && !Number.isNaN(got) ? Math.abs(got - want) < 1e-6 : null;
        resultChip.hidden = false;
        resultChip.textContent = isRight === true ? 'Correct · +4' : isRight === false ? `Wrong · −1 — answer: ${key}` : 'Attempted';
        resultChip.className = `pyq-result ${isRight === true ? 'ok' : isRight === false ? 'bad' : ''}`;
        input.disabled = true;
        check.disabled = true;
        finishAttempt(isRight);
      } });
    card.append(el('div', { class: 'pyq-numrow' }, input, check));
  } else {
    const att = el('button', { class: 'btn ghost small-p', type: 'button', text: 'I have attempted this',
      onclick: () => { att.remove(); resultChip.hidden = false; resultChip.textContent = 'Attempted'; finishAttempt(null); } });
    card.append(att);
  }

  const hintBtn = el('button', { class: 'btn ghost small-p', type: 'button', text: 'Hint — from your notes',
    onclick: async () => {
      if (!hintBox.hidden) { hintBox.hidden = true; return; }
      hintBox.hidden = false;
      if (hintBox.textContent) return;
      hintBox.textContent = hintText || 'Thinking of a hint…';
      if (!hintText) {
        try {
          const res = await api.answer(
            `Give a one-line hint for this past-year question: name the principle from my notes to use. Do NOT give the answer or any number from the solution.\n\n${stem.slice(0, 1200)}`);
          hintBox.textContent = (res.answer || 'No hint available.').split('\n')[0];
        } catch { hintBox.textContent = 'No hint available right now.'; }
      }
    } });
  solBtn.addEventListener('click', () => openSolution({
    eyebrow: 'PYQ · worked from your notes',
    title: tag,
    question: stem,
    solutionText: solution || null,
    passages: [],
    diagrams: diagram ? [diagram] : [],
    pyq: p,
    attempted,
    attempt: attempted ? { correct: picked != null && key ? picked === ('ABCD'[Number(key) - 1] || key) : null, ms: Date.now() - startedAt } : null,
  }));
  const deckBtn = el('button', { class: 'btn ghost small-p', type: 'button', text: 'Save to Doubt Deck',
    onclick: (e) => {
      saveToDeck(stem.slice(0, 300), solution || 'Work this from your notes — see the solution sidebar.',
        p.file, p.page, diagram?.path ?? null, p.topic || null);
      e.currentTarget.classList.add('done');
    } });
  card.append(el('div', { class: 'pyq-actions' }, hintBtn, solBtn, deckBtn), hintBox);
  return card;
}

/* ==========================================================================
   Solution sidebar — question stays in the main column; the solution
   opens beside it. Content swaps atomically per question.
   ========================================================================== */

let sol = null; // current sidebar state

function closeSolution() {
  if (!sol) return;
  sol = null;
  $('solbar').hidden = true;
  document.body.classList.remove('sol-open');
  overlayStack.remove(closeSolution);
}

function solTab(name) {
  if (!sol) return;
  sol.tab = name;
  for (const b of document.querySelectorAll('[data-sol-tab]')) {
    b.setAttribute('aria-selected', String(b.dataset.solTab === name));
  }
  renderSolBody();
}

function renderSolBody() {
  const body = $('solBody');
  body.replaceChildren();
  if (!sol) return;
  if (sol.tab === 'notes') {
    if (!sol.passages.length) {
      body.append(el('p', { class: 'small', text: 'No cited passages for this one yet — generate the solution and its sources will appear here.' }));
      return;
    }
    for (const p of sol.passages) {
      body.append(el('div', { class: 'src-row' },
        el('div', { class: 'src-head' },
          el('span', { class: 'pl', text: `${p.file} · p.${p.page}` }),
          el('span', { class: 'pt', text: p.topic || '' })),
        el('p', { class: 'src-teaser', text: (p.excerpt || '').slice(0, 300) }),
        el('button', { class: 'btn ghost small-p', type: 'button',
          onclick: () => showPage(p.file, p.page, { excerpt: p.excerpt || '', topic: p.topic || '' }) },
          iconEl('doc'), `Open p.${p.page}`)));
    }
    return;
  }
  if (sol.tab === 'diagrams') {
    if (!sol.diagrams.length) {
      body.append(el('p', { class: 'small', text: 'No diagrams for this question.' }));
      return;
    }
    const gal = el('div', { class: 'gal' });
    for (const g of sol.diagrams) gal.append(figureCard(g));
    body.append(gal);
    return;
  }
  // --- solution tab ---
  if (sol.pyq && !sol.attempted) {
    body.append(el('div', { class: 'sol-locked' },
      el('b', { text: 'Think first.' }),
      el('p', { class: 'small',
        text: 'The solution stays hidden until you commit to an answer — that attempt is what makes it stick. Use the hint on the card if you are stuck.' })));
    return;
  }
  if (sol.attempt) {
    const a = sol.attempt;
    const t = a.ms ? ` · ${Math.floor(a.ms / 60000)}m ${Math.round((a.ms % 60000) / 1000)}s` : '';
    body.append(el('p', { class: 'sol-attempt',
      text: `Your attempt: ${a.correct === true ? 'Correct (+4)' : a.correct === false ? 'Wrong (−1)' : 'attempted'}${t}` }));
  }
  if (sol.pyq) {
    const seg = el('div', { class: 'seg sol-methods', role: 'group', 'aria-label': 'Solution method' },
      el('button', { type: 'button', 'aria-selected': String(sol.method !== 'quick'), text: 'Full method',
        onclick: () => { if (sol.method !== 'full') { sol.method = 'full'; sol.genText = null; renderSolBody(); } } }),
      el('button', { type: 'button', 'aria-selected': String(sol.method === 'quick'), text: 'Quick method',
        onclick: () => { if (sol.method !== 'quick') { sol.method = 'quick'; sol.genText = null; renderSolBody(); } } }));
    body.append(seg);
  }
  if (sol.genText) {
    const doc = el('div', { class: 'md sol-doc' });
    renderRich(doc, sol.genText);
    body.append(doc);
    body.append(listenRow(() => sol.genText));
    return;
  }
  const gen = el('button', { class: 'btn primary', type: 'button',
    text: sol.pyq
      ? (sol.method === 'quick' ? 'Show the quick method' : 'Teach me the solution')
      : 'Show the worked solution' });
  gen.addEventListener('click', async () => {
    gen.disabled = true;
    gen.textContent = 'Working from your notes…';
    try {
      const style = sol.method === 'quick'
        ? 'Use the fastest reliable method. Keep it short: principle, key step, boxed answer, the trap.'
        : 'Teach it step by step: principle first, then the derivation, the boxed final answer, and the common trap.';
      const res = await api.answer(
        `${style}\n\nQUESTION:\n${(sol.question || '').slice(0, 1500)}`, 'notes');
      sol.genText = res.answer || 'No solution text came back — try again.';
      if (res.ctx?.passages?.length && !sol.passages.length) {
        sol.passages = res.ctx.passages.map((p) => ({
          file: p.file, page: p.page, topic: p.topic || '', excerpt: (p.text || '').slice(0, 600),
        }));
      }
      if (res.ctx?.diagrams?.length && !sol.diagrams.length) sol.diagrams = res.ctx.diagrams;
    } catch (e) {
      sol.genText = `The solution could not be generated (${e.message}). Your notes passages are under “From your notes”.`;
    }
    renderSolBody();
  });
  body.append(gen);
  if (sol.solutionText) {
    body.append(el('p', { class: 'small sol-key-note',
      text: 'The official key text for this paper is also indexed — generating teaches it from your notes in the six-block lesson shape.' }));
  }
}

/** Listen row shared by the sidebar (chat has its own in the actions row). */
export function listenRow(getText) {
  const btn = el('button', { class: 'btn ghost small-p listen-btn', type: 'button' },
    iconEl('volume'), 'Listen');
  btn.addEventListener('click', () => toggleListen(btn, getText()));
  return btn;
}

/* --- one shared player for every Listen button --- */
let curAudio = null;
let curBtn = null;
let curUrl = null;

/* Fetched-audio memo: repeat Listen clicks on the same answer never
   re-POST /api/tts — the audio blob (and, for the fallback, the
   linearised speech text) is kept for the session, newest 8 answers.
   The server caches too, keyed by sha256(voice + linearised text); this
   layer saves the round trip itself. Object URLs are minted per play
   from the memoised blob, so stopListen can still revoke them. */
const ttsMemo = new Map(); // key -> {blob?, spoken?}
const TTS_MEMO_MAX = 8;

export function ttsMemoKey(text) {
  let h = 0x811c9dc5; // FNV-1a
  const s = String(text || '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${s.length}:${(h >>> 0).toString(16)}`;
}

function memoPut(key, entry) {
  ttsMemo.delete(key);
  ttsMemo.set(key, entry);
  while (ttsMemo.size > TTS_MEMO_MAX) ttsMemo.delete(ttsMemo.keys().next().value);
}

export function stopListen() {
  if (curAudio) { try { curAudio.pause(); } catch { /* noop */ } curAudio = null; }
  if (curUrl) { URL.revokeObjectURL(curUrl); curUrl = null; }
  if (curBtn) { curBtn.classList.remove('playing', 'busy'); curBtn = null; }
  try { speechSynthesis.cancel(); } catch { /* noop */ }
}

export async function toggleListen(btn, text) {
  if (store.get('voice', true) === false) return;
  if (curBtn === btn && curAudio) {
    if (curAudio.paused) { curAudio.play(); btn.classList.add('playing'); }
    else { curAudio.pause(); btn.classList.remove('playing'); }
    return;
  }
  stopListen();
  curBtn = btn;
  btn.classList.add('busy');
  btn.childNodes.forEach((n) => { if (n.nodeType === 3) n.textContent = ' Loading…'; });
  const key = ttsMemoKey(text);
  try {
    let entry = ttsMemo.get(key);
    if (!entry?.blob) {
      const blob = await api.ttsAudio(text);
      entry = { ...(entry || {}), blob };
      memoPut(key, entry);
    }
    curUrl = URL.createObjectURL(entry.blob);
    curAudio = new Audio(curUrl);
    curAudio.addEventListener('ended', stopListen);
    await curAudio.play();
    btn.classList.add('playing');
  } catch {
    // endpoint unavailable → the browser's own voice, same linearised words
    try {
      let entry = ttsMemo.get(key);
      if (!entry?.spoken) {
        const { text: spoken } = await api.ttsText(text);
        entry = { ...(entry || {}), spoken };
        memoPut(key, entry);
      }
      const u = new SpeechSynthesisUtterance(entry.spoken);
      u.addEventListener('end', stopListen);
      speechSynthesis.speak(u);
      btn.classList.add('playing');
    } catch {
      toast('Voice is unavailable right now.', { type: 'err' });
      stopListen();
      return;
    }
  }
  btn.classList.remove('busy');
  btn.childNodes.forEach((n) => { if (n.nodeType === 3) n.textContent = ' Listen'; });
}

export function openSolution(data) {
  sol = {
    tab: 'solution', method: 'full', genText: data.solutionText && !data.pyq ? data.solutionText : null,
    question: data.question || '', solutionText: data.solutionText || null,
    passages: data.passages || [], diagrams: data.diagrams || [],
    pyq: data.pyq || null, attempted: !!data.attempted, attempt: data.attempt || null,
  };
  // For a PYQ, the indexed key text is NOT shown as the solution: the
  // taught solution is generated from the notes (ladder: attempt → teach).
  // For deck cards, the saved answer IS the solution.
  $('solEyebrow').textContent = data.eyebrow || 'Solution';
  $('solTitle').textContent = data.title || '';
  $('solbar').hidden = false;
  document.body.classList.add('sol-open');
  overlayStack.push(closeSolution);
  solTab('solution');
  $('solBody').scrollTop = 0;
}

/* ==========================================================================
   Doubt Deck — the mistakes notebook (SM-2 queue)
   ========================================================================== */

let deck = { queue: [], idx: 0, stats: null, revealed: false };

function closeDeck() {
  $('modal-deck').hidden = true;
  overlayStack.remove(closeDeck);
  deck = { queue: [], idx: 0, stats: null, revealed: false };
}

export async function refreshDeckBadge() {
  try {
    const { stats } = await api.cards();
    const n = stats.due_today || 0;
    const badge = $('duen');
    badge.hidden = n === 0;
    if (n > 0) {
      const prev = badge.textContent;
      badge.textContent = String(n);
      if (prev !== badge.textContent) {
        badge.classList.remove('hot');
        void badge.offsetWidth;
        badge.classList.add('hot');
      }
    }
  } catch { /* offline — leave badge as-is */ }
}

/** Mirror of review.py's SM-2 variant, so grade buttons can label the
    actual next interval BEFORE the student commits to a grade. */
function sm2Preview(card, score) {
  let { interval, ease } = card;
  const reps = card.reps || 0;
  if (score <= 2) return 1;
  ease = Math.min(3.0, ease + (score === 5 ? 0.1 : 0) - (score === 3 ? 0.15 : 0));
  if (reps === 0) return 1;
  if (reps === 1) return score >= 4 ? 3 : 2;
  return Math.max(1, Math.round(interval * ease));
}

export async function openDeck() {
  $('modal-deck').hidden = false;
  overlayStack.push(closeDeck);
  deck = { queue: [], idx: 0, stats: null, revealed: false };
  const area = $('deckArea');
  const chips = $('deckStats');
  area.replaceChildren(el('div', { class: 'retrieve-skel' },
    el('div', { class: 'skel' }), el('div', { class: 'skel' })));
  try {
    const { due, stats } = await api.cards();
    deck.queue = due || [];
    deck.stats = stats;
    const newN = deck.queue.filter((c) => (c.reps || 0) === 0).length;
    const mins = Math.max(1, Math.round(deck.queue.length * 0.5));
    chips.replaceChildren(el('div', { class: 'deck-head-line',
      text: deck.queue.length
        ? `${deck.queue.length} due · ${newN} new · ~${mins} min`
        : 'Nothing due' }));
    renderFlash();
  } catch (e) {
    area.replaceChildren(el('p', { class: 'small', text: `Couldn't load the deck: ${e.message}` }));
  }
}

function renderFlash() {
  const area = $('deckArea');
  area.replaceChildren();

  if (!deck.queue.length) {
    area.append(el('div', { class: 'deck-empty' },
      el('div', { class: 'big' }, iconEl('deck')),
      el('b', { text: 'Nothing due right now' }),
      el('p', { text: 'Cards arrive here when you save an answer or miss a PYQ —' }),
      el('p', { text: 'they return on an SM-2 schedule until they stick.' }),
    ));
    return;
  }

  const card = deck.queue[deck.idx];
  const progress = el('div', { class: 'deck-progress' },
    el('i', { style: `width:${Math.round((deck.idx / deck.queue.length) * 100)}%` }));
  area.append(el('div', { class: 'deck-count', text: `${deck.idx + 1} of ${deck.queue.length}` }), progress);

  const q = el('div', { class: 'flash-q' });
  q.innerHTML = esc(card.question);
  renderMath(q);

  const meta = el('div', { class: 'flash-meta' });
  if (card.topic) meta.append(el('span', { class: 'pill', text: card.topic }));
  if (card.file) meta.append(el('span', { class: 'pill', text: `${card.file} · p.${card.page}` }));
  meta.append(el('span', { class: 'pill', text: `reps ${card.reps}` }));

  const flash = el('div', { class: 'flash' }, q, meta);
  if (card.diagram) {
    const img = el('img', { class: 'thumb', src: `/${card.diagram}`, loading: 'lazy',
      alt: '', onclick: () => showPage(card.file, card.page) });
    img.addEventListener('error', () => img.remove()); // a missing figure must never break the card
    flash.append(img);
  }

  const reveal = () => {
    deck.revealed = true;
    const a = el('div', { class: 'flash-a' });
    renderRich(a, card.answer || '—');
    const src = el('div', { class: 'src-line' });
    if (card.file) {
      src.append(el('button', { class: 'source-chip', type: 'button',
        'data-file': card.file, 'data-page': String(card.page ?? ''),
        onclick: () => showPage(card.file, card.page) },
        iconEl('doc'), `${card.file} · p.${card.page}`));
      src.append(el('button', { class: 'source-chip', type: 'button',
        onclick: () => openSolution({
          eyebrow: 'Doubt Deck · solution',
          title: card.topic || shortFile(card.file),
          question: card.question,
          solutionText: card.answer,
          passages: [{ file: card.file, page: card.page, topic: card.topic || '', excerpt: '' }],
          diagrams: card.diagram ? [{ url: `/${card.diagram}`, file: card.file, page: card.page, caption: '' }] : [],
        }) }, iconEl('doc'), 'Open in sidebar'));
    }
    a.append(src);
    flash.append(a);

    const grades = el('div', { class: 'grade-row' });
    for (const [score, label] of [[0, 'Again'], [3, 'Hard'], [4, 'Good'], [5, 'Easy']]) {
      const d = sm2Preview(card, score);
      grades.append(el('button', { class: `g-${score}`, type: 'button',
        title: `Shortcut: ${[0, 3, 4, 5].indexOf(score) + 1}`,
        onclick: () => grade(card.id, score) },
        label, el('small', { text: `${d} day${d === 1 ? '' : 's'}` })));
    }
    flash.append(grades);
    revealBtn.remove();
  };

  const revealBtn = el('button', { class: 'btn primary', type: 'button', style: 'margin:12px 16px 16px',
    onclick: reveal }, iconEl('eye'), 'Show answer');

  area.append(flash, revealBtn);
}

async function grade(id, score) {
  try {
    const res = await api.grade(id, score);
    const next = res.interval ?? res.next ?? res?.card?.interval ?? null;
    toast(next == null
      ? 'Card scheduled — review it tomorrow.'
      : `Next review in ${next} day${next === 1 ? '' : 's'}`, { type: 'ok' });
    deck.idx += 1;
    deck.revealed = false;
    if (deck.idx >= deck.queue.length) {
      refreshDeckBadge();
      $('deckArea').replaceChildren(el('div', { class: 'deck-empty' },
        el('div', { class: 'big' }, iconEl('check')),
        el('b', { text: 'Queue cleared' }),
        el('p', { text: `${deck.queue.length} card${deck.queue.length === 1 ? '' : 's'} reviewed.` }),
      ));
      return;
    }
    renderFlash();
  } catch (e) {
    toast(`Grading failed: ${e.message}`, { type: 'err' });
  }
}

/** Grade keys while the deck is open: 1–4 grade, Space = Good. */
function deckKeys(e) {
  if ($('modal-deck').hidden || !deck.revealed || !deck.queue.length) return;
  const scores = [0, 3, 4, 5];
  if (e.key >= '1' && e.key <= '4') {
    e.preventDefault();
    grade(deck.queue[deck.idx].id, scores[Number(e.key) - 1]);
  } else if (e.key === ' ') {
    e.preventDefault();
    grade(deck.queue[deck.idx].id, 4);
  }
}

/** Called from chat answer actions. */
export async function saveToDeck(question, answer, file, page, diagram, topic) {
  try {
    await api.addCard({ question, answer, file, page, diagram, topic });
    toast('Saved to Doubt Deck — review it tomorrow.', { type: 'ok' });
    refreshDeckBadge();
  } catch (e) {
    toast(`Couldn't save the card: ${e.message}`, { type: 'err' });
  }
}

/* ==========================================================================
   Settings
   ========================================================================== */

function closeSettings() {
  $('modal-settings').hidden = true;
  overlayStack.remove(closeSettings);
}

function syncThemeSeg() {
  const theme = currentTheme();
  for (const b of $('segTheme').querySelectorAll('[role="radio"]')) {
    b.setAttribute('aria-checked', String(b.dataset.themeSet === theme));
  }
}

function syncVoiceSwitch() {
  const on = store.get('voice', true) !== false;
  $('setVoice').setAttribute('aria-checked', String(on));
  document.documentElement.dataset.voice = on ? 'on' : 'off';
}

export function openSettings() {
  $('modal-settings').hidden = false;
  overlayStack.push(closeSettings);
  syncThemeSeg();
  syncVoiceSwitch();

  api.config().then((c) => {
    $('s_base').value = c.llm_base_url || '';
    $('s_model').value = c.llm_model || '';
    $('s_key').value = '';
    $('s_key').placeholder = c.llm_api_key_set ? '(saved — leave blank to keep)' : '(none saved)';
    $('s_topk').value = String(c.top_k || 8);
    $('s_temp').value = (c.llm_temperature ?? 0.2);
    $('s_sysprompt').value = c.llm_system_prompt || '';
    $('s_voice').value = c.tts_voice || '';
  }).catch((e) => toast(`Config unavailable: ${e.message}`, { type: 'err' }));

  $('s_base').focus();
}

function wireSettings() {
  $('segTheme').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-theme-set]');
    if (btn) { setTheme(btn.dataset.themeSet); syncThemeSeg(); }
  });
  $('setVoice').addEventListener('click', () => {
    const on = store.get('voice', true) === false; // toggle
    store.set('voice', on);
    syncVoiceSwitch();
    if (!on) stopListen();
  });
  $('s_show').addEventListener('click', () => {
    const key = $('s_key');
    key.type = key.type === 'password' ? 'text' : 'password';
  });
  $('s_save').addEventListener('click', async () => {
    const updates = {
      llm_base_url: $('s_base').value.trim(),
      llm_model: $('s_model').value.trim(),
      top_k: Number($('s_topk').value) || 8,
      tts_voice: $('s_voice').value.trim() || 'en-IN-NeerjaNeural',
    };
    const key = $('s_key').value.trim();
    if (key && !key.startsWith('(saved')) updates.llm_api_key = key;
    const temp = parseFloat($('s_temp').value);
    if (!Number.isNaN(temp)) updates.llm_temperature = Math.min(2, Math.max(0, temp));
    updates.llm_system_prompt = $('s_sysprompt').value;
    try {
      await api.saveConfig(updates);
      toast('Settings saved.', { type: 'ok' });
      closeSettings();
    } catch (e) {
      toast(`Save failed: ${e.message}`, { type: 'err' });
    }
  });
}

/* ==========================================================================
   Study stats — one coach sentence, then five honest numbers. Everything
   here is computed from the student's own recorded data (PYQ attempts on
   this device + the deck + the query tracker); nothing is estimated
   from a cohort that does not exist.
   ========================================================================== */

function closeStats() {
  $('modal-stats').hidden = true;
  overlayStack.remove(closeStats);
}

export async function openStats() {
  $('modal-stats').hidden = false;
  overlayStack.push(closeStats);
  await renderStats(Number($('statsDays').value) || 7);
}

function masteryState(list) {
  const n = list.length;
  const acc = n ? list.filter((a) => a.correct === true).length / Math.max(1, list.filter((a) => a.correct != null).length) : 0;
  const spanDays = n ? (Math.max(...list.map((a) => a.ts)) - Math.min(...list.map((a) => a.ts))) / 864e5 : 0;
  if (n >= 8 && acc >= 0.8 && spanDays >= 6) return 'Mastered';
  if (n >= 5 && acc >= 0.6) return 'Proficient';
  if (n >= 3) return 'Familiar';
  return 'Attempted';
}

async function renderStats(days) {
  const area = $('statsArea');
  area.replaceChildren(el('div', { class: 'retrieve-skel' },
    el('div', { class: 'skel' }), el('div', { class: 'skel' }), el('div', { class: 'skel' })));
  const since = Date.now() - days * 864e5;
  const attempts = (store.get('pyqAttempts', []) || []).filter((a) => a.ts >= since);
  let deckStats = null;
  try { deckStats = (await api.cards()).stats; } catch { /* deck offline */ }
  let tracker = null;
  try { tracker = await api.tracker(days); } catch { /* tracker offline */ }
  area.replaceChildren();

  const graded = attempts.filter((a) => a.correct != null);
  const wrong = graded.filter((a) => a.correct === false);
  const right = graded.filter((a) => a.correct === true);
  const acc = graded.length ? Math.round((right.length / graded.length) * 100) : null;

  // topic mastery, top 5 by volume
  const byTopic = new Map();
  for (const a of attempts) {
    const t = a.topic || 'Mixed';
    if (!byTopic.has(t)) byTopic.set(t, []);
    byTopic.get(t).push(a);
  }
  const topics = [...byTopic.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 5);
  const weakest = topics.length
    ? topics.map(([t, l]) => ({ t, l, acc: l.filter((a) => a.correct === true).length / Math.max(1, l.filter((a) => a.correct != null).length) }))
      .sort((a, b) => a.acc - b.acc)[0]
    : null;

  // 0 — the coach sentence
  let coach;
  if (!attempts.length) {
    coach = 'No PYQ attempts logged yet. Attempt a past-year card and your accuracy, marks lost and topic mastery will build here — from your own attempts only.';
  } else if (wrong.length && wrong.length / Math.max(1, graded.length) >= 0.3) {
    coach = `Negative marking is your biggest leak: ${wrong.length} wrong attempts cost ${wrong.length * 5} marks, ${wrong.length} of them pure penalty. Attempt only when you can eliminate two options.`;
  } else if (weakest && weakest.l.length >= 3 && weakest.acc < 0.5) {
    coach = `Your weakest ground is ${weakest.t} — ${Math.round(weakest.acc * 100)}% over ${weakest.l.length} attempts. Re-derive it from your notes before more PYQs.`;
  } else {
    coach = 'Accuracy is holding. Keep the deck clear and push volume on your top topics.';
  }
  area.append(el('p', { class: 'coach', text: coach }));

  // 1–5 — the five numbers
  const times = attempts.filter((a) => a.ms > 0).map((a) => a.ms).sort((a, b) => a - b);
  const median = times.length ? times[Math.floor(times.length / 2)] : null;
  const fmtTime = (ms) => `${Math.floor(ms / 60000)}:${String(Math.round((ms % 60000) / 1000)).padStart(2, '0')}`;
  const stat = (value, label, sub) => el('div', { class: 'stat' },
    el('b', { text: value }), el('span', { text: label }), el('small', { text: sub }));
  area.append(el('div', { class: 'stats-hero five' },
    stat(acc == null ? '—' : `${acc}%`, 'PYQ accuracy', `${attempts.length} attempted`),
    stat(wrong.length ? `−${wrong.length * 5}` : '0', 'marks lost',
      wrong.length ? `${wrong.length} wrong · −${wrong.length} to penalties` : 'no wrong attempts'),
    stat(weakest ? masteryState(weakest.l) : '—', 'weakest topic state',
      weakest ? weakest.t : 'no topic data'),
    stat(deckStats ? String(deckStats.due_today) : '—', 'deck due today',
      deckStats ? `of ${deckStats.total} cards · ~${Math.max(1, Math.round(deckStats.due_today * 0.5))} min` : 'deck unavailable'),
    stat(median ? fmtTime(median) : '—', 'median time per PYQ', 'paper pace ≈ 2:24'),
  ));

  if (topics.length) {
    area.append(el('h3', { class: 'stats-h', text: 'Topic mastery' }));
    const list = el('div', { class: 'topic-list' });
    for (const [t, l] of topics) {
      list.append(el('div', { class: 'topic-row mastery' },
        el('span', { class: 't-name', text: t }),
        el('span', { class: 't-state', text: masteryState(l) }),
        el('span', { class: 't-n', text: String(l.length) }),
      ));
    }
    area.append(list);
  }
  if (tracker?.queries) {
    area.append(el('p', { class: 'small stats-foot',
      text: `${tracker.queries} questions asked in the last ${days} days across ${tracker.topics.length} topics.` }));
  }
}

/* ==========================================================================
   boot
   ========================================================================== */

export function wirePanels() {
  wireSettings();
  syncVoiceSwitch();
  document.addEventListener('keydown', deckKeys);
  for (const [modal, close] of [
    ['modal-settings', closeSettings],
    ['modal-deck', closeDeck],
    ['modal-stats', closeStats],
  ]) {
    const m = $(modal);
    m.addEventListener('click', (e) => { if (e.target === m) close(); });
    for (const b of m.querySelectorAll('[data-close]')) {
      b.addEventListener('click', close);
    }
  }
  $('drawerClose').addEventListener('click', closeDrawer);
  $('scrim').addEventListener('click', closeDrawer);
  $('pvClose').addEventListener('click', closePageview);
  $('pvBack').addEventListener('click', closePageview);
  $('pvPrev').addEventListener('click', () => { if (pvPage > 1) { pvPage -= 1; pvLoad(); } });
  $('pvNext').addEventListener('click', () => { pvPage += 1; pvLoad(); });
  $('pageview').addEventListener('click', (e) => { if (e.target === $('pageview')) closePageview(); });
  $('solClose').addEventListener('click', closeSolution);
  for (const b of document.querySelectorAll('[data-sol-tab]')) {
    b.addEventListener('click', () => solTab(b.dataset.solTab));
  }
  $('statsDays').addEventListener('change', (e) => renderStats(Number(e.target.value)));
  window.addEventListener('open-citations', (e) => {
    const d = e.detail || {};
    if (d.ctx) showCitations(d.ctx, { bringToFront: true, citeCtx: d.citeCtx || null, focusKey: d.focusKey || null });
    else showCitations(d, { bringToFront: true });
  });
}
