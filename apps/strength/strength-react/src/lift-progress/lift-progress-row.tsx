import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { ExerciseConcept, Load } from '@wildflowerhealthio/strength-core-js'
import { Array as Arr } from 'effect'
import type { JSX } from 'react'
import { useId, useState } from 'react'

import { formatLoad, formatLoadChange, formatSetReps, formatUnit } from '../load-format.ts'
import { AttemptMark } from './attempt-mark.tsx'
import {
  isMet,
  type LiftAttempt,
  type LiftProgress,
  loadOf,
  loadValueOf,
  setRepsOf,
  unitRunsOf,
} from './lift-progress.ts'
import { LoadChart } from './load-chart.tsx'
import { LoadSparkline } from './load-sparkline.tsx'
import { workoutDateOf } from './workout-dates.ts'
import styles from './lift-progress-row.module.css'

/** The unit a run's loads are in, as a person reads it. */
const unitOfRun = (unitRun: Arr.NonEmptyReadonlyArray<LiftAttempt>): string =>
  formatUnit(Load.unitOf(loadOf(Arr.headNonEmpty(unitRun))))

/**
 * How a run moved, from its first attempt to its latest, e.g.
 * `"+90 lb since Sep 21"`; a run of one attempt says when it was.
 */
const changeAcrossOf = (unitRun: Arr.NonEmptyReadonlyArray<LiftAttempt>): string => {
  const first = Arr.headNonEmpty(unitRun)
  const latest = Arr.lastNonEmpty(unitRun)
  const since = workoutDateOf(first, { withYear: false })
  if (unitRun.length === 1) return `One workout, ${since}`
  const amount = loadValueOf(latest) - loadValueOf(first)
  return amount === 0
    ? `No change since ${since}`
    : `${formatLoadChange({ amount, unit: Load.unitOf(loadOf(latest)) })} since ${since}`
}

/** The legend for the chart's marks: dots met, rings failed. */
const MarkLegend = (): JSX.Element => (
  <p className={cn('text-body-3', styles['lift-progress-row__legend'])}>
    {[true, false].map((met) => (
      <span key={String(met)} className={styles['lift-progress-row__legend-key']}>
        <svg width={12} height={12} viewBox="0 0 12 12" aria-hidden="true" focusable="false">
          <AttemptMark x={6} y={6} radius={4} isMet={met} />
        </svg>
        {met ? 'Met' : 'Failed'}
      </span>
    ))}
  </p>
)

/**
 * One lift's row in the progress list: its name, latest load, how far the
 * load moved and a sparkline, as a button that opens a larger chart per unit
 * and the list of every attempt — the chart's reading in words.
 *
 * @remarks
 * The row speaks of the latest run of one unit (`unitRunsOf`); a lift logged
 * in two units says so, and its detail draws each unit on its own chart.
 */
const LiftProgressRow = ({
  liftProgress,
}: {
  readonly liftProgress: LiftProgress
}): JSX.Element => {
  const [expanded, setExpanded] = useState(false)
  const detailId = useId()
  const exerciseName = ExerciseConcept.nameOf(liftProgress.exercise)
  const unitRuns = unitRunsOf(liftProgress.liftAttempts)
  const latestRun = Arr.lastNonEmpty(unitRuns)
  const earlierUnits = Arr.dedupe(Arr.initNonEmpty(unitRuns).map(unitOfRun)).filter(
    (unit) => unit !== unitOfRun(latestRun)
  )
  return (
    <li className={styles['lift-progress-row']}>
      <button
        type="button"
        className={styles['lift-progress-row__summary']}
        aria-expanded={expanded}
        aria-controls={detailId}
        onClick={() => setExpanded((wasExpanded) => !wasExpanded)}
      >
        <span className={styles['lift-progress-row__text']}>
          <span className={cn('text-body-2', styles['lift-progress-row__name'])}>
            {exerciseName}
          </span>
          <span className={cn('text-body-3', styles['lift-progress-row__change'])}>
            {[changeAcrossOf(latestRun), ...earlierUnits.map((unit) => `earlier in ${unit}`)].join(
              ' · '
            )}
          </span>
        </span>
        <LoadSparkline unitRun={latestRun} />
        <span className={cn('text-body-2', styles['lift-progress-row__load'])}>
          {formatLoad(loadOf(Arr.lastNonEmpty(latestRun)))}
        </span>
        <svg
          className={cn(
            styles['lift-progress-row__chevron'],
            expanded ? styles['lift-progress-row__chevron--expanded'] : null
          )}
          width={12}
          height={12}
          viewBox="0 0 12 12"
          aria-hidden="true"
          focusable="false"
        >
          <path d="M4 2 L8 6 L4 10" />
        </svg>
      </button>
      <div id={detailId} hidden={!expanded} className={styles['lift-progress-row__detail']}>
        {unitRuns.length > 1 ? (
          <p className={cn('text-body-3', styles['lift-progress-row__note'])}>
            Logged in {unitRuns.map(unitOfRun).join(', then ')}: each unit has its own chart, and no
            load is converted.
          </p>
        ) : null}
        {unitRuns.map((unitRun) => (
          <figure
            key={Arr.headNonEmpty(unitRun).attempt.workoutProcedure.id}
            className={styles['lift-progress-row__figure']}
          >
            {unitRuns.length > 1 ? (
              <figcaption className={cn('text-body-3', styles['lift-progress-row__caption'])}>
                In {unitOfRun(unitRun)},{' '}
                {workoutDateOf(Arr.headNonEmpty(unitRun), { withYear: true })} to{' '}
                {workoutDateOf(Arr.lastNonEmpty(unitRun), { withYear: true })}
              </figcaption>
            ) : null}
            <LoadChart exerciseName={exerciseName} unitRun={unitRun} />
          </figure>
        ))}
        <MarkLegend />
        <table className={cn('text-body-3', styles['lift-progress-row__attempts'])}>
          <caption className={styles['lift-progress-row__attempts-caption']}>
            Every {exerciseName} workout, newest first
          </caption>
          <thead>
            <tr>
              <th scope="col">Date</th>
              <th scope="col">Load</th>
              <th scope="col">Reps per set</th>
              <th scope="col">Result</th>
            </tr>
          </thead>
          <tbody>
            {Arr.reverse(liftProgress.liftAttempts).map((liftAttempt) => (
              <tr key={liftAttempt.attempt.workoutProcedure.id}>
                <td>{workoutDateOf(liftAttempt, { withYear: true })}</td>
                <td>{formatLoad(loadOf(liftAttempt))}</td>
                <td>{formatSetReps(setRepsOf(liftAttempt))}</td>
                <td>{isMet(liftAttempt) ? 'Met' : 'Failed'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </li>
  )
}

export { LiftProgressRow }
