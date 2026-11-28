---
category: Forms
keywords: record, row, choice, select, import, reset
---

# RecordRow

One record as a row: a title with optional chips (`badge`), a `detail` line and
a short `reason` tag, then a native `<select>` of `choices`, coloured by the
picked option's `tone` (warning while nothing is picked; `placeholder` fills
it). Below 768px the select drops under the text at full width. `onOpen` makes
the text a button; `onReset` shows a Reset link before the select; `action:
{ label, onClick }` shows one more link-text action under the select, for what the
select's options cannot hold. The select holds choices only: a closed select
changes its value as a keyboard reader arrows through it on Windows and in
Firefox, so an action among its options would run under them.
