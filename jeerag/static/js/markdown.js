/* ==========================================================================
   markdown.js — untrusted text → sanitized HTML → KaTeX → UI enhancements
   (markdown, tables, code-copy, citation chips, math)
   ========================================================================== */

import { esc, iconEl } from './ui.js';

const markedAvailable = () => typeof window.marked?.parse === 'function';

// Configure once at import time. Vendored marked v12 supports marked.use();
// older/newer builds keep setOptions. Never throw — plain-text fallback remains.
if (markedAvailable()) {
  try {
    if (typeof window.marked.use === 'function') window.marked.use({ breaks: true });
    else window.marked.setOptions({ breaks: true });
  } catch { /* defaults still render */ }
}

/* ---- math protection ---------------------------------------------------
   marked knows nothing about TeX: left alone it eats the backslashes of
   \(...\) and \[...\], turns \\ line breaks inside environments into
   spaces, and pairs underscores across separate $...$ spans into <em>.
   So math spans are lifted out BEFORE marked runs and restored as plain
   (escaped) text afterwards; KaTeX auto-render then sees the original
   TeX verbatim. Code fences and code spans are never touched — dollars
   inside code stay literal. */

function findInlineDollarClose(t, from) {
  // Next unescaped $ that can close an inline span: not preceded by
  // whitespace, not followed by a digit (currency), span non-empty.
  for (let j = from; j < t.length; j++) {
    if (t[j] === '\\') { j++; continue; }
    if (t[j] !== '$') continue;
    const content = t.slice(from, j);
    if (!content || /\s$/.test(content) || /\n\s*\n/.test(content)) return -1;
    if (/\d/.test(t[j + 1] || '')) continue;
    if (content.includes('$')) return -1;
    return j;
  }
  return -1;
}

/** A maths span is only typeset when its TeX is structurally sound:
    balanced braces and matched \begin/\end. Otherwise it is shown as a
    muted code span instead of raw red KaTeX error text (spec §7). */
function texLooksValid(tex) {
  let depth = 0;
  const envs = [];
  for (let j = 0; j < tex.length; j++) {
    const ch = tex[j];
    if (ch === '\\') {
      const m = tex.slice(j).match(/^\\(begin|end)\{([a-zA-Z*]+)\}/);
      if (m) {
        if (m[1] === 'begin') envs.push(m[2]);
        else if (envs.pop() !== m[2]) return false;
        j += m[0].length - 1;
      } else {
        j++; // skip the escaped char
      }
      continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}') { depth--; if (depth < 0) return false; }
  }
  return depth === 0 && envs.length === 0;
}

