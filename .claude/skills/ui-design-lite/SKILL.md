---
name: ui-design-lite
description: "Use only when designing a new page or doing a full visual redesign. Not for small fixes, copy edits, or bug fixes."
---

# UI Design Lite (project-only)

**This site's existing colors, fonts, spacing, and components take priority over this skill's suggestions.**

A trimmed copy of UI/UX Pro Max (nextlevelbuilder/ui-ux-pro-max-skill, commit 80fd422, MIT, see `LICENSE.txt`): a local search over UX guidelines, palettes, font pairings, styles, charts and icons.

## In this repo (these win)

- Results are suggestions. `CLAUDE.md` and `README.md` win. Read the page's section in `README.md` first.
- A result that would change the existing colors, fonts, spacing or components goes to Jonathan as a suggestion, not an edit, unless he asked for that change.
- Audience: 9th–10th graders in reading intervention, on school Chromebooks (laptop screens, some touch). No grade labels, no elementary-coded imagery, no "playful kids" styles, no "Big Words". Student copy: short sentences, plain words.
- Plain HTML/CSS/JS only. If a result shows Tailwind, React or similar, translate it to plain CSS.
- No new web fonts and no CDN links (fonts are self-hosted: Lexend, Atkinson Hyperlegible, Fraunces; strict CSP per page). Ignore `Google Fonts URL` / `CSS Import` fields in results.
- Print results to the terminal only. Never use `--persist`, `--preview`, `--output-dir` or `--force`. Never use `--design-system`, `--stack`, `--tokens` (the data for them is not bundled or not wanted).
- Teacher dashboard (`teacher.html`/`teacher.css`) has `prefers-color-scheme: dark`: check both themes there.

## Workflow

1. **Read** the page's HTML/CSS and its `README.md` section. Note the existing colours, fonts, spacing and layout; these are the baseline.
2. **Name one intent** per search (e.g. "focus ring on cards"). Use 2–5 meaningful terms and always pass `--domain`.
3. **Search** (commands below). Check that the result's category and top row fit a reading-intervention teen audience and a laptop screen before using it.
4. **Retry once** with a narrower query if empty or off-topic. If it still fails, say "no verified match, using general defaults". Never fabricate a result or present 0 results as data.
5. **Check** the work against the priority table, then the pre-delivery checklist.
6. **Report** findings as suggestions, with file and line, marking any that would change colours, fonts or layout.

## Search commands

Run from the repo root; the `-I` flag keeps Python from loading code from the current directory.

```bash
python3 -I .claude/skills/ui-design-lite/scripts/search.py "<query>" --domain <domain> -n 3
```

| Need | `--domain` | Example query |
|---|---|---|
| UX and accessibility rules | `ux` | `"focus not obscured"`, `"error summary validation"` |
| Palettes and contrast | `color` | `"education dashboard"` |
| Font pairings (ideas only; fonts stay self-hosted) | `typography` | `"accessibility readable"` |
| Chart type and a11y | `chart` | `"progress over time"` |
| Icon semantics | `icons` | `"icon button accessible label"` |
| Visual style options | `style` | `"minimal accessible"` |
| Product-type patterns | `product` | `"education learning"` |

Other `--domain` values listed in `--help` (landing, gsap, react, web, google-fonts) and `--stack` have no data here and will fail; don't use them.

## Priority (work top to bottom)

| # | Category | Domain | Must have | Avoid |
|---|---|---|---|---|
| 1 | Accessibility (critical) | `ux` | Contrast 4.5:1, visible focus, keyboard use, alt text, aria-label on icon buttons | Removing focus rings, unlabeled icon buttons |
| 2 | Touch & interaction (critical) | `ux` | 44×44px targets with 8px+ gaps (Chromebook touch), press/loading feedback | Hover-only actions, instant state changes |
| 3 | Performance | `ux` | Reserve space for images (no layout shift), lazy load below the fold | Layout thrash, content jumping |
| 4 | Style consistency | `style`, `product` | One consistent style, SVG icons | Mixing flat and skeuomorphic, emoji as icons |
| 5 | Layout | `ux` | Laptop screen first, no horizontal scroll, zoom allowed, consistent max-width | Disabled zoom, fixed-px containers |
| 6 | Typography & colour | `typography`, `color` | Body 16px+, line-height 1.5, 60–75 characters per line, tokens (CSS variables) | Body under 14px, gray-on-gray, raw hex in components |
| 7 | Motion | `ux` | Motion that explains a change, `prefers-reduced-motion` respected, transform/opacity only | One duration for everything, animating width/height |
| 8 | Forms & feedback | `ux` | Visible labels, error next to field with a fix, helper text | Placeholder-only labels, errors only at top |
| 9 | Navigation | `ux` | Predictable back, current page marked, same place on every page | Moving nav between pages, hiding core nav |
| 10 | Charts & data | `chart` | Legend, text/table alternative, accessible colours | Colour as the only signal |

Full rule text for any row: `references/rules.md` (open it only when a check needs the full rule text).

## Pre-delivery checklist

- [ ] Existing colors, fonts, spacing and components kept, unless Jonathan asked for the change.
- [ ] Text contrast 4.5:1 (3:1 for large text, icons and control borders), in dark mode too where it exists.
- [ ] Every interactive element has a visible focus style and works by keyboard in a logical order.
- [ ] Icon-only buttons have an accessible name; decorative icons are `aria-hidden`.
- [ ] Touch targets 44×44px with 8px gaps; no hover-only actions.
- [ ] No meaning by colour alone (add text, icon or shape), including right/wrong feedback.
- [ ] `prefers-reduced-motion` respected; no motion that blocks input.
- [ ] Student text is short and plain, age-respectful, no grade labels or kid-coded imagery.
- [ ] No horizontal scroll at laptop width and at 200% zoom; zoom not disabled.
- [ ] No new fonts, CDN links or inline scripts/styles that the page's CSP would block.
