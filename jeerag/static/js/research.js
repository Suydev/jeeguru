/* Retrieval controls and evidence inspection. All corpus/model text is textContent. */
import { el, iconEl } from './ui.js';
import { store } from './store.js';
import { showPage } from './panels.js';

const MODES = {
  quick: 'Keyword search with domain synonyms. No LLM calls during retrieval.',
  auto: 'Adapts the search strategy to your question.',
  deep: 'Expands, fuses, reranks and checks evidence. More LLM calls; may take longer.',
};
const LABELS = { quick: 'Quick search', auto: 'Adaptive search', deep: 'Deep research' };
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

export function progressView(message = 'Preparing your evidence search') {
  return el('div', { class: 'research-progress', role: 'status' },
    el('span', { class: 'pulse', 'aria-hidden': 'true' }),
    el('div', {}, el('strong', { text: 'Research in progress' }),
      el('span', { class: 'progress-message', text: message })));
}

const EVIDENCE = {
  RELEVANT: ['Relevant evidence found', 'The model found supporting material in the checked passages. This is a relevance check, not a guarantee that the answer is correct.'],
  AMBIGUOUS: ['Partial evidence', 'The checked passages are only partially relevant. Some parts of your question may not be covered.'],
  IRRELEVANT: ['Weak evidence', 'The checked passages did not support the question, even after refinement. Try a chapter name or a more specific concept.'],
  EMPTY: ['No matches', 'No passages were found. Try a broader concept, a different source scope, or check that your PDFs are indexed.'],
  UNASSESSED: ['Not assessed', 'Relevance has not been verified. Without a configured LLM, deep search uses domain expansion and keyword reranking only.'],
};

export function evidenceDetails(ctx, open = false) {
  const ps = ctx.passages || [];
  const pyq = ctx.pyq || [];
  const label = ctx.evidence?.label || (ps.length ? 'UNASSESSED' : 'EMPTY');
  const [badge, caveat] = EVIDENCE[label] || EVIDENCE.UNASSESSED;
  const variants = ctx.query_variants || [];
  const metrics = [`${ps.length} passages`, `${variants.length || 1} queries`];
  if (Number.isFinite(ctx.elapsed_ms)) metrics.push(`${(ctx.elapsed_ms / 1000).toFixed(1)}s`);
  const det = el('details', { class: 'evidence-panel', open },
    el('summary', {},
      el('span', { class: 'evidence-title' }, iconEl('search'), LABELS[ctx.mode] || 'Retrieval evidence'),
      el('span', { class: 'evidence-metrics', text: metrics.join(' · ') }),
      el('span', { class: `evidence-badge ${['EMPTY', 'IRRELEVANT', 'AMBIGUOUS'].includes(label) ? 'limited' : ''}`, text: badge })));
  const body = el('div', { class: 'evidence-body' },
    el('p', { class: 'evidence-caveat', text: ctx.warning || caveat }));
  if (variants.length) {
    body.append(el('h3', { text: 'Queries explored' }),
      el('div', { class: 'query-list' }, variants.slice(0, 24).map(q => el('span', { class: 'query-token', text: q }))));
  }
  if (ctx.trace?.length) {
    body.append(el('h3', { text: 'Evidence checks' }),
      el('ol', { class: 'research-rounds' }, ctx.trace.map(t => el('li', {
        text: `Round ${t.loop} · ${t.n_passages} passages · ${EVIDENCE[t.crag?.label]?.[0] || 'Not assessed'} · ${t.elapsed}s`,
      }))));
  }
  body.append(el('h3', { text: 'Source excerpts · open to verify the scan' }));
  if (!ps.length && !pyq.length) body.append(el('p', { class: 'evidence-empty', text: EVIDENCE.EMPTY[1] }));
  const sources = el('div', { class: 'evidence-sources' });
  for (const p of [...ps, ...pyq].slice(0, 18)) {
    const grade = (ctx.evidence?.grades || []).find(g => g.file === p.file && g.page === p.page);
    sources.append(el('button', { class: 'evidence-source', type: 'button', onclick: () => showPage(p.file, p.page) },
      el('strong', { text: `${p.file} · p.${p.page}` }),
      el('p', { text: (p.text || '').slice(0, 400) }),
      el('small', { text: grade ? (EVIDENCE[grade.label]?.[0] || 'Not assessed') : (p.topic || 'Open original scan ↗') })));
  }
  body.append(sources);
  det.append(body);
  return det;
}