export function extractMath(text) {
  const maths = [];
  const tag = `JEEMATH${Math.random().toString(36).slice(2, 8)}N`;
  let out = '';
  let i = 0;
  const n = text.length;
  const push = (tex, display, end) => {
    const inner = tex.replace(/^\$\$|^\\\[|^\\\(|^\$/, '').replace(/\$\$$|\\\]$|\\\)$|\$$/, '');
    if (!texLooksValid(inner)) {
      out += '`' + inner.replace(/`/g, '') + '`'; // muted code span, never red TeX
      i = end;
      return;
    }
    maths.push({ tex, display });
    out += `${tag}${maths.length - 1}`;
    i = end;
  };
  while (i < n) {
    // fenced code block: a ``` or ~~~ line — copy through the closing fence
    if ((i === 0 || text[i - 1] === '\n') && /^( {0,3})(`{3,}|~{3,})/.test(text.slice(i))) {
      const fence = text.slice(i).match(/^( {0,3})(`{3,}|~{3,})[^\n]*(\n|$)/);
      const marker = fence[2][0];
      const len = fence[2].length;
      let j = i + fence[0].length;
      let closed = false;
      while (j < n) {
        const lineEnd = text.indexOf('\n', j);
        const line = text.slice(j, lineEnd < 0 ? n : lineEnd);
        const m = line.match(/^ {0,3}(`{3,}|~{3,})\s*$/);
        if (m && m[1][0] === marker && m[1].length >= len) {
          j = lineEnd < 0 ? n : lineEnd + 1;
          closed = true;
          break;
        }
        if (lineEnd < 0) { j = n; break; }
        j = lineEnd + 1;
      }
      out += text.slice(i, j);
      i = j;
      if (!closed && j >= n) break;
      continue;
    }
    const ch = text[i];
    // inline code span: a backtick run — copy through the matching run
    if (ch === '`') {
      let run = 1;
      while (text[i + run] === '`') run++;
      const closer = text.indexOf('`'.repeat(run), i + run);
      if (closer < 0) { out += text.slice(i, i + run); i += run; continue; }
      out += text.slice(i, closer + run);
      i = closer + run;
      continue;
    }
    const prevBs = i > 0 && text[i - 1] === '\\';
    if (!prevBs && ch === '$' && text[i + 1] === '$') {
      const close = text.indexOf('$$', i + 2);
      if (close > i + 2 && text.slice(i + 2, close).trim()) {
        push(text.slice(i, close + 2), true, close + 2);
        continue;
      }
    }
    if (!prevBs && ch === '\\' && (text[i + 1] === '[' || text[i + 1] === '(')) {
      const display = text[i + 1] === '[';
      const closer = display ? '\\]' : '\\)';
      const close = text.indexOf(closer, i + 2);
      if (close > i + 2) {
        push(text.slice(i, close + 2), display, close + 2);
        continue;
      }
    }
    if (!prevBs && ch === '$' && text[i + 1] !== '$') {
      const next = text[i + 1] || '';
      if (next && !/\s/.test(next)) {
        const close = findInlineDollarClose(text, i + 1);
        if (close > i + 1) {
          push(text.slice(i, close + 1), false, close + 1);
          continue;
        }
      }
    }
    out += ch;
    i++;
  }
  return { text: out, maths, tag };
}

export function mdToHtml(text) {
  const t = String(text || '');
  if (markedAvailable()) {
    try {
      const { text: safe, maths, tag } = extractMath(t);
      let html = window.marked.parse(safe);
      for (let k = 0; k < maths.length; k++) {
        html = html.split(`${tag}${k}`).join(esc(maths[k].tex));
      }
      return html;
    } catch { /* fall through to plain text */ }
  }
  return `<p>${esc(t).replace(/\n/g, '<br>')}</p>`;
}

export function sanitize(html) {
  if (window.DOMPurify) {
    return window.DOMPurify.sanitize(html, { ADD_ATTR: ['target', 'rel'] });
  }
  // vendored sanitizer missing (offline CDN-less build) — degrade to text
  const d = document.createElement('div');
  d.textContent = html;
  return d.innerHTML;
}

/** Render LaTeX in a subtree, if KaTeX auto-render is loaded. Never throws. */
export function renderMath(node) {
  if (typeof window.renderMathInElement !== 'function' || !window.katex) return;
  try {
    window.renderMathInElement(node, {
      delimiters: [
        { left: '$$', right: '$$', display: true },
        { left: '\\[', right: '\\]', display: true },
        { left: '$', right: '$', display: false },
        { left: '\\(', right: '\\)', display: false },
      ],
      throwOnError: false,
      errorColor: '#a9a49b', // --text-2: errors must not leak raw red TeX
      minRuleThickness: 0.06, // fraction rules stay visible inside \boxed{}
      ignoredTags: ['script', 'noscript', 'style', 'textarea', 'pre', 'code', 'option'],
    });
  } catch { /* bad math must not break the message */ }
}

/* ---- enhancement passes over sanitized HTML ---- */

const CITE_RE = /\(([^()\n]{2,64}?),\s*p\.(\d{1,4})\)/g;
const HAS_CITE = /\(([^()\n]{2,64}?),\s*p\.(\d{1,4})\)/; // non-global: safe for .test()

function enhanceCode(root) {
  for (const code of [...root.querySelectorAll('pre > code')]) {
    const pre = code.parentElement;
    if (pre.closest('.codeblock')) continue;
    const wrap = document.createElement('div');
    wrap.className = 'codeblock';
    const head = document.createElement('div');
    head.className = 'code-head';
    const lang = (code.className.match(/language-([\w+-]+)/) || [])[1] || 'text';
    const label = document.createElement('span');
    label.textContent = lang;
    const btn = document.createElement('button');
    btn.className = 'cb-copy';
    btn.type = 'button';
    btn.append(iconEl('copy'), document.createTextNode('Copy'));
    btn.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(code.textContent); } catch { /* ignore */ }
      btn.replaceChildren(iconEl('check'), document.createTextNode('Copied'));
      setTimeout(() => btn.replaceChildren(iconEl('copy'), document.createTextNode('Copy')), 1600);
    });
    head.append(label, btn);
    pre.replaceWith(wrap);
    wrap.append(head, pre);
  }
}

