/**
 * Figures over `plots-fundamentals`' vocabulary that more than one app draws,
 * and the hooks that mount an Observable Plot figure in React. Plots' own chart
 * and controls are `apps/plots/plots-react`'s.
 *
 * @packageDocumentation
 */
export { ElapsedCurvesChart, type ElapsedCurvesChartProps } from './elapsed-curves-chart.tsx'

export {
  FALLBACK_WIDTH,
  usePlot,
  usePlotContainer,
  type PlotContainer,
  type PlotFigure,
} from './use-plot.ts'
