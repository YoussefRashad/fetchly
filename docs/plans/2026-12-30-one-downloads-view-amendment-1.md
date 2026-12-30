# One Downloads view: amendment 1

> Amends phase 1, "The link rules", of [the frozen plan](2026-12-30-one-downloads-view.md). 2026-12-30.

The review of phase 1 found texts that the rules did not settle. In each case the app must not check a different
address from the one in the text.

- A link with a query or a fragment ends at the first space, even when a file ending follows. In
  `https://example.org/watch?v=1 and notes.pdf` the words are a comment far more often than a value.
- These texts are refused with a message, because no cut is safe: a host with a space in it, a text where one of
  several links would have to be repaired (`https:/example.org`), and an address that carries another link, such as an
  archive page, when other words surround it. Alone, that address is one link and opens as typed.
- The address of a Markdown link ends at its own closing bracket, and each of several addresses is kept.
- Quotes, brackets, backticks, asterisks and a pair of `_`, `~` or `|` around a link are not part of it.
