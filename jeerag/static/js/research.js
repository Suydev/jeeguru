/* Retrieval controls + the evidence line. The evidence panel is gone:
   one line under the question header carries the retrieval status while
   searching and the sources summary afterwards; the full audit trail
   lives in the sources drawer (panels.js). All corpus text is textContent. */
import { el, iconEl } from './ui.js';
import { store } from './store.js';

const MODES = {
  quick: 'A fast keyword search of your notes.',
  auto: 'Adapts the search to your question.',
  deep: 'Expands the search, cross-checks the evidence and re-reads — deeper, slower.',
};
const LABELS = { quick: 'Quick', auto: 'Adaptive', deep: 'Deep research' };
let mode = 'auto';

export function initResearch() {
  const saved = store.get('retrievalMode', 'auto');
  mode = Object.hasOwn(MODES, saved) ? saved : 'auto';
  const buttons = [...document.querySelectorAll('[data-mode]')];
  const sync = () => {
    for (const b of buttons) b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
    document.getElementById('modeHint').textContent = MODES[mode];
  };
  for (const b of buttons) b.addEventListener('click', () => {
    mode = b.dataset.mode;
    store.set('retrievalMode', mode);
    sync();
  });
  const scope = document.getElementById('searchScope');
  const savedScope = store.get('retrievalScope', '');
  scope.value = ['', 'notes', 'pyq'].includes(savedScope) ? savedScope : '';
  scope.addEventListener('change', () => store.set('retrievalScope', scope.value));
  sync();
}

export function retrievalOptions() {
  return { mode, kind: document.getElementById('searchScope').value || null };
}

export function modeLabel(m) { return LABELS[m] || 'Adaptive'; }

export function scopeLabel(kind) {
  return kind === 'notes' ? 'Notes' : kind === 'pyq' ? 'PYQ' : 'Notes + PYQ';
}

/** While retrieval runs, the evidence line is a single status line. */
export function progressView(message = 'Searching your notes…') {
  return el('div', { class: 'evidence-line live', role: 'status' },
    el('span', { class: 'pulse', 'aria-hidden': 'true' }),
    el('span', { class: 'progress-message', text: message }));
}

/* Retrieval-match grades. This grades how well the retrieved passages
   match the question — it is NOT a judgement of the answer's correctness,
   and the label always says so ("Match:", never "Answer:"). */
export const EVIDENCE = {
  RELEVANT: ['Match: Strong', 'The checked passages support this question well. A match grade is about retrieval, not a guarantee the answer is right.'],
  AMBIGUOUS: ['Match: Partial', 'The checked passages only partly cover the question. Some parts may not be covered by your notes.'],
  IRRELEVANT: ['Match: Weak', 'The checked passages did not support the question, even after refinement. Try a chapter name or a more specific concept.'],
  EMPTY: ['No matches', 'No passages were found. Try a broader concept, a different source scope, or check that your PDFs are indexed.'],
  UNASSESSED: ['Not assessed', 'The match has not been verified. Without a configured LLM, search uses domain expansion and keyword reranking only.'],
};

export function gradeInfo(ctx) {
  const label = ctx?.evidence?.label || ((ctx?.passages?.length || ctx?.pyq?.length) ? 'UNASSESSED' : 'EMPTY');
  const [text, caveat] = EVIDENCE[label] || EVIDENCE.UNASSESSED;
  return { label, text, caveat };
}

function openedCount(ctx) {
  const m = store.get('opened', {});
  if (!m || typeof m !== 'object') return { k: 0, n: 0 };
  const all = [...(ctx.passages || []), ...(ctx.pyq || [])];
  const k = all.filter((p) => m[`${p.file}#p${p.page}`]).length;
  return { k, n: all.length };
}

/**
 * The completed evidence line: thumbnail stack · cited counts · match
 * grade · checked progress. It is the tap target for the sources drawer.
 * Counts are CITED counts (from the answer's own citation pills) whenever
 * a citeCtx is supplied — never inflated with merely-retrieved items.
 */
export function evidenceLine(ctx, citeCtx = null) {
  const cited = citeCtx ? citeCtx.list.filter((e) => e.used) : null;
  const pc = cited ? cited.filter((e) => !e.isPyq).length : (ctx.passages || []).length;
  const qc = cited ? cited.filter((e) => e.isPyq).length : (ctx.pyq || []).length;
  const retrieved = (ctx.passages || []).length + (ctx.pyq || []).length;
  const parts = [];
  if (cited && pc + qc === 0 && retrieved > 0) {
    parts.push(`${retrieved} retrieved · none cited`);
  } else {
    if (pc) parts.push(`${pc} passage${pc === 1 ? '' : 's'}`);
    if (qc) parts.push(`${qc} PYQ`);
    if (!pc && !qc) parts.push('no sources');
  }
  const grade = gradeInfo(ctx);
  const { k, n } = openedCount(ctx);

  const line = el('button', { class: 'evidence-line done', type: 'button',
    'aria-label': 'Open the sources drawer',
    onclick: () => window.dispatchEvent(new CustomEvent('open-citations',
      { detail: { ctx, citeCtx } })) });
  const thumbs = el('span', { class: 'ev-thumbs', 'aria-hidden': 'true' });
  for (const d of (ctx.diagrams || []).slice(0, 3)) {
    const img = el('img', { src: d.url, alt: '', loading: 'lazy' });
    img.addEventListener('error', () => img.remove());
    thumbs.append(img);
  }
  if (thumbs.childNodes.length) line.append(thumbs);
  line.append(el('span', { class: 'ev-counts', text: parts.join(' · ') }));
  line.append(el('span', { class: `ev-grade g-${grade.label.toLowerCase()}`, text: grade.text }));
  if (n > 0) line.append(el('span', { class: 'ev-checked', text: `✓ ${k} of ${n} checked` }));
  line.append(iconEl('chevR'));
  return line;
}
