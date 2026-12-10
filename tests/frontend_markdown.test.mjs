// Maths-protection pipeline tests: node --test tests/frontend_markdown.test.mjs
// markdown.js expects a browser-ish global; give it an empty window and the
// real vendored marked build, exactly as the page loads it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

globalThis.window = {};
const require = createRequire(import.meta.url);
window.marked = require('../jeeguru/static/vendor/marked.min.js');

const { mdToHtml, extractMath } = await import('../jeeguru/static/js/markdown.js');

test('bracket delimiters survive marked verbatim', () => {
  const html = mdToHtml(String.raw`Inline \(E = mc^2\) and display \[\int_0^1 x^2 \, dx = \frac{1}{3}\]`);
  assert.ok(html.includes(String.raw`\(E = mc^2\)`), html);
  assert.ok(html.includes(String.raw`\[\int_0^1 x^2 \, dx = \frac{1}{3}\]`), html);
});

test('aligned row breaks are not collapsed by markdown', () => {
  const html = mdToHtml(String.raw`$$\begin{aligned} a &= b \\ &= c \end{aligned}$$`);
  // (in the raw HTML string the & is escaped as &amp; — the browser parses
  // it back to &= before KaTeX ever sees the text node)
  assert.ok(html.includes(String.raw`\begin{aligned} a &amp;= b \\ &amp;= c \end{aligned}`), html);
});

test('underscores in separate spans never pair into <em>', () => {
  const html = mdToHtml('Sequence $a_1$ and $a_2$ with $u_n$ and $u_{n+1}$ terms.');
  assert.ok(!html.includes('<em>'), html);
  assert.ok(html.includes('$a_1$') && html.includes('$u_{n+1}$'), html);
});

test('currency dollars stay literal', () => {
  const html = mdToHtml('It costs $5 and the other costs $10 today.');
  assert.ok(html.includes('$5 and the other costs $10'), html);
});

test('code fences and code spans are never treated as maths', () => {
  const html = mdToHtml('Literal `$\\alpha$` inline.\n\n```\n$not_math = x_1 + x_2$\n```');
  assert.ok(html.includes('<code>$\\alpha$</code>'), html);
  assert.ok(html.includes('$not_math = x_1 + x_2$'), html);
});

test('structurally invalid maths degrades to a code span, not raw TeX', () => {
  const html = mdToHtml(String.raw`Broken $\frac{1$ here.`);
  assert.ok(html.includes('<code>'), html);
  assert.ok(!html.includes(String.raw`$\frac{1$`), html);
});

test('extractMath lifts spans and leaves placeholders', () => {
  const { text, maths } = extractMath(String.raw`a $x^2$ b $$y^2$$ c`);
  assert.equal(maths.length, 2);
  assert.equal(maths[0].display, false);
  assert.equal(maths[1].display, true);
  assert.ok(!text.includes('$'), text);
});
