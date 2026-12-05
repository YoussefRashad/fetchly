# Fetchly "Lanes" UI redesign — C3 amendment 1: review fixes

- Date: 2026-11-25. Branch: `feat/lanes-redesign`. Amends the frozen `docs/plans/2026-11-24-lanes-c3-shell.md` (not edited).
- Source: Codex review pass 1 of the C3 implementation (`.superpowers/design/c3-review-r1.md`: 2 BLOCKING, 3 NON-BLOCKING) and the orchestrator's built-app measurements (`.superpowers/design/c3-manual-checks.md`).
- Decided by: the owner's advisor (Fable 5.2) on the orchestrator's proposals, 2026-11-25.
- Where this amendment and the frozen plan differ, this amendment wins. Everything not named here stays as frozen. No shared contract changes meaning: `countText`, `filterCounts`, `matchesFilter` and the 56px and 148px rail widths are as frozen.

## A1. Icon rail: the badge sits under the icon (supersedes part of 4.8)

Measured at an 899px viewport: the absolutely placed badge of 4.8 covers the 16px icon, by 17 px² at `0` and by 117 px² (about its top half) at `999+`.

In the `@media (width < 900px)` block of 4.8, the `.rail-item` and `.rail-count` rules are replaced by:

    .rail-item { flex-direction: column; justify-content: center; gap: 2px; min-height: 48px; padding: 6px 0; }
    .rail-count {
      min-width: 16px; padding: 0 4px; border-radius: 8px;
      background: var(--surface); color: var(--ink); border: 1px solid var(--line);
      font-size: 11px; line-height: 16px; text-align: center;
    }

- Superseded: in 4.8's icon-rail block, `.rail-item { min-height: 40px }` and `.rail-count { position: absolute; inset-block-start: 2px; inset-inline-end: 2px }`. The badge is now a flex item in normal flow, centred under the icon. Its box styles are unchanged.
- Not changed: the DOM (4.2), `countText` and its `999+` cap (6.2, Q3), DV-8 (the badge shows at every value, 0 included), the wide rail, the 56px width (boundary with C5), and section 7's contrast pairs.
- Arithmetic, to be confirmed by measurement: the item is 47px wide and the `999+` badge 35.7px, so it clears the 3px pressed marker and the inset focus ring. Icon 16 + gap 2 + badge 18 + padding 12 = 48px. The rail then needs about 364px of height, under the 480px minimum window height. The Settings item also becomes 48px tall.
- No direction-specific rule is added; the stack is centred in both directions.
- Tests: no existing test changes. Added to `tests/renderer/shellSources.test.ts`: inside the `(width < 900px)` block, the `.rail-item` rule contains `flex-direction: column`, and no `.rail-count` rule in the stylesheet contains `position: absolute` or an `inset-` property.
- Manual checks 3, 4 and 10 are re-measured at 899 and 706, in English and Arabic, with counts `0`, `99` and `999+`. Pass means: the icon and badge boxes overlap by 0 px², the badge is not clipped, the focus ring is whole, and the rail has no vertical scroll at a 480px window height. Check 10 now also covers the icon rail.

## A2. `filterCounts` in one traversal (supersedes section 3's "Nothing else" for `format.ts`; makes section 11 true)

Section 11 promises two passes over the jobs per render (`filterCounts`, `summary`). The landed `filterCounts` made five.

- `filterCounts` is rewritten as one loop over `jobs` that accumulates the five counters. Membership is still decided by `matchesFilter` (called per job for `downloading`, `paused`, `done` and `failed`; `all` is the number of jobs), so the two cannot drift apart.
- Signature and meaning are unchanged: jobs per filter by `matchesFilter`, a playlist member counts once, always five keys. The C2 boundary row holds as frozen; C2's plan is not amended.
- Test added beside the existing result tests: over an array that counts indexed reads, `filterCounts` reads each element exactly once (1,000 jobs give 1,000 reads), and the result equals the per-filter `jobs.filter(matchesFilter)` counts on a fixture with every job state.

## A3. `initialSection`: what "scrolled to" means (restates 4.7 step 3 and manual check 8)

`scrollIntoView({ block: 'start' })` can scroll only as far as the dialog's scroll range. When the content is short (no pairings, tools still loading), the Browser heading cannot reach the top edge.

- Contract: the section's heading is scrolled into view, as near the top of the dialog as its scroll range allows, and is focused. Top alignment is not promised. No code change and no trailing scroll space.
- Manual check 8 reads: "Open settings" opens Settings with the Browser heading visible and focused.

## A4. Test gaps recorded, not closed in C3 (review N3)

The gaps in `.superpowers/design/c3-review-r1.md` (the table under the last NON-BLOCKING finding) stay open in C3. Most need a rendered DOM, and vitest runs in `node` with none (section 6). They are handed to C10, whose `docs/manual-checklist-ui-lanes.md` takes them as rows: strip figure order and visible against spoken text; the banner's first span and button count; each filter's `aria-describedby` target with a count above 999; mount, re-render and cleanup of the Settings focus, the `Ctrl+L` listener and the initial `data-hidden`; focus after "Show all"; the orphan-member count; the 4.10 copy against its table; row 1 of `docs/manual-checklist-phase2.md`.

## Review findings closed without a plan change

- B2 (measurements missing): closed by `.superpowers/design/c3-manual-checks.md`. No clip and no horizontal scroll from 1400 to 706 in English and Arabic; name-column slack for lone / member / head is 19.3 / 19.3 / 29.3 at 1106 and 9.3 / 9.3 / 19.3 at 706; no wide-rail label is cut, with one-digit and `999+` counts. No remedy of 4.8 or 4.9 was triggered.
