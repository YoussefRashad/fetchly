# One Downloads view: amendment 4

> Amends phase 1, "The link rules", of [the frozen plan](2026-12-30-one-downloads-view.md), after
> [amendment 3](2026-12-30-one-downloads-view-amendment-3.md). 2026-12-31.

A fourth review found five texts where a link lost a character, kept an HTML code or was dropped.

- **Certain ends** include `‘…’`, so the link's own last mark stays. The `’` of a word such as "it’s" closes nothing.
  A file name with spaces keeps its last mark too when brackets or quotes stand right around the link.
- **HTML.** The value of an `href` or `src` ends at its own quote, or at a space when it has none, also with spaces around
  the `=`. `&amp;` in copied HTML is read as `&`. Outside HTML it stays as it was typed.
- **A second address** is found wherever a direction mark stands: before it, after a label or inside it.
- Two whole links with a space between them always give both, never a refusal.

Known limits:

- `<https://example.org:8443>` followed by an email address is refused with a message. A port looks like a password there.
- `https:///example.org/a` next to a good link goes to Smart Paste, which shows it as a line of its own.
