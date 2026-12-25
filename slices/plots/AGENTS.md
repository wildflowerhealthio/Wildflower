# AGENTS.md — slices/plots

What more than one app draws charts with. The Plots app, and what only it uses,
is [`apps/plots`](../../apps/plots/AGENTS.md); Strength draws a lift's heart rate
with what is here.

- [`plots-fundamentals`](./plots-fundamentals/AGENTS.md) — the plot vocabulary
  and chart math: series, value axes, the crosshair, and curves by elapsed time.
  No DOM, no domain.
- [`plots-figures-react`](./plots-figures-react/AGENTS.md) — figures over it in
  React, and the hooks that mount an Observable Plot figure.
