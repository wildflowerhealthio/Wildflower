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
- **Series in an order wear the theme's ordered colours.** The six
  `--color-ordered-N` tokens, red to purple, then red again from the seventh;
  the four `--color-series-N` colours tell apart things in no order.
  Neighbours, purple to red too, are apart for normal and colour-blind vision.
  The light ochre is below 3:1 on the card, so the legend names every series
  and a caller with exact values gives them in a table.
- **No domain package, and no app, is imported here.**

## References

- [slices/plots/AGENTS.md](../AGENTS.md)
- [apps/plots/plots-react AGENTS.md](../../../apps/plots/plots-react/AGENTS.md) — Plot's quirks, which hold here too
