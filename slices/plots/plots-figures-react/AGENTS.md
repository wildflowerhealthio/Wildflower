# AGENTS.md — slices/plots/plots-figures-react

Figures over [`plots-fundamentals`](../plots-fundamentals/AGENTS.md)'
vocabulary that more than one app draws, and the hooks that mount an Observable
Plot figure in React.

- `src/use-plot.ts` — `usePlotContainer` measures the container a figure
  mounts into, and `usePlot` mounts the figure there and redraws it at that
  width. Two hooks so a chart knows its width before it builds its marks.
- `src/atoms/series-legend.tsx` — `SeriesLegend` names each series beside its line's
  colour.
- `src/atoms/series-stroke.ts` — `seriesStrokeAt`, the one place that colour is
  decided. Not exported.
- `src/molecules/relative-time-chart.tsx` — `RelativeTimeChart` draws several
  `RelativeTimeSeries` from one zero, over a clock, with a tip on the nearest
  reading.

## Rules

- **An app arranges these; no arrangement is here.** Charts of different zeros
  side by side under one legend are the app's to lay out (Strength's
  `LiftHeartRate`).
- **A series' colour is its place in the list.** Give a legend and every chart
  beside it the same series in the same order, one with nothing measured
  included, with no points.
- **It decides nothing about what a series means.** Extents and ticks are
  fundamentals'; which readings make a series, and what it is called, the app's.
- **Series in an order wear the rainbow, red first.** Red, orange, yellow,
  green, blue, purple, then red again; the four `--color-series-N` colours tell
  apart things in no order. Each is a `light-dark()` pair, its lightness
  stepped from its neighbours' so every neighbouring pair, purple to red too,
  passes the dataviz skill's colour-blind and normal-vision checks against the
  card in light and dark. Re-picking one means re-checking its two pairs in
  both schemes.
- **No domain package, and no app, is imported here.**

## References

- [slices/plots/AGENTS.md](../AGENTS.md)
- [apps/plots/plots-react AGENTS.md](../../../apps/plots/plots-react/AGENTS.md) — Plot's quirks, which hold here too
