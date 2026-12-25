# AGENTS.md — slices/plots/plots-figures-react

Figures over [`plots-fundamentals`](../plots-fundamentals/AGENTS.md)'
vocabulary that more than one app draws, and the hooks that mount an Observable
Plot figure in React.

- `src/use-plot.ts` — `usePlotContainer` measures the container a figure
  mounts into, and `usePlot` mounts the figure there and redraws it at that
  width. Two hooks so a chart knows its width before it builds its marks.

## Rules

- **It decides nothing about what a curve means.** Domains, ticks and how far
  along the order a member is are fundamentals'; which readings make a curve,
  and what it is called, the app's.
- **No domain package, and no app, is imported here.**

## References

- [slices/plots/AGENTS.md](../AGENTS.md)
- [apps/plots/plots-react AGENTS.md](../../../apps/plots/plots-react/AGENTS.md) — Plot's quirks, which hold here too
