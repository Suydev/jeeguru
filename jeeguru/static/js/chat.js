/* ==========================================================================
   chat.js — ask/stream/finalize pipeline, persistence, scroll management.
   The thread is a document, not a chat log: each question is a header,
   each answer a flat block under an evidence line (spec §3).
   ========================================================================== */

import { sseChat } from './api.js';
import { archiveChat } from './history.js';
import { el, iconEl, copyText } from './ui.js';
import { renderRich, mdToHtml, sanitize, enhance, renderMath, makeCiteCtx } from './markdown.js';
import { toast } from './toasts.js';
import { store } from './store.js';
import { retrievalOptions, progressView, evidenceLine, modeLabel, scopeLabel } from './research.js';
import {
  showPage, saveToDeck, markOpenedCitations, figureCard, buildPyqCard,
  pyqTag, toggleListen, stopListen,
} from './panels.js';

const $ = (id) => document.getElementById(id);
const log = $('log');
const qBox = $('q');

const welcomeTpl = document.getElementById('welcome'); // detached on first ask, reused on "New chat"

let chatState = 'idle';
let controller = null;
let thread = null;
let lastQuestion = '';

/** Id of the Past-chats archive entry this conversation belongs to
    (set when restored from the archive, or after its first archive). */
let currentChatId = null;

/** Completed user/assistant pairs, sent to the LLM as context. */
let history = [];
/** Persisted entries: user {role, content, mode, kind} ·
    assistant {role, content, q, ctx, note, variants[], vi} */
let msgs = [];

let stick = true; // follow the stream unless the user scrolls up

/* ==========================================================================
   state + shell helpers
   ========================================================================== */

function setState(s) {
  chatState = s;
  const busy = s !== 'idle';
  $('sendLabel').textContent = busy ? 'Stop' : 'Ask';
  $('icSend').hidden = busy;
  $('icStop').hidden = !busy;
  $('sendBtn').classList.toggle('stop', busy);
  $('sendBtn').setAttribute('aria-label', busy ? 'Stop generating' : 'Ask');
  $('btnNewChat').disabled = busy;
  $('searchScope').disabled = busy;
  for (const b of document.querySelectorAll('[data-mode]')) b.disabled = busy;
}

function ensureThread() {
  if (!thread) {
    welcomeTpl?.remove();
    thread = el('div', { class: 'thread' });
    log.append(thread);
  }
  return thread;
}

function showWelcome() {
  thread?.remove();
  thread = null;
  if (welcomeTpl) log.prepend(welcomeTpl);
  stick = true;
  log.scrollTo({ top: 0, behavior: 'instant' });
}

function autoScroll() {
  if (stick) log.scrollTo({ top: log.scrollHeight, behavior: 'instant' });
}

/* ==========================================================================
   question header (§3.1) — replaces the user bubble
   ========================================================================== */