function enhanceTables(root) {
  for (const table of [...root.querySelectorAll('table')]) {
    if (table.parentElement.classList.contains('tablewrap')) continue;
    const wrap = document.createElement('div');
    wrap.className = 'tablewrap';
    table.replaceWith(wrap);
    wrap.append(table);
  }
}

function enhanceLinks(root) {
  for (const a of root.querySelectorAll('a[href]')) {
    if (/^https?:/i.test(a.href)) {
      a.target = '_blank';
      a.rel = 'noopener';
    }
  }
}

/* ---- citation pills -----------------------------------------------------
   Citations render as numbered pills [n], numbered per answer in order of
   first appearance and mapped to the retrieved passages (citeCtx), so the
   pill, the popover preview and the sources drawer all share one number.
   The ring is the OMR convention: hollow until the page has been opened,
   then filled with the accent (class `bubbled`, set by markOpenedCitations
   in panels.js via data-file/data-page). */

export function makeCiteCtx(ctx) {
  const byKey = new Map();
  const list = [];
  const add = (p, isPyq) => {
    if (!p?.file) return;
    const key = `${p.file}|${p.page}`;
    if (byKey.has(key)) return;
    const entry = {
      n: 0, used: false, file: p.file, page: p.page,
      topic: p.topic || '', excerpt: (p.text || '').slice(0, 600),
      isPyq: !!isPyq,
    };
    byKey.set(key, entry);
    list.push(entry);
  };
  for (const p of ctx?.passages || []) add(p, false);
  for (const p of ctx?.pyq || []) add(p, true);
  // `counter` assigns pill numbers in order of first appearance in the
  // answer text (enhanceCitations); entries never cited keep n = 0 and
  // land in the drawer's "Also retrieved" section.
  return { byKey, list, counter: 0, sourceCtx: ctx || null };
}

let citePop = null;
let citePopAnchor = null;

function closeCitePop() {
  if (!citePop) return;
  citePop.remove();
  citePop = null;
  document.removeEventListener('keydown', citePopKeys, true);
  document.removeEventListener('pointerdown', citePopOutside, true);
  citePopAnchor?.focus?.();
  citePopAnchor = null;
}

function citePopKeys(e) {
  if (e.key === 'Escape') { e.stopPropagation(); closeCitePop(); }
}

function citePopOutside(e) {
  if (citePop && !citePop.contains(e.target) && e.target !== citePopAnchor) closeCitePop();
}

function openCitePop(anchor, info, ctx, citeCtx = null) {
  if (citePop && citePopAnchor === anchor) { closeCitePop(); return; }
  closeCitePop();
  citePopAnchor = anchor;
  const pop = document.createElement('div');
  pop.className = 'cite-pop';
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', `Source ${info.n}: ${info.file}, page ${info.page}`);
  const head = document.createElement('div');
  head.className = 'cite-pop-head';
  const name = document.createElement('b');
  name.textContent = `${info.file.replace(/\.pdf$/i, '')} · p.${info.page}`;
  head.append(name);
  if (info.topic) {
    const t = document.createElement('span');
    t.className = 'cite-pop-topic';
    t.textContent = info.topic;
    head.append(t);
  }
  pop.append(head);
  if (info.excerpt) {
    const ex = document.createElement('p');
    ex.className = 'cite-pop-ex';
    ex.textContent = info.excerpt.slice(0, 200) + (info.excerpt.length > 200 ? '…' : '');
    pop.append(ex);
  }
  const diagram = (ctx?.diagrams || []).find((d) => d.file === info.file && Number(d.page) === Number(info.page));
  if (diagram?.url) {
    const img = document.createElement('img');
    img.className = 'cite-pop-img';
    img.src = diagram.url;
    img.alt = '';
    img.loading = 'lazy';
    img.addEventListener('error', () => img.remove());
    pop.append(img);
  }
  const open = document.createElement('button');
  open.type = 'button';
  open.className = 'btn primary cite-pop-open';
  open.textContent = `Open p.${info.page} →`;
  open.addEventListener('click', () => {
    const citedPages = [...new Set((ctx?.passages || [])
      .filter((p) => p.file === info.file).map((p) => p.page))];
    closeCitePop();
    window.dispatchEvent(new CustomEvent('open-page', {
      detail: { file: info.file, page: info.page, excerpt: info.excerpt, topic: info.topic, citedPages },
    }));
  });
  pop.append(open);
  if (ctx && citeCtx) {
    const inSources = document.createElement('button');
    inSources.type = 'button';
    inSources.className = 'cite-pop-src';
    inSources.textContent = 'See in sources drawer';
    inSources.addEventListener('click', () => {
      closeCitePop();
      window.dispatchEvent(new CustomEvent('open-citations', {
        detail: { ctx, citeCtx, focusKey: `${info.file}|${info.page}` },
      }));
    });
    pop.append(inSources);
  }
  document.body.append(pop);
  citePop = pop;
  // position: under the pill, clamped to the viewport; a bottom sheet on
  // narrow screens (CSS takes over below 720px)
  if (window.innerWidth > 720) {
    const r = anchor.getBoundingClientRect();
    const w = Math.min(320, window.innerWidth - 24);
    pop.style.width = `${w}px`;
    pop.style.left = `${Math.max(12, Math.min(r.left, window.innerWidth - w - 12))}px`;
    const below = r.bottom + 8;
    pop.style.top = `${below + 190 > window.innerHeight ? Math.max(12, r.top - 198) : below}px`;
  }
  document.addEventListener('keydown', citePopKeys, true);
  document.addEventListener('pointerdown', citePopOutside, true);
  open.focus();
}

