# UI polish pass (safe surface only)

Scope: surfaces no other live lane owns. The chat shell, sources, walk, drill,
stats, deck and auth routing all have active lanes, so they were left alone.
This round touched only the public landing page and the visual layer of the
auth card. No logic, routes, API calls or test ids were changed.

## Changes

### `web/src/pages/landing/LandingPage.tsx`
- Header, main and footer now share one centred 800px column (DESIGN-DIRECTION §2),
  with 16px/24px padding on mobile/desktop. Before, the header ran edge to edge while
  the content sat in a 768px column.
- The logo is now a real home link with a focus-visible ring.
- Headline: `text-balance`, capped at 22ch, 36px from `sm` up. The phrase "the evidence on
  every answer" gets a highlighter-stroke mark in the one accent (`--highlight` at 38%),
  in keeping with the ink/paper/highlighter world. This is not a decorative gradient fill.
- Eyebrow uses the spec's 0.08em tracking and `--text-2`, so informational text is
  never in the faint colour.
- "Card soup" removed (§11 rule 14): the three feature cards are now a ruled,
  numbered `<ol>` with `01/02/03` mono numerals in the accent and real `<h2>`
  headings, which gives a better heading outline.
- More vertical breathing room (py-16/20, gap-12). No entrance animation was added,
  because motion tokens are for state feedback only.

### `web/src/pages/auth/AuthLayout.tsx`
- Title gets `text-balance` and slight negative tracking; the description gets `text-pretty`
  so the long signup copy wraps without orphans. Purely visual.

## Kept unchanged on purpose
- `data-testid="landing-login"` / `"landing-signup"`, every href, and `AuthForm` logic.
- Tokens in `index.css` (already match §6/§7).

## Verification
- `gate.sh` covers the backend suite, the web build and this file.
- The landing page was loaded in a headless browser, checked for console errors and
  screenshotted at desktop and mobile widths.
