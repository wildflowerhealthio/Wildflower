# AGENTS.md — slices/plots/plots-fundamentals

Plots' plot vocabulary, free of any medical domain: what a chart
draws (readings and held values), how its value axes are fitted, where its
crosshair snaps, which colour a series keeps, and "a domain source" as one
value. Domain packages (`plots-observations`) read their records into
these types; `plots-core-js` and the React layer draw them without knowing
what a reading or a dose is.

## Namespaces

One namespace per module, in the `effect` style: the file is the noun, the
principal type shares the namespace's name (`PointSeries.PointSeries`), and
functions read in the namespace's context (`ValueAxis.assign`, not
`assignAxes`). All are exported from the **flat root entry**:
`import { PointSeries, ValueAxis, Crosshair } from '@wildflowerhealthio/plots-fundamentals'`.

- **`Level`** (`src/level.ts`) — a value held from `start` until `end` (both
  inclusive; `end: null` = open), with an optional band (`low` / `high`) and an
  optional `note` the domain supplies for a readout (`per day`). Absent keys,
  never `undefined` or `null`, for the optional fields. `inEffectAt(levels,
  time)` is the one lookup every crosshair read goes through: the
  latest-starting level that covers `time`, or `null` in a gap.
- **`PointSeries`** (`src/point-series.ts`) — readings (`Point`: `time`,
  `value`, band, `note`) plus an `Interpolation` (`'linear' | 'step'`).
  `toLevels` reads a series as levels: each reading held until the next, the
  last one open-ended, so the levels never overlap. `levelAt` is the same
  lookup by binary search, with one deliberate difference from
  `Level.inEffectAt`: before the first reading it still names the first one.
  `levelsWithin` is `toLevels`' levels starting inside a window, built only
  for the readings there. Both searches go through kitchen-sink's
  `partitionPoint`.
- **`LevelSeries`** (`src/level-series.ts`) — values held over intervals, each
  a `StyledLevel` with a `LineStyle` (`'solid' | 'dashed'`) the domain decides.
  Levels may overlap or leave gaps. `levelAt` reads through
  `Level.inEffectAt`, with no fallback.
- **`SpanSeries`** (`src/span-series.ts`) — labelled time spans with no value:
  each `Span` runs from `start` to `end` (both inclusive) in a `SpanCategory`
  (an opaque `id`, a `label`, and the `colourSlot` — one of `COLOUR_SLOTS` = 5
  lane colours, or `null` for neutral — the domain picks), with an optional
  `note`. Spans may overlap or leave gaps. A span series takes no value axis:
  the chart draws it as a lane, at most `LANE_CAP` = 2 of them, counted apart
  from `ValueAxis.CAP`. `spansAt(series, time)` is every span covering `time`,
  except that at a hand-off — one span ending where another starts — the
  latest start wins, as in `Level.inEffectAt`;
  `categoriesOf` is each category once, by colour slot, for the legend.
- **`Series`** (`src/series.ts`) — `Series = ValueSeries | SpanSeries`,
  discriminated on `kind` (`'points' | 'levels' | 'spans'`), where
  `ValueSeries = PointSeries | LevelSeries` and `isValueSeries` /
  `isSpanSeries` tell them apart. A value series carries an opaque `id`, `label`, `unit` and a
  `ValueScale` (`'fitted' | 'from-zero' | 'zero-to-one'`). `levelsOf` is the
  one place the two value kinds are told apart; `levelAt` and `levelsWithin`
  (the levels starting inside a window) read through the same split.
  `boundariesOf` (level starts and stated ends; span starts and ends),
  `extentOf`, `extentOfAll` (the span of several series together) and `sizeOf`
  take any series.
- **`RelativeTimeSeries`** (`src/relative-time-series.ts`) — a line of readings
  placed by the time since a zero of its own (`pointsSince`), so several can be
  laid over one another. A `null` value is a gap, and a series of nothing
  measured has no points. `valueExtentOf` and `longestElapsedOf` read several together,
  which is how charts drawn beside each other share a value scale. Not a
  `Series`: it has no place on a date axis.
- **`RelativeTimeAxis`** (`src/relative-time-axis.ts`) — the axis they are read
  against: `ticksUpTo` ticks it at the steps a clock is read at, and `format`
  writes a time since zero as a clock does (`"3:05"`).
- **`ValueAxis`** (`src/value-axis.ts`) — value axes, each holding one or
  more `series`: `assign` puts each series, in selection order, on the first
  axis it can share or a new one, and sides alternate in axis order (`CAP` =
  4 series). Series share an axis when their `unit`s are equal and not
  `null`, each plots something, their scales are compatible (`'fitted'` with
  `'from-zero'`, the axis then drawn from zero; `'zero-to-one'` only with
  itself), and their values are of a similar magnitude, measured on raw
  extents (values and bands, unpadded): the shared highest at most
  `MAX_SHARED_RATIO` = 10 times the shared lowest, or, on an axis drawn from
  zero, each series' highest at least a tenth of the shared highest. A
  `'fitted'` series with a value at or below zero never shares. The shared
  domain is rounded once, from the members' extents. An axis' `sharedUnit`
  is set only when several series share it, so a renderer reads "shared"
  from it rather than deciding. `domainFor` (the axis a
  series gets alone, fitted as its `valueScale` says), `niceDomain`,
  `ticksFor` (never `-0`; a `niceDomain` result is labelled at both ends),
  `normalise` / `denormalise`.
