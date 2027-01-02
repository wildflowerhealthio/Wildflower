# AGENTS.md — global/react-tundraish

Tundra-CSS-styled React DOM primitives plus the palette every Wildflower surface
paints itself from. The palette lives in `src/colors-custom.css`, keyed on two
selectors: `:root` for light and `:root[data-color-scheme='dark']` for dark.
Each is written across more than one rule (the light tokens follow an `:root`
block of `--app-accent` aliases; the dark ones follow a `color-scheme` rule and
precede the dark button overrides), and every rule on a selector cascades onto
the same target — so a token can be read from any of them. Both runtimes resolve
the scheme in JS and write the attribute (see `src/color-scheme.ts`). The one
`prefers-color-scheme` rule covers the time before that script runs: it sets
`--color-canvas` alone, so a page load in dark mode stays on the dark canvas.
An app whose HTML draws the launch page (`vite.launch-page-first-paint.ts`)
writes the attribute from a script in its head first, with the value
`src/color-scheme.ts` then writes again.

## Loading the styles

An app's entry imports `react-tundraish/styles` before anything else that
carries CSS. It is `src/styles.ts`, a module of side-effect imports in the
load-bearing order: `tundra-css` (base tokens and reset), then this package's
`styles.css` (which re-points them), then the Atkinson Hyperlegible faces
`--font-sans` / `--font-mono` resolve to. It is a module rather than a
stylesheet of `@import`s because `index.ts` imports `./styles.css` too: the
bundler dedupes a stylesheet by module id, so an app that still imports
`tundra-css` or `react-tundraish/styles.css` directly gets one copy of each,
while an `@import` would be inlined and ship twice. `tundra-css` and the two
`@fontsource-variable` packages are peers, so the app lists them.

## Root props pass through

A component's props extend those of its outermost element, less the ones it
sets itself, and it spreads the rest onto that element: `SettingsLink` takes
`<Link>` props, `PageHeader` `<header>` props, `SegmentedToggle`, `Field`
and `TimeZoneField` `<div>` props, and `InlineSpinner` `<span>` props, so a caller puts an `id`, `aria-*`, a `data-*` attribute (a
`walkthroughAnchor(...)`), or a `ref` on it directly. The rest go first and
the component's own attributes after, so a caller adds but never overrides;
a caller's `className` joins the component's own through `cn`. Every prop the
component sets is `Omit`ted from the type, so TypeScript rejects it rather
than the component dropping it.

## Notices

`Notice` is the one inline callout for a message: its `tone` (`danger`,
`warning` or `success`, a union that takes a new tone by adding a row to
`toneLook` and a `.notice--<tone>` rule to its CSS module) sets
the live-region role (`alert` for danger; `status` for warning and success,
since a warning says what to know before acting, often from the moment its
screen appears, and nothing has failed), the leading `aria-hidden` glyph
(⚠, !, ✓), the screen-reader-only word before the message ("Error: ",
"Warning: ", "Success: ", the words `StatusBadge` uses), and four custom
properties in `notice.module.css` that the skin reads. Danger reads the
`--color-red-*` ramp; warning reads the `--color-warning-*` tokens
`PartialBanner` and the yellow `StatusBadge` read (`--color-warning-background`
the fill, `--color-warning-border`, `--color-warning` the glyph and
`--color-warning-foreground` the text); success reads `--color-success-tint` (the fill),
`--color-success-border`, `--color-success` (the glyph) and
`--color-success-foreground` (the text), all of which follow the scheme. The
message is `children`, `details` render under it, and an `action` is a
`LinkButton` inline after it, as `PartialBanner`'s is. `ErrorBanner` draws its
message callout as a danger `Notice`, its **Show details** disclosure as the
`details`, so a thrown error and a worded message cannot drift apart; its own
module styles only the disclosure.

## Labels that change in place

A control whose label changes while it is on screen ("Import" and a spinner
with "Importing…", "Show" and "Hide", a count) spreads `widestLabel(...)`
onto itself, so it stays as wide as its widest label and what sits beside it
does not move. `labels` is every label of words alone it can show and
`busyLabel` the one it shows after an `InlineSpinner`; give them all, in any
order, since which is widest is the font's and the language's to say. A
label with a count is given once per wording, the plural at
`widestCountUpTo(most)`: as many digits as the most it can count, each an 8.