const MATHY_RE = /\$[^$\n]*?(\\[a-zA-Z]|\^|_|\{)[^$\n]*?\$|\\\(|\\\[/;

function userMsg(text, meta = {}) {
  const eyebrow = `YOU ASKED · ${modeLabel(meta.mode).toUpperCase()} · ${scopeLabel(meta.kind).toUpperCase()}`;
  const qText = el('div', { class: 'q-text', text });
  if (MATHY_RE.test(text)) renderMath(qText);
  const header = el('article', { class: 'msg user qmsg' },
    el('div', { class: 'q-eyebrow', text: eyebrow }),
    qText,
    el('div', { class: 'q-actions' },
      el('button', { type: 'button', onclick: () => editQuestion(header) }, iconEl('refresh'), 'Edit'),
      el('button', { type: 'button', onclick: async (e) => {
        const ok = await copyText(text);
        e.currentTarget.classList.toggle('done', ok);
      } }, iconEl('copy'), 'Copy'),
    ),
  );
  header.dataset.q = text;
  header.dataset.modeLabel = `${modeLabel(meta.mode)} · ${scopeLabel(meta.kind)}`;
  requestAnimationFrame(() => {
    // clamp long questions to 3 lines with a "Show full question" toggle
    const lh = parseFloat(getComputedStyle(qText).lineHeight) || 27;
    if (qText.scrollHeight > lh * 3 + 4) {
      qText.classList.add('clamped');
      const toggle = el('button', { class: 'q-more', type: 'button', text: 'Show full question',
        onclick: () => {
          const open = qText.classList.toggle('open');
          toggle.textContent = open ? 'Show less' : 'Show full question';
        } });
      header.insertBefore(toggle, header.querySelector('.q-actions'));
    }
  });
  return header;
}

/** Edit = put the question back in the composer and fork the thread here. */
function editQuestion(header) {
  if (chatState !== 'idle' || !thread) return;
  const headers = [...thread.querySelectorAll('.qmsg')];
  const hi = headers.indexOf(header);
  let count = -1;
  let mi = -1;
  msgs.forEach((m, i) => { if (m.role === 'user') { count += 1; if (count === hi) mi = i; } });
  if (mi < 0) return;
  const text = msgs[mi].content;
  msgs = msgs.slice(0, mi);
  let node = header;
  const kill = [];
  while (node) { kill.push(node); node = node.nextElementSibling; }
  for (const n of kill) n.remove();
  rebuildHistory();
  lastQuestion = [...msgs].reverse().find((m) => m.role === 'user')?.content || '';
  persist();
  qBox.value = text;
  resizeBox();
  qBox.focus();
}

function rebuildHistory() {
  history = [];
  let pending = null;
  for (const m of msgs) {
    if (m.role === 'user') pending = m.content;
    else if (m.role === 'assistant' && m.content && pending != null) {
      history.push({ role: 'user', content: pending }, { role: 'assistant', content: m.content });
      pending = null;
    }
  }
}

/* ==========================================================================
   assistant article: evidence slot · flat answer · extras · actions
   ========================================================================== */

function assistantShell() {
  const bubble = el('div', { class: 'bubble md' });
  const msg = el('article', { class: 'msg assistant' },
    el('div', { class: 'ev-slot' }),
    bubble,
    el('div', { class: 'extras' }),
    el('div', { class: 'acts-slot' }),
  );
  return { msg, bubble };
}

function skeletonInto(bubble) {
  bubble.replaceChildren(
    el('div', { class: 'retrieve-skel', 'aria-label': 'Retrieving from notes' },
      el('div', { class: 'skel' }), el('div', { class: 'skel' }), el('div', { class: 'skel' })),
  );
}

function thinkingInto(bubble) {
  bubble.replaceChildren(
    el('div', { class: 'thinking' },
      el('i'), el('i'), el('i'), el('span', { text: ' writing the answer from your notes…' })),
  );
}

/** Extras under the answer: diagram gallery, PYQ practice cards, and up
    to three corpus-derived "Related" rows (never generic suggestions). */
function buildExtras(entry) {
  const wrap = el('div', { class: 'extras' });
  const ctx = entry.ctx;
  if (!ctx) return wrap;
  if ((ctx.diagrams || []).length) {
    const gal = el('div', { class: 'gal' });
    for (const d of ctx.diagrams) gal.append(figureCard(d));
    wrap.append(gal);
  }
  let firstCard = null;
  for (const p of (ctx.pyq || []).slice(0, 2)) {
    const dg = (ctx.diagrams || []).find((d) => d.file === p.file && Number(d.page) === Number(p.page));
    const hint = (ctx.passages?.[0]?.text || '').split(/(?<=[.!?])\s/)[0].slice(0, 200);
    const card = buildPyqCard(p, { diagram: dg || null, hintText: hint });
    if (!firstCard) firstCard = card;
    wrap.append(card);
  }
  if (entry.content) {
    const rows = [];
    if ((ctx.pyq || []).length) {
      rows.push({
        label: `Practise: the ${pyqTag(ctx.pyq[0].file).tag} PYQ on this`,
        run: () => firstCard?.scrollIntoView({ behavior: 'smooth', block: 'center' }),
      });
    }
    const dg = (ctx.diagrams || [])[0];
    if (dg) rows.push({ label: `See the figure — ${dg.file} · p.${dg.page}`, run: () => showPage(dg.file, dg.page) });
    const topics = [...new Set((ctx.passages || []).map((p) => p.topic).filter(Boolean))];
    if (topics.length > 1) {
      rows.push({ label: `Compare with ${topics[1]} from your notes`, run: () => ask(`Compare this with ${topics[1]} from my notes`) });
    }
    if (rows.length) {
      const rel = el('div', { class: 'related' },
        el('div', { class: 'related-head' },
          el('span', { text: 'Related' }),
          el('button', { class: 'related-x', type: 'button', 'aria-label': 'Dismiss related',
            onclick: () => rel.remove() }, iconEl('x'))));
      for (const r of rows.slice(0, 3)) {
        rel.append(el('button', { class: 'related-row', type: 'button', onclick: r.run },
          el('span', { text: r.label }), iconEl('chevR')));
      }
      wrap.append(rel);
    }
  }
  return wrap;
}

function pager(entry, article) {
  const n = entry.variants?.length || 0;
  if (n < 2) return null;
  const label = el('span', { class: 'pager-n', text: `${entry.vi + 1} / ${n}` });
  return el('span', { class: 'pager' },
    el('button', { type: 'button', 'aria-label': 'Previous version',
      onclick: () => showVariant(entry, article, entry.vi - 1) }, iconEl('chevL')),
    label,
    el('button', { type: 'button', 'aria-label': 'Next version',
      onclick: () => showVariant(entry, article, entry.vi + 1) }, iconEl('chevR')));
}

function buildActs(entry, article) {
  const acts = el('div', { class: 'acts' });
  if (!entry.content) {
    acts.append(el('button', { type: 'button',
      onclick: () => regenerate(entry, article) }, iconEl('refresh'), 'Retry'));
    return acts;
  }
  acts.append(copyAction(entry.content));
  if (store.get('voice', true) !== false) {
    const btn = el('button', { class: 'listen-btn', type: 'button' }, iconEl('volume'), 'Listen');
    btn.addEventListener('click', () => toggleListen(btn, entry.content));
    acts.append(btn);
  }
  if (entry.ctx) {
    acts.append(deckAction(entry.q || entry.content, entry.content, entry.ctx));
    const open = openPageAction(entry.ctx);
    if (open) acts.append(open);
  }
  if ((entry.note || '').startsWith('Stopped')) {
    acts.append(el('button', { type: 'button',
      onclick: () => ask('Continue the previous answer from where it stopped.') },
      iconEl('chevR'), 'Continue'));
  }
  acts.append(el('button', { type: 'button',
    onclick: () => regenerate(entry, article) }, iconEl('refresh'), 'Regenerate'));
  const pg = pager(entry, article);
  if (pg) acts.append(pg);
  return acts;
}

/** Render (or re-render, for a variant switch) an assistant article. */
function renderAssistantBody(article, entry) {
  const bubble = article.querySelector('.bubble');
  const evSlot = article.querySelector('.ev-slot');
  const extrasSlot = article.querySelector('.extras');
  const actsSlot = article.querySelector('.acts-slot');
  // the cited/retrieved split only exists when an answer cited something;
  // a retrieval-only exchange presents all its passages as the sources
  const citeCtx = entry.ctx && entry.content ? makeCiteCtx(entry.ctx) : null;
  bubble.replaceChildren();
  if (entry.content) {
    try {
      renderRich(bubble, entry.content, citeCtx);
    } catch (e) {
      console.warn('[chat] answer render failed — showing plain text:', e);
      bubble.append(el('p', { text: entry.content }));
    }
  } else {
    bubble.append(el('p', { class: 'small', text: entry.note || 'Retrieved sources are available below.' }));
    if (entry.noteKind === 'no_llm') {
      bubble.append(el('button', { class: 'source-chip', type: 'button',
        onclick: () => $('btnSettings').click() }, iconEl('gear'), 'Open settings'));
    }
  }
  if (entry.content && entry.note) {
    bubble.append(el('p', { class: 'small stopped-note', text: entry.note }));
  }
  evSlot.replaceChildren(entry.ctx ? evidenceLine(entry.ctx, citeCtx) : document.createTextNode(''));
  extrasSlot.replaceWith(buildExtras(entry));
  actsSlot.replaceChildren(buildActs(entry, article));
  markOpenedCitations(article);
}

function showVariant(entry, article, idx) {
  const n = entry.variants?.length || 0;
  if (!n) return;
  entry.vi = Math.max(0, Math.min(n - 1, idx));
  const v = entry.variants[entry.vi];
  entry.content = v.content;
  entry.ctx = v.ctx;
  entry.note = v.note;
  entry.noteKind = v.noteKind || null;
  renderAssistantBody(article, entry);
  rebuildHistory();
  persist();
}

/* ==========================================================================
   answer actions
   ========================================================================== */

function copyAction(answer) {
  return el('button', { type: 'button', onclick: async (e) => {
    const ok = await copyText(answer);
    const btn = e.currentTarget;
    btn.classList.toggle('done', ok);
    btn.replaceChildren(iconEl(ok ? 'check' : 'copy'), document.createTextNode(ok ? 'Copied' : 'Copy'));
    setTimeout(() => {
      btn.classList.remove('done');
      btn.replaceChildren(iconEl('copy'), document.createTextNode('Copy'));
    }, 1500);
  } }, iconEl('copy'), 'Copy');
}

function deckAction(q, a, ctx) {
  const d = (ctx.diagrams || [])[0];
  return el('button', { type: 'button',
    onclick: (e) => { saveToDeck(q, a, d?.file ?? null, d?.page ?? null, d?.path ?? null, d?.topic ?? null); e.currentTarget.classList.add('done'); } },
    iconEl('deck'), 'Save to Deck');
}

function openPageAction(ctx) {
  const d = (ctx.diagrams || [])[0];
  if (!d) return null;
  return el('button', { type: 'button', onclick: () => showPage(d.file, d.page) },
    iconEl('doc'), `Open p.${d.page}`);
}

/* ==========================================================================
   the ask / stream pipeline
   ========================================================================== */

let paintQueued = false;
let lastPaint = 0;
let active = null; // session

function paint() {
  if (!active) return;
  const { bubble, answer, citeCtx } = active;
  if (answer) {
    try {
      bubble.innerHTML = sanitize(mdToHtml(answer));
      enhance(bubble, citeCtx || undefined);
      renderMath(bubble);
      bubble.append(el('span', { class: 'caret', 'aria-hidden': 'true' }));
    } catch { /* a bad chunk must never kill the stream */ }
  }
  autoScroll();
}

function queuePaint() {
  if (paintQueued) return;
  paintQueued = true;
  requestAnimationFrame(() => {
    paintQueued = false;
    const now = performance.now();
    if (now - lastPaint < 50) { setTimeout(queuePaint, 55); return; }
    lastPaint = now;
    paint();
  });
}

async function runStream(question, reuse = null) {
  let msg;
  let bubble;
  if (reuse) {
    msg = reuse.article;
    bubble = msg.querySelector('.bubble');
    msg.querySelector('.ev-slot').replaceChildren();
    msg.querySelector('.extras').replaceChildren();
    msg.querySelector('.acts-slot').replaceChildren();
  } else {
    ({ msg, bubble } = assistantShell());
    ensureThread().append(msg);
  }
  skeletonInto(bubble);
  const progress = progressView();
  msg.querySelector('.ev-slot').append(progress);
  autoScroll();

  const session = {
    bubble, msg, answer: '', ctx: null, citeCtx: null, question,
    entry: reuse?.entry || null, isRegen: !!reuse, note: null, noteKind: null,
  };
  active = session;
  controller = new AbortController();
  setState('retrieving');

  const finalize = (stopped = false) => {
    if (active !== session) return;
    const { answer, ctx, question: q } = session;
    let noteText = session.note?.textContent || '';
    if (stopped && answer) noteText = 'Stopped — partial answer kept.';
    if (stopped && !answer && !noteText) noteText = 'Stopped before any tokens arrived.';
    const variant = {
      content: answer,
      ctx: ctx ? trimCtx(ctx) : null,
      note: noteText,
      noteKind: session.noteKind,
    };
    if (!session.entry) {
      session.entry = { role: 'assistant', content: '', q, ctx: null, note: '', noteKind: null, variants: [], vi: 0 };
      msgs.push(session.entry);
    }
    session.entry.variants.push(variant);
    session.entry.vi = session.entry.variants.length - 1;
    session.entry.content = variant.content;
    session.entry.ctx = variant.ctx;
    session.entry.note = variant.note;
    session.entry.noteKind = variant.noteKind;
    renderAssistantBody(msg, session.entry);
    if (answer) {
      if (session.isRegen) rebuildHistory();
      else {
        history.push({ role: 'user', content: q });
        history.push({ role: 'assistant', content: answer });
      }
    }
    persist();
    active = null;
    controller = null;
    setState('idle');
    autoScroll();
  };

  try {
    await sseChat({
      question,
      history,
      ...retrievalOptions(),
      signal: controller.signal,
      onEvent(ev, data) {
        if (active !== session) return;
        if (ev === 'status') {
          const m = progress.querySelector('.progress-message');
          if (m) m.textContent = data.message || 'Searching your notes…';
          autoScroll();
        } else if (ev === 'context') {
          session.ctx = data;
          session.citeCtx = makeCiteCtx(data);
          const n = (data.passages || []).length;
          const pq = (data.pyq || []).length;
          const m = progress.querySelector('.progress-message');
          if (m) m.textContent = `Reading ${n} passage${n === 1 ? '' : 's'}${pq ? ` · ${pq} PYQ` : ''} from your notes…`;
          setState('thinking');
          thinkingInto(bubble);
        } else if (ev === 'delta') {
          setState('streaming');
          if (!session.answer) {
            const m = progress.querySelector('.progress-message');
            if (m) m.textContent = 'Writing the answer from your notes…';
          }
          session.answer += data.t || '';
          queuePaint();
        } else if (ev === 'no_llm' || ev === 'error') {
          session.noteKind = ev === 'no_llm' ? 'no_llm' : 'error';
          session.note = el('div', { class: 'ctx' },
            el('span', { class: 'small', text: data.message || 'Something went wrong.' }));
          bubble.replaceChildren(session.note.cloneNode(true));
        } else if (ev === 'done') {
          finalize(false);
        }
      },
    });
    if (active === session) finalize(false); // stream closed without a done event
  } catch (e) {
    if (active !== session) return;
    if (e.name === 'AbortError') {
      finalize(true); // keep partial content and evidence
    } else {
      session.note = el('p', { class: 'small', text: `Connection error: ${e.message}. Please try again.` });
      session.noteKind = 'error';
      finalize(false);
    }
  }
}

function trimCtx(ctx) {
  return {
    method: ctx.method,
    mode: ctx.mode,
    kind: ctx.kind,
    loops: ctx.loops,
    elapsed_ms: ctx.elapsed_ms,
    evidence: ctx.evidence,
    warning: ctx.warning,
    query_variants: (ctx.query_variants || []).slice(0, 24),
    trace: (ctx.trace || []).slice(0, 3),
    passages: (ctx.passages || []).slice(0, 12).map((p) => ({
      file: p.file, page: p.page, topic: p.topic, text: (p.text || '').slice(0, 650),
    })),
    pyq: (ctx.pyq || []).slice(0, 6).map((p) => ({
      file: p.file, page: p.page, topic: p.topic, subject: p.subject,
      text: (p.text || '').slice(0, 6000),
    })),
    diagrams: (ctx.diagrams || []).slice(0, 6).map((d) => ({
      url: d.url, path: d.path, file: d.file, page: d.page, topic: d.topic,
      caption: (d.caption || '').slice(0, 120),
    })),
  };
}

export function ask(text) {
  const t = (text ?? '').trim();
  if (!t || chatState !== 'idle') return;
  stick = true;
  const meta = retrievalOptions();
  ensureThread().append(userMsg(t, meta));
  msgs.push({ role: 'user', content: t, mode: meta.mode, kind: meta.kind });
  lastQuestion = t;
  persist();
  autoScroll();
  clearTimeout(draftTimer);
  store.del('draft');
  qBox.value = '';
  resizeBox();
  runStream(t);
}

/** Regenerate appends a variant — the previous answer is never destroyed. */
export function regenerate(entry = null, article = null) {
  if (chatState !== 'idle') return;
  if (!entry) {
    entry = [...msgs].reverse().find((m) => m.role === 'assistant');
    article = [...ensureThread().children].reverse().find((c) => c.classList.contains('assistant'));
  }
  if (!entry || !article) return;
  const q = entry.q || lastQuestion;
  if (!q) return;
  runStream(q, { entry, article });
}

export function stopGeneration() {
  if (controller) controller.abort();
}

/** Archive the current conversation into Past chats (no-op when empty).
    Re-archiving a restored chat updates its entry in place. */
export function archiveCurrentChat() {
  if (!msgs.length) return;
  const entry = archiveChat(store, { id: currentChatId, msgs: snapshotMsgs() });
  if (entry) currentChatId = entry.id;
}

export function newChat() {
  if (chatState !== 'idle') return;
  stopListen();
  const had = msgs.length > 0;
  archiveCurrentChat();
  currentChatId = null;
  history = [];
  msgs = [];
  lastQuestion = '';
  clearTimeout(draftTimer);
  store.del('draft');
  qBox.value = '';
  resizeBox();
  persist();
  showWelcome();
  qBox.focus();
  if (had) {
    toast('Saved to Past chats', { type: 'ok' });
  }
}

/* ==========================================================================
   persistence + restore
   ========================================================================== */

/** The persisted shape of the current conversation — the same objects
    the boot restore renders, and what Past chats archives verbatim. */
function snapshotMsgs() {
  return msgs.slice(-30).map((m) => (m.role === 'user'
    ? { role: 'user', content: m.content, mode: m.mode, kind: m.kind }
    : {
      role: 'assistant', content: m.content, q: m.q, ctx: m.ctx, note: m.note,
      noteKind: m.noteKind || null, variants: m.variants || [], vi: m.vi || 0,
    }));
}

function persist() {
  store.set('chat', snapshotMsgs());
}

function renderRestored(m) {
  ensureThread();
  if (m.role === 'user') {
    thread.append(userMsg(m.content, m));
    return;
  }
  const entry = {
    role: 'assistant', content: m.content || '', q: m.q || '', ctx: m.ctx || null,
    note: m.note || '', noteKind: m.noteKind || null,
    variants: Array.isArray(m.variants) ? m.variants : [],
    vi: m.vi || 0,
  };
  if (!entry.variants.length && entry.content) {
    entry.variants = [{ content: entry.content, ctx: entry.ctx, note: entry.note, noteKind: entry.noteKind }];
    entry.vi = 0;
  }
  const { msg } = assistantShell();
  thread.append(msg);
  renderAssistantBody(msg, entry);
  // swap the freshly built entry into msgs in place of the raw record
  const i = msgs.indexOf(m);
  if (i >= 0) msgs[i] = entry;
}

export function restore(snapshot = store.get('chat', [])) {
  if (chatState !== 'idle') return;
  const src = Array.isArray(snapshot) ? snapshot : [];
  showWelcome();
  msgs = [];
  history = [];
  if (!src.length) return;
  ensureThread();
  let dropped = 0;
  for (const m of src) {
    try {
      if (!m || (m.role !== 'user' && m.role !== 'assistant')
        || typeof m.content !== 'string') { dropped += 1; continue; }
      msgs.push(m);
      renderRestored(m); // one poisoned entry must not kill the rest or the boot
    } catch (e) {
      dropped += 1;
      console.warn('[chat] dropped unrenderable saved message:', e);
    }
  }
  rebuildHistory();
  lastQuestion = [...msgs].reverse().find((m) => m.role === 'user')?.content || '';
  persist(); // persist cleaned history, including an Undo snapshot
  log.scrollTo({ top: log.scrollHeight, behavior: 'instant' });
}

/** Restore an archived conversation from Past chats, through the same
    render path as the boot restore. The conversation being replaced is
    archived first, so switching chats never loses one. */
export function restoreChat(entry) {
  if (chatState !== 'idle' || !entry || !Array.isArray(entry.msgs)) return;
  archiveCurrentChat();
  currentChatId = entry.id;
  restore(entry.msgs);
}

/* ==========================================================================
   sticky mini-question bar (§3.2)
   ========================================================================== */

function updateMinibar() {
  const bar = $('minibar');
  if (!thread) { bar.hidden = true; return; }
  let cur = null;
  for (const h of thread.querySelectorAll('.qmsg')) {
    if (h.getBoundingClientRect().top < 60) cur = h;
    else break;
  }
  if (cur) {
    const ans = cur.nextElementSibling;
    if (ans && ans.getBoundingClientRect().bottom < 60) cur = null;
  }
  if (!cur) { bar.hidden = true; return; }
  bar.querySelector('.mb-q').textContent = cur.dataset.q || '';
  bar.querySelector('.mb-chip').textContent = cur.dataset.modeLabel || '';
  bar.hidden = false;
}

/* ==========================================================================
   composer + scroll wiring
   ========================================================================== */

function resizeBox() {
  qBox.style.height = 'auto';
  qBox.style.height = Math.min(qBox.scrollHeight, 180) + 'px';
}

let draftTimer = null;
function saveDraft() {
  clearTimeout(draftTimer);
  draftTimer = setTimeout(() => store.set('draft', qBox.value), 300);
}

export function initChat() {
  setState('idle');

  $('sendBtn').addEventListener('click', () => {
    if (chatState === 'idle') ask(qBox.value); else stopGeneration();
  });
  qBox.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      if (chatState === 'idle') ask(qBox.value);
    }
  });
  qBox.addEventListener('input', () => { resizeBox(); saveDraft(); });
  qBox.value = store.get('draft', '') || '';
  resizeBox();

  // Past chats: archive on unload (when idle — a mid-stream unload keeps
  // only completed exchanges), and restore on the drawer's event.
  window.addEventListener('beforeunload', () => {
    if (chatState === 'idle') archiveCurrentChat();
  });
  window.addEventListener('restore-chat', (e) => restoreChat(e.detail));

  log.addEventListener('scroll', () => {
    const gap = log.scrollHeight - log.scrollTop - log.clientHeight;
    stick = gap < 100;
    $('scrollDown').hidden = stick;
    updateMinibar();
  }, { passive: true });
  $('scrollDown').addEventListener('click', () => {
    log.scrollTo({ top: log.scrollHeight, behavior: 'smooth' });
  });

  restore();
}
