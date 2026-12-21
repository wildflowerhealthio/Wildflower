# Tundraish Design System — conventions

React DOM component primitives styled with **tundra-css** (utility classes +
design tokens). These are the building blocks the Wildflower apps
(authorization, databases, tunnel, apps) share. Compose primitives; reach for a
raw element only when no primitive fits.

## Styling vocabulary

Components are styled by **tundra-css utility classes** plus their own hashed
module CSS. When composing previews or app screens, prefer these classes over
ad-hoc inline styles:

- **Text** — `text-body-{1..4}`, `text-label-{1..4}`, `text-heading-{1..5}`.
- **Inputs** — `input-{1..4}` (apps standardise on `input-2`). Checkboxes and
  radios take `checkbox-{1..4}` / `radio-{1..4}` on the `<input>`.
- **Buttons** — `button-{1..4}` with a `filled` or `outline` variant, e.g.
  `button-2 outline`. Accent a button with `accent-{red,blue,green,yellow,…}`
  to repoint the `--app-accent-*` token chain (e.g. `button-2 filled accent-red`
  for a destructive action).

## Tokens & theming

- Spacing, radius, color, and type scale come from tundra-css custom
  properties (`--color-neutral-*`, `--radius-*`, `--font-size-*`,
  `--font-weight-*`). Use tokens, not literal values. `--tap-target` (44px)
  is the least height of a control the reader taps.
- **Dark mode** is driven by the `:root[data-color-scheme='dark']` attribute
  (set in JS), **not** `prefers-color-scheme`. Always set the attribute, to
  `light` or `dark`: until it is there, a dark OS gets the dark page canvas
  under the light palette.
- **Fonts** — one UI family, **Atkinson Hyperlegible Next Variable**
  (`--font-sans`), shipped via `@font-face`: body, labels, inputs, buttons
  *and* titles — weight carries the hierarchy. **Atkinson Hyperlegible Mono
  Variable** (`--font-mono`) is only for genuine machine strings (hostnames,
  keys, IDs), never decorative labels or captions. `--font-serif` is retired
  (it aliases `--font-sans`) — never reach for it. Style type through the
  `--font-*` and type-scale tokens, not literal font names.

## Composition notes

- A screen renders exactly one `PageHeader` as the first child of its shell —
  never stack two headings.
- `Field` labels a single control (`htmlFor` ties the label to it);
  `FieldGroup` labels a *set* of controls (checkboxes/radios) via
  `role="group"`. `RadioGroup` already renders a named `<fieldset>`, so it
  needs no outer `Field`/`FieldGroup`.
- Destructive menu items use `destructive: true`; blocking dialogs use
  `dismissable={false}` (no × button, ESC/backdrop swallowed).
- A yes/no confirm is `ConfirmDialog` (`destructive`, `pending`); compose
  `Dialog` directly only for a richer body.
- A failed action on a still-usable screen is `ErrorBanner
  error={mutation.error}` (renders nothing when `null`); a failed *body* is
  `PageBodyError`. A message the screen words itself — a failure, something
  to act on before going on, or a step that finished — is a `Notice` with a
  `tone` (`danger`, `warning`, `success`).
- A body waiting on data it can't render without is `GateCard`; incomplete
  data shown anyway gets a `PartialBanner` above it.
- An action inside prose or a compact surface is a `LinkButton`, not a
  `button-N`.
- A control whose label changes in place (busy wording, a toggle's two
  words, a count) spreads `widestLabel({ labels, busyLabel })` onto itself,
  so it keeps the width of its widest label.
- Tabs that switch a page's view are `RouteTabs` (one child route per tab, so
  each tab can be linked to); `SegmentedToggle` is for a one-of-N choice that
  isn't navigation, such as a range preset.
- Where a reader is in a fixed sequence of steps is a `StepIndicator`; it
  only shows the way through, so its steps are not links or buttons.