- **`Buckets`** (`src/buckets.ts`) — a dense point series summarised for
  drawing: `of(points, xDomain, bucketCount)` splits the domain into
  fixed-width, half-open slices (`start`, `end`) and keeps each slice holding
  a reading as a `Bucket` with its middle `time`, `mean`, `min`, `max` and
  `count`; empty slices are left out, so gaps stay gaps. `at(buckets, time)`
  is the bucket whose slice holds `time` (binary search, `null` in a gap).
  `ofDenseSeries(series, xDomain, bucketCount)` decides which series are drawn
  as buckets — point series with more readings in the domain than buckets —
  and returns their buckets by series id; level series never are.
- **`Crosshair`** (`src/crosshair.ts`) —
  `stops(series, window, bucketsBySeriesId)`: every boundary
  (`Series.boundariesOf`) inside the window, sorted and distinct, so a point
  series' stops are its reading times, a span series' its spans' ends — and a
  bucketed series' are its bucket middles; `nearestStop` snaps the
  pointer to one.
- **`ReadingTable`** (`src/reading-table.ts`) — `of(columns, window)`: the
  selected series as a table, a column per series and a `Row` per instant
  inside the window where any has an `Entry` — a value series' level start
  (a reading), a span's start or end — newest first. Each row has one `Cell`
  per column: empty where that series has nothing there, several entries
  where readings share an instant or one span hands off to another.
- **`Scatter`** (`src/scatter.ts`) — `of(x, y, window)`: each of `x`'s
  readings inside the window as a `Pair` with the level `Series.levelAt`
  reads off `y` at its time, and the `unpairedCount` of readings with none —
  including those before a point series `y`'s first reading, where the
  crosshair's fallback to that reading doesn't apply.
- **`ColourSlots`** (`src/colour-slots.ts`) — `assign(previous, selectedIds)`:
  a series keeps its colour while it stays selected; newcomers take the lowest
  free slot; throws past `ValueAxis.CAP`.
- **`TimeDomain`** (`src/time-domain.ts`) — a closed `[start, end]` interval,
  `contains`, `pointsWithin`.
- **`SeriesId`** (`src/series-id.ts`) — the escaped field grammar every series
  id is written in: `fromFields(prefix, fields)` →
  `<prefix>:<field>|<field>|…`, `|` and `\` escaped, `null` as `\~`;
  `toFields(prefix, id)` is its exact inverse and reads only spellings
  `fromFields` writes, so an id that parses is already canonical.
- **`SeriesSource`** (`src/series-source.ts`) — "a plots domain
  source" as one value, the analogue of `http-extraction-fundamentals`'
  `SourceDescriptor`: `name`, `idPrefix`, catalogue `groups`, `read`,
  `seriesIdOf` / `parseSeriesId`, `groupIdOf`, and `seriesKindOf` (the kind a
  key names, so a URL's ids are capped by kind before any series is read). `read` returns a `Reading` —
  the series plus `undated` / `retracted` / `dropped` counts. `make` clones and deep-freezes.

## Why `read` is on the descriptor

A domain package's whole surface is its `SeriesSource` value, the way
`fhir-r4-source`'s is `fhirR4Source`: registering a domain is appending one
value to `plots-core-js`'s closed list. Each domain reads different
resources (observations; requests and statements for medications), so the
resource type is a type parameter and the core still hands each source its own
resources by name — the one thing a generic loop cannot do. The key grammar
(`seriesIdOf` / `parseSeriesId`) sits beside it, so the id a series carries and
the parser a URL goes through come from the same value.

## Rules

- **This package imports from no slice.** Its dependencies are exactly
  `effect` and `kitchen-sink`: no `fhir-r4`, no `medication-core`, no
  `plots-*`. A domain concept that wants to live here is a sign the
  vocabulary is missing a presentation word — add the word, not the domain.
- **Chart math is decided here, once.** Value domains, ticks, axis sides, the
  crosshair's stops and lookup, colour assignment — all pure functions over
  `Series`, property-tested. A renderer draws what these return and re-derives
  none of it.
- **The domain decides presentation; this package applies it.** Which
  `Interpolation`, `ValueScale`, `LineStyle`, `note` and span `colourSlot` a
  series gets is the domain package's call (a boolean steps on `[0, 1]`, a dose axis starts at
  zero, an inferred extent is dashed). Nothing here branches on what a series
  means.
- **`SeriesId`'s escaping is external contract.** Shared URLs carry ids written
  through `fromFields`, so changing the escaping or the null marker invalidates
  every link already saved. `toFields` never throws.
- **`ValueAxis.CAP` and `SpanSeries.LANE_CAP` are rendering limits.**
  `ValueAxis.assign` and `ColourSlots.assign` throw past `CAP`, and the chart
  past `LANE_CAP`, rather than truncating, so a selection UI caps against the
  constants instead of discovering a series vanished.

## References

- [slices/plots/AGENTS.md](../AGENTS.md) — what else is shared.
- [apps/plots/AGENTS.md](../../../apps/plots/AGENTS.md) — the Plots app and its packages.
- [http-extraction-fundamentals AGENTS.md](../../http-extraction/http-extraction-fundamentals/AGENTS.md)
  — the structure this package mirrors.
- [Property Testing Reference](../../../docs/Testing/Property%20Testing%20Reference.md)
  — property tests are the default here.
