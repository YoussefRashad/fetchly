# One Downloads view: amendment 2

> Amends phase 1, "The link rules", of [the frozen plan](2026-12-30-one-downloads-view.md), after
> [amendment 1](2026-12-30-one-downloads-view-amendment-1.md). 2026-12-31.

A second review of phase 1 found texts where a link was cut, merged with its neighbour or dropped in silence. The field
now refuses a text when it cannot tell where an address ends.

- **Certain ends.** Brackets, quotes, backticks or `<>` right around a link end it exactly, so its own last `!` or `.`
  stays. `(https://example.org/a)(https://example.net/b)` is two links.
- **File names with spaces** stop at a bracket or a mark that closes the text around the link.
  `(see https://example.org/a) and notes.pdf` is one link, `https://example.org/a`.
- **A host cut by a space** is refused when the words after it look like the rest of an address, as in
  `https://files.example.co m/video`. A host followed by plain words still opens, as in `https://example.org great video`.
- **An address that carries another link** is refused when other words surround it, with or without its own `https://`.
- **A second address without a scheme** is refused when it has a path or starts with `www.`, as in
  `https://example.org/a.zip example.net/b.zip`. The same goes for `ftp://` and `magnet:` next to a web link. A Markdown
  label that only repeats its link does not count.

Known limit: a second address that is only a name, such as `example.net`, is read as a word, because "done.thanks" has
the same shape.