/** Turn "(chapter-file, p.42)" citations into numbered pills. */
function enhanceCitations(root, citeCtx) {
  const ctx = citeCtx?.sourceCtx || null;
  const byKey = citeCtx?.byKey || new Map();
  const state = citeCtx || { counter: 0, list: [] };
  const infoFor = (file, page) => {
    const key = `${file}|${page}`;
    if (!byKey.has(key)) {
      const entry = { n: 0, used: false, file, page, topic: '', excerpt: '', isPyq: false };
      byKey.set(key, entry);
      state.list.push(entry);
    }
    const entry = byKey.get(key);
    if (!entry.n) { entry.n = ++state.counter; entry.used = true; }
    return entry;
  };
  const skip = new Set(['PRE', 'CODE', 'A', 'BUTTON', 'OPTION', 'SELECT']);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const p = node.parentElement;
      if (!p || skip.has(p.tagName) || p.closest('.katex, .codeblock, a, button')) {
        return NodeFilter.FILTER_REJECT;
      }
      return HAS_CITE.test(node.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    },
  });
  const hits = [];
  while (walker.nextNode()) hits.push(walker.currentNode);
  for (const textNode of hits) {
    const frag = document.createDocumentFragment();
    const rest = textNode.nodeValue;
    let m;
    CITE_RE.lastIndex = 0;
    let last = 0;
    while ((m = CITE_RE.exec(rest))) {
      frag.append(document.createTextNode(rest.slice(last, m.index)));
      const file = m[1].trim();
      const page = Number(m[2]);
      const info = infoFor(file, page);
      const pill = document.createElement('button');
      pill.type = 'button';
      pill.className = 'cite-pill';
      pill.textContent = `[${info.n}]`;
      pill.title = `${file}, p.${page} — preview`;
      pill.setAttribute('aria-label', `Source ${info.n}: ${file}, page ${page}`);
      pill.dataset.file = file;
      pill.dataset.page = String(page);
      pill.addEventListener('click', () => openCitePop(pill, info, ctx, state));
      frag.append(pill);
      last = m.index + m[0].length;
    }
    frag.append(document.createTextNode(rest.slice(last)));
    textNode.replaceWith(frag);
  }
}

export function enhance(root, citeCtx) {
  enhanceTables(root);
  enhanceCode(root);
  enhanceLinks(root);
  enhanceCitations(root, citeCtx);
}

/** Full pipeline: markdown → sanitize → enhance → KaTeX.
    citeCtx (from makeCiteCtx) may carry {byKey, list, sourceCtx}. */
export function renderRich(node, text, citeCtx) {
  node.innerHTML = sanitize(mdToHtml(text));
  enhance(node, citeCtx ? { ...citeCtx, sourceCtx: citeCtx.sourceCtx || null } : undefined);
  renderMath(node);
}
