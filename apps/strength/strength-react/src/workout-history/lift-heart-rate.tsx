import { RelativeTimeChart, SeriesLegend } from '@wildflowerhealthio/plots-figures-react'
import { RelativeTimeSeries } from '@wildflowerhealthio/plots-fundamentals'
import {
  ExerciseConcept,
  HeartRateTrace,
  type PerformedWorkout,
  WorkoutHeartRate,
} from '@wildflowerhealthio/strength-core'
import { Array as Arr, type DateTime, Option } from 'effect'
import { type JSX, useMemo } from 'react'

import styles from './lift-heart-rate.module.css'

/** A set of the lift with the heart rate stored of it. */
interface MeasuredSet {
  readonly setNumber: number
  readonly setHeartRate: WorkoutHeartRate.SetHeartRate
}

/**
 * The beats of `trace` by the time since `zero`, as a line for a set; one of no
 * points without a trace, so the sets after it keep their colours.
 */
const makeSeriesForSet = (
  { setNumber }: MeasuredSet,
  zero: DateTime.Utc,
  trace: Option.Option<HeartRateTrace.Type>
): RelativeTimeSeries.RelativeTimeSeries => ({
  id: String(setNumber),
  label: `Set ${setNumber}`,
  points: Option.match(trace, {
    onNone: () => [],
    onSome: (measured) =>
      RelativeTimeSeries.pointsSince(
        zero,
        measured.samples.map((sample, index) => ({
          time: HeartRateTrace.sampledAt(measured, index),
          value: Option.getOrNull(sample),
        }))
      ),
  }),
})

/** Each set's ramp up, from its start. */
const duringSetSeriesOf = (
  measuredSets: readonly MeasuredSet[]
): readonly RelativeTimeSeries.RelativeTimeSeries[] =>
  measuredSets.map((measuredSet) =>
    makeSeriesForSet(
      measuredSet,
      measuredSet.setHeartRate.span.start,
      measuredSet.setHeartRate.duringSet
    )
  )

/** Each set's recovery, from its end. */
const restAfterSeriesOf = (
  measuredSets: readonly MeasuredSet[]
): readonly RelativeTimeSeries.RelativeTimeSeries[] =>
  measuredSets.map((measuredSet) =>
    makeSeriesForSet(
      measuredSet,
      measuredSet.setHeartRate.span.end,
      measuredSet.setHeartRate.restAfter
    )
  )

/**
 * The sets' ramps up beside their recoveries, on one value scale under one legend.
 * A chart with no reading is left out.
 */
const SetHeartRateCharts = ({
  measuredSets,
}: {
  readonly measuredSets: readonly MeasuredSet[]
}): JSX.Element | null => {
  const duringSet = useMemo(() => duringSetSeriesOf(measuredSets), [measuredSets])
  const restAfter = useMemo(() => restAfterSeriesOf(measuredSets), [measuredSets])
  const valueExtent = useMemo(
    () => RelativeTimeSeries.valueExtentOf([...duringSet, ...restAfter]),
    [duringSet, restAfter]
  )
  if (valueExtent === null) return null
  return (
    <>
      <SeriesLegend series={duringSet} />
      <div className={styles['lift-heart-rate__charts']}>
        {[
          { title: 'During the set', series: duringSet },
          { title: 'Resting after it', series: restAfter },
        ]
          .filter(({ series }) => RelativeTimeSeries.valueExtentOf(series) !== null)
          .map(({ title, series }) => (
            <RelativeTimeChart
              key={title}
              title={title}
              series={series}
              unit="bpm"
              valueExtent={valueExtent}
            />
          ))}
      </div>
    </>
  )
}

/** A number of beats; a dash where there is none. */
const BeatsText = ({ beats }: { readonly beats: Option.Option<number> }): JSX.Element => (
  <>{Option.getOrElse(beats, () => '–')}</>
)

/**
 * The lifter's heart rate over a lift: each set's ramp up and recovery drawn
 * over the others', then for each set how high it got and how far it came down
 * before the next. Nothing where none was measured.
 */
const LiftHeartRate = ({
  performedLift: { exercise, performedSets },
  setHeartRates,
}: {
  readonly performedLift: PerformedWorkout.PerformedLift
  /** By the id of the set's `Observation` (`WorkoutHeartRate.forEachTimedSet`). */
  readonly setHeartRates: ReadonlyMap<string, WorkoutHeartRate.SetHeartRate>
}): JSX.Element | null => {
  const measuredSets = useMemo(
    () =>
      Arr.filterMap(performedSets, ({ setNumber, exerciseSetObservation }) =>
        Option.map(
          Option.fromNullable(setHeartRates.get(exerciseSetObservation.id)),
          (setHeartRate): MeasuredSet => ({ setNumber, setHeartRate })
        )
      ),
    [performedSets, setHeartRates]
  )
  if (measuredSets.length === 0) return null
  return (
    <section
      className={styles['lift-heart-rate']}
      aria-label={`${ExerciseConcept.nameOf(exercise)} heart rate`}
    >
      <h4 className={styles['lift-heart-rate__heading']}>Heart rate, bpm</h4>
      <SetHeartRateCharts measuredSets={measuredSets} />
      <table className={styles['lift-heart-rate__table']}>
        <thead>
          <tr>
            <th scope="col">Set</th>
            <th scope="col">Highest</th>
            <th scope="col">Down to, resting after</th>
          </tr>
        </thead>
        <tbody>
          {measuredSets.map(({ setNumber, setHeartRate }) => (
            <tr key={setNumber}>
              <td>{setNumber}</td>
              <td>
                <BeatsText beats={WorkoutHeartRate.highestOf(setHeartRate)} />
              </td>
              <td>
                <BeatsText beats={WorkoutHeartRate.lowestAfterOf(setHeartRate)} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}

export { LiftHeartRate }
