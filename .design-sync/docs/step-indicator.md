---
category: Navigation
keywords: steps, step indicator, progress, stepper, wizard, sequence
---

# StepIndicator

Where a reader is in a fixed sequence of steps: an ordered list, each step its
number then its label, in small letter-spaced type. Pass `steps` (each a
`{ value, label }`), the `current` step's value (typed from `steps`, so a
value no step has does not compile, as long as `steps` keeps its literal
values: inline, or `as const` when held in a variable) and an `aria-label`
naming the list ("Steps"). The current step is marked `aria-current="step"` and drawn in the
foreground ink at the heavier weight; the rest are neutral. It sits at the top
of the screen it describes, left-aligned with the page's title.

It only shows the way through: the steps are not links or buttons, and the
screen under it moves the reader on. The current step's item is focusable from
script only (`tabIndex={-1}`, ringed when focus is visible) and is given to
`currentStepRef`, so a screen whose step changes can move focus to it and a
screen reader announces the new step. For tabs a reader switches between, use
`RouteTabs`.
