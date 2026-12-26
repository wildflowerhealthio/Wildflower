import type { RelativeTimeSeries } from '@wildflowerhealthio/plots-fundamentals'
import type { JSX } from 'react'

import { seriesStrokeAt } from './series-stroke.ts'
import styles from './series-legend.module.css'

interface SeriesLegendProps {
  /** Those of the charts it is the legend of, in the same order: a series' colour is its place in it. */
  readonly series: readonly RelativeTimeSeries.RelativeTimeSeries[]
}

/** Which line is which: each series' label beside its colour, in order. */
const SeriesLegend = ({ series }: SeriesLegendProps): JSX.Element => (
  <ul className={styles['series-legend']}>
    {series.map(({ id, label }, index) => (
      <li key={id} className={styles['series-legend__series']}>
        <span
          className={styles['series-legend__swatch']}
          style={{ backgroundColor: seriesStrokeAt(index, series.length) }}
          aria-hidden="true"
        />
        {label}
      </li>
    ))}
  </ul>
)

export { SeriesLegend }
export type { SeriesLegendProps }
