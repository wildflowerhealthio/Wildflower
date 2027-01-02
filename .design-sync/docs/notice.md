---
category: Async & Errors
keywords: notice, alert, warning, success, error, callout, message
---

# Notice

An inline callout for a message a caller words itself, whose `tone` says what
it is: `danger` for something that failed (a `role="alert"`), `warning` for
something the reader should act on before they go on (a `role="status"`: it
often appears with its screen, and nothing has failed), `success` for
something that finished (a `role="status"`). A leading glyph (⚠, !, ✓) and a
screen-reader-only word ("Error: ", "Warning: ", "Success: ") carry the tone
besides its colour. `children` is the message — a sentence or two; the optional
`details` render under it (a list of issues, a disclosure); the optional
`action: { label, onClick }` renders an inline link-text action after it, as
`PartialBanner`'s does. Root props pass through to its `<div>`.
`ErrorBanner` draws its callout through a danger `Notice`, so the two look
and announce the same.
