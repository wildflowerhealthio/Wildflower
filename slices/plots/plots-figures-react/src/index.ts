/**
 * Figures over `plots-fundamentals`' vocabulary that more than one app draws,
 * and the hooks that mount an Observable Plot figure in React. Plots' own chart
 * and controls are `apps/plots/plots-react`'s.
 *
 * Laid out by atomic-design tier: `atoms/` and `molecules/`. An arrangement of
 * them is the app's that shows it.
 *
 * @packageDocumentation
 */
export { SeriesLegend, type SeriesLegendProps } from './atoms/series-legend.tsx'
export { RelativeTimeChart, type RelativeTimeChartProps } from './molecules/relative-time-chart.tsx'

export {
  FALLBACK_WIDTH,
  usePlot,
  usePlotContainer,
  type PlotContainer,
  type PlotFigure,
} from './use-plot.ts'
