import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { ExerciseConcept, LiftProgress } from '@wildflowerhealthio/strength-core'
import { Array as Arr, type DateTime, Option, pipe } from 'effect'
import type { JSX } from 'react'
import { Fragment, useId, useState } from 'react'

import { ExpandChevron } from '../expand-chevron.tsx'
import {
  formatLoad,
  formatLoadChange,
  formatSetReps,
  formatUnit,
  notCleanSetsInWords,
} from '../load-format.ts'
import { AttemptMark } from './attempt-mark.tsx'
import { LoadChart } from './load-chart.tsx'
import { LoadSparkline } from './load-sparkline.tsx'
import { workoutDateAsOf, workoutDateOf } from './workout-dates.ts'
import styles from './lift-progress-row.module.css'

/** The unit a run's loads are in, as a person reads it. */
const unitNameOfRun = (unitRun: LiftProgress.UnitRun): string =>
  formatUnit(LiftProgress.unitOfRun(unitRun))

/**
 * How a lift's latest run of one unit moved, from its first attempt to its
 * latest, as read on `now`: `"+90 lb since Sep 21"`, or, when the lift was
 * logged in another unit before, `"+10 kg since moving to kg on Mar 3"`; a
 * run within one workout says when it was.
 */
const changeAcrossLatestRunOf = ({
  now,
  unitRuns,
}: {
  readonly now: DateTime.Utc
  readonly unitRuns: Arr.NonEmptyReadonlyArray<LiftProgress.UnitRun>
}): string => {
  const latestRun = Arr.lastNonEmpty(unitRuns)
  const first = Arr.headNonEmpty(latestRun)
  const latest = Arr.lastNonEmpty(latestRun)
  const date = workoutDateAsOf({ now, judgedAttempt: first })
  const unitName = unitNameOfRun(latestRun)
  if (LiftProgress.workoutProcedureOf(first).id === LiftProgress.workoutProcedureOf(latest).id) {
    return unitRuns.length === 1 ? `One workout, ${date}` : `One workout in ${unitName}, ${date}`
  }
  const since = unitRuns.length === 1 ? `since ${date}` : `since moving to ${unitName} on ${date}`
  const amount = LiftProgress.loadValueOf(latest) - LiftProgress.loadValueOf(first)
  return amount === 0
    ? `No change ${since}`
    : `${formatLoadChange({ amount, unit: LiftProgress.unitOfRun(latestRun) })} ${since}`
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
 * load moved and a sparkline, as a button that opens a chart per run of one
 * unit and the list of every attempt — the chart's reading in words.
 *
 * @remarks
 * The row speaks of the latest run of one unit (`LiftProgress.unitRunsOf`),
 * and says so when the lift was logged in another unit before; its detail
 * draws each run on its own chart, in time order. When one workout holds two
 * attempts at the lift, which only another app writes, the latest load and the
 * change follow the order the workout lists their `ExerciseRequest`s in, which
 * need not be the order they were lifted in.
 */
const LiftProgressRow = ({
  now,
  liftProgress,
}: {
  readonly now: DateTime.Utc
  readonly liftProgress: LiftProgress.Type
}): JSX.Element => {
  const [expanded, setExpanded] = useState(false)
  const detailId = useId()
  const exerciseName = ExerciseConcept.nameOf(liftProgress.exercise)
  const unitRuns = LiftProgress.unitRunsOf(liftProgress)
  const latestRun = Arr.lastNonEmpty(unitRuns)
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
            {changeAcrossLatestRunOf({ now, unitRuns })}
          </span>
        </span>
        <LoadSparkline unitRun={latestRun} />
        <span className={cn('text-body-2', styles['lift-progress-row__load'])}>
          {formatLoad(LiftProgress.loadOf(Arr.lastNonEmpty(latestRun)))}
        </span>
        <ExpandChevron expanded={expanded} />
      </button>
      <div id={detailId} hidden={!expanded} className={styles['lift-progress-row__detail']}>
        {unitRuns.length > 1 ? (
          <p className={cn('text-body-3', styles['lift-progress-row__note'])}>
            Logged in {unitRuns.map(unitNameOfRun).join(', then ')}: each run of one unit has its
            own chart, in time order, and no load is converted.
          </p>
        ) : null}
        {unitRuns.map((unitRun) => (
          <figure
            key={LiftProgress.attemptIdOf(Arr.headNonEmpty(unitRun))}
            className={styles['lift-progress-row__figure']}
          >
            {unitRuns.length > 1 ? (
              <figcaption className={cn('text-body-3', styles['lift-progress-row__caption'])}>
                In {unitNameOfRun(unitRun)},{' '}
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
            {Arr.reverse(liftProgress.judgedAttempts).map((judgedAttempt) => (
              <tr key={LiftProgress.attemptIdOf(judgedAttempt)}>
                <td className={styles['lift-progress-row__attempt-date']}>
                  {workoutDateOf(judgedAttempt, { withYear: true })}
                </td>
                <td className={styles['lift-progress-row__attempt-load']}>
                  {formatLoad(LiftProgress.loadOf(judgedAttempt))}
                </td>
                <td>
                  {formatSetReps(LiftProgress.setRepsOf(judgedAttempt))}
                  {pipe(
                    LiftProgress.notCleanSetNumbersOf(judgedAttempt),
                    Option.liftPredicate(Arr.isNonEmptyReadonlyArray),
                    Option.map((notCleanSetNumbers) => (
                      <Fragment key="not-clean">
                        {' '}
                        <span className={styles['lift-progress-row__not-clean']}>
                          {notCleanSetsInWords(notCleanSetNumbers)}
                        </span>
                      </Fragment>
                    )),
                    Option.getOrNull
                  )}
                </td>
                <td>{LiftProgress.isMet(judgedAttempt) ? 'Met' : 'Failed'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </li>
  )
}

export { LiftProgressRow }
