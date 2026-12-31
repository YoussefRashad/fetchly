# One Downloads view: amendment 3

> Amends phase 1, "The link rules", of [the frozen plan](2026-12-30-one-downloads-view.md), after
> [amendment 2](2026-12-30-one-downloads-view-amendment-2.md). 2026-12-31.

A third review found three texts that still opened a wrong address or lost one, one that lost the last mark of its
address, and five common texts that were refused for no reason.

- **Certain ends** also cover `‘…’`, `‹…›` and `„…“`, a Markdown title in single quotes or round brackets, and an HTML
  `href` or `src` with no quotes inside its tag. An email address after a closed link is not read as a login.
- **A host cut by a space** is refused when the next word only ends in a slash, as in `https://files.example.co m/`.
  A `#tag` after a space is not a part of the host, so `https://example.org great video #music` opens.
- **A second address** is also found behind a direction mark, which Arabic text often adds.
- **A slash after `?`** does not turn a file name into an address: `https://example.org/My File.zip?sig=ab/cd` is one link.
- **A Markdown label that repeats its address** may hold brackets.

Known limits, unchanged:

- A file name after a link reads as the rest of that link: `https://example.org/a notes.pdf` is one address. Its label
  shows no host. A link with spaces in its file name looks the same.
- A text whose other words look like an address is refused, for example `Follow instagram.com/user https://example.org/a`.
- With no brackets or quotes around the link, an email address after a bare host is refused, because a login with a space
  looks the same: `https://example.org or name@example.net`.