It adds no element. The props are two `data-*` attributes, and
`components.css` lays the labels out in the control's `::before`, one to a
line in a block of no height: unseen, clipped, and with empty alternative
text, so the control's children, `textContent` and accessible name are its
shown label alone. The control becomes an inline block rather than tundra's
inline flexbox (where the `::before` would sit beside the label), so its
label is a line of text: a boxed button centres it, a `LinkButton` starts it
at its start, and a caller that wants it elsewhere sets `text-align` on the
control. `inline-spinner.module.css` keeps the spinner `--space-4` before
the words there, and indents the busy label's line by the room the two
take. Digits are tabular, so a count holds its width while it keeps its
number of digits. A control that already fills its container, or has a
fixed width, does not need it.

## Time-zone field

`TimeZoneField` is the one input for an IANA time zone: a `Field` over a
free-text input with the caller's `suggestions` (names) in a `datalist`. Its
`value` and what `onChange` reports are `effect` `DateTime.TimeZone.Named`s,
so a caller never holds a zone the runtime cannot resolve. What is typed is
its own draft, and `onChange` runs only with the zone
`DateTime.zoneMakeNamed` makes of it (the runtime's spelling:
`america/toronto` reports `America/Toronto`), on a
`TIME_ZONE_SETTLE_DELAY_MS` (400ms) wait after the last keystroke, or at once
on blur or Enter. A recognized zone typed past (`UTC` on the way to `UTCx`) is
dropped, not reported late. A name settled on that same wait, blur or Enter
that is not a zone is marked `aria-invalid` and described by a danger
`Notice` (a `role="alert"`) saying `UNKNOWN_TIME_ZONE_MESSAGE`; the caller
keeps the last zone that was recognized. A name still being typed is never
flagged, so clearing the field or typing its first letters announces
nothing, and typing a name that is a zone takes the flag down at once. A
zone with `value`'s id is not reported, so deleting a letter and typing it
back sets off nothing, nor does a link name the runtime resolves to that id
(`US/Eastern` for `America/New_York`, where the runtime does). The field
holds in state the zone id it and its caller last agreed on (the one it last
reported, or the `value` it last took in), and notices a changed `value`
with `usePreviousDistinctValue`. Only a `value` that changed counts: one
that differs from the agreed id was set from outside, replaces the draft,
drops any pending report and takes the flag down, while a report echoing
back equals it and leaves what has been typed since alone. A caller that
takes the report in renders later (a screen whose state is delivered on a
fiber) still passes the old zone until then, and that unchanged `value`
replaces nothing. Its tests drive the wait with fake timers.

## Testing a page around `RouteTabs`

`RouteTabs` observes its strip with a `ResizeObserver`, asks `matchMedia`
whether motion is reduced, and scrolls the strip with `Element.scrollTo`,
none of which jsdom has. A consumer's test that renders a page around the
strip calls `stubRouteTabsBrowserApis()` from `react-tundraish/test-helpers`
in its `beforeEach` and the function it returns in its `afterEach`, rather
than carrying its own stubs. The strip's own test (`route-tabs.test.tsx`)
drives resizes and records scrolls, so it keeps its own.

## Categorical series tokens

`--color-series-1` … `--color-series-4` are the chart-identity slots, with
`--color-series-N-soft` as each slot's low-alpha band fill (`color-mix()` off
the same slot, so a re-stepped slot carries its band with it). Both sets are
defined under **both** selectors.

- **Fixed order, never cycled.** A chart takes slot 1, then 2, then 3, then 4.
  A fifth series folds into an "Other" series or takes a facet — it never comes
  back around to slot 1. The order _is_ the CVD-safety mechanism; re-ordering
  invalidates the validation below.
- **Never a status colour, in either direction.** Success / warning / danger are
  reserved for state and always ship with an icon and a label; a series never
  borrows one, and a status never stands in for "series 4". A series that
  genuinely _means_ good/bad wears the status tokens instead — never both in one
  chart.
- **Text stays in the text tokens.** Values, axis labels, and legend text wear
  `--color-neutral-*`; the swatch beside the text carries the identity. A series
  colour is for marks and band fills only.
- **`-soft` is a backdrop.** It is the fill behind a reference range — never a
  mark, never a text colour.
- **Light mode owes the reader a second channel.** Slots 2-4 sit below 3:1 on
  the light canvas _and_ on the lighter card surface a chart usually sits on
  (`--color-background`, `#f2f2f2`), so a light-mode chart ships visible direct
  labels or a table view; colour alone is not enough. Dark clears 3:1 on both of
  its surfaces, so the obligation is light-mode only.
- **Four slots hold for stacks, bars, and lines only.** Those forms compare
  _adjacent_ slots. A scatter, bubble, choropleth, or small-multiples chart puts
  every pair on screen at once, and slot 4 (yellow) beside slot 2 (orange) fails
  there — those forms carry three series and fold the rest.

