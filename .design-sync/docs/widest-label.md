---
category: Forms
keywords: button label, width, busy, toggle, count, layout shift
---

# WidestLabel

A control's label held at the width of the widest label it can show, so a
button keeps its width as its label changes in place ("Import" and
"Importing…", "Show" and "Hide", a count) and what sits beside it stays put.
Put it inside the control: `children` is the label shown, `alternates` every
label it can show there. The alternates are invisible and `aria-hidden`, so
the control's accessible name is the shown label alone. A label sits as the
control lays out its content: centred in a `button-N`, at the start of a
`LinkButton`. Digits are tabular; for a count, pass the label at 1 and at the
most the page can show.