The four are validated as a **set** per mode against the page canvas
(`--color-canvas`: `#dedede` light, `#161616` dark) — lightness band, chroma
floor, protan/deutan ΔE, normal-vision ΔE, contrast. Only the contrast check
moves with the surface, so the card surface (`--color-background`: `#f2f2f2`
light, `#1c1c1c` dark) is worth a second run when a chart lands on a card; it
does not change either mode's verdict. Changing one value means re-running the
validator over all four in both modes and snapping to a passing step, not
eyeballing the one slot:

```bash
node <dataviz-skill>/scripts/validate_palette.js \
  "#3d66d0,#eb6834,#1baf7a,#eda100" --mode light --surface "#dedede"
node <dataviz-skill>/scripts/validate_palette.js \
  "#426dd7,#d95926,#199e70,#c98500" --mode dark --surface "#161616"
```

`src/colors-custom.test.ts` parses the stylesheet and holds the structural half
of the above: both selectors define every slot and companion, slots are literal
hexes (never a `var()` alias that could drift when a ramp is re-stepped), slot 1
still equals `--color-accent-5` in both modes, no two slots share a value within
a mode, no slot equals a status value, and each `-soft` mixes from its own slot.
Hue _separation_ is not something the stylesheet can assert — that is the
validator's job, which is why re-stepping any slot means re-running it.

## Span lane tokens

`--color-span-1` … `--color-span-5` fill the bars of a span lane — the health
viewer's activity lane under its time axis — one per category the domain
assigns (sleeping, restful sleeping, walking, running, open workout). They
are a separate set from the series slots: a lane colour names a category, not
a series, and never strokes a line or an axis. The series rules otherwise
hold — fixed order, never cycled, never a status colour, text in the text
tokens.

They are the dataviz reference palette's violet / magenta / green / blue /
red, validated as a set per mode on the adjacent pairs a lane puts side by
side (1↔2, 2↔3, 3↔4, 4↔5), against both the canvas and the card surface.
Light-mode magenta and red sit below 3:1, so every lane category is labelled
in the legend and the crosshair readout. Green is the reference palette's
mode-invariant step, so it is the one slot shared by both modes.

```bash
node <dataviz-skill>/scripts/validate_palette.js \
  "#4a3aa7,#e87ba4,#008300,#2a78d6,#e34948" --mode light --surface "#dedede"
node <dataviz-skill>/scripts/validate_palette.js \
  "#9085e9,#d55181,#008300,#3987e5,#e66767" --mode dark --surface "#161616"
```

`src/colors-custom.test.ts` holds the same structural half for them: a literal
hex in each mode, distinct within a mode and from the series slots, and never
a status value.

## Ordered series tokens

`--color-ordered-1` … `--color-ordered-6` stroke series that come in an order
(the sets of a lift in Strength), red, orange, yellow, green, blue, purple; a
seventh takes slot 1 again. They are a separate set from the series slots,
which say no order. Each neighbouring pair, 6↔1 included, is apart for normal
and colour-blind vision, because lightness steps between neighbours: red,
orange and yellow, and blue and purple, differ little in hue for a
colour-blind reader. Light slot 3 is an ochre below 3:1 on the card, so every
ordered series is named in a legend. Dark slots 2, 3, 4 and 6 sit above the
reference palette's dark lightness band; within it we found no six that keep
their neighbours apart. Light slot 5 is the `--color-accent-6` step.

```bash
node <dataviz-skill>/scripts/validate_palette.js \
  "#b3132d,#de5a18,#c7a01e,#1f8f2a,#5680e6,#6a2ea6,#b3132d" --mode light --surface "#f2f2f2"
node <dataviz-skill>/scripts/validate_palette.js \
  "#d63a48,#f27a2c,#ecc53c,#4cb85a,#4479e0,#c08ef5,#d63a48" --mode dark --surface "#1c1c1c"
```

`src/colors-custom.test.ts` holds the structural half: a literal hex in each
mode, distinct within a mode and from the series and lane slots, never a
status value, and light slot 5 equal to `--color-accent-6`.

## Success tint

`--color-success-tint` is a faint wash of `--color-success` over the card
surface (`--color-background`), for a surface that is about to add something:
a picked `RadioCard`'s tray while it takes fields. It is a backdrop under
ordinary text, quieter than `--color-success-background` (the badge fill), and
mixed rather than a literal so it follows the status colour and the surface in
each mode.

## References

- [global AGENTS.md](../AGENTS.md) — the project-agnostic rule these packages live by.
- [Testing Reference](../../docs/Testing/Testing%20Reference.md) — how tests here are written.
- [Doc Comments Reference](../../docs/Documentation/Doc%20Comments%20Reference.md) — TSDoc conventions.
