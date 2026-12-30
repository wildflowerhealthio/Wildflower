import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { StatusBadge } from '@wildflowerhealthio/react-tundraish'
import {
  ExerciseConcept,
  ExerciseRequest,
  PerformedWorkout,
  type WorkoutHeartRate,
} from '@wildflowerhealthio/strength-core'
import { Array as Arr, Match, Option, pipe } from 'effect'
import { Fragment, type JSX } from 'react'

import { formatRest } from '../duration-format.ts'
import { formatLoad, notCleanSetsInWords } from '../load-format.ts'
import { FewSetsTimedLine } from './few-sets-timed-line.tsx'
import { LiftHeartRate } from './lift-heart-rate.tsx'
import { SetTimesTable } from './set-times-table.tsx'
import { TimeStrip } from './time-strip.tsx'
import styles from './performed-lift-row.module.css'

const OutcomeBadge = ({ outcome }: { readonly outcome: PerformedWorkout.Outcome }): JSX.Element =>
  Match.value(outcome).pipe(
    Match.when('met', () => <StatusBadge tone="success">Met</StatusBadge>),
    Match.when('failed', () => <StatusBadge tone="danger">Failed</StatusBadge>),
    Match.when('skipped', () => <StatusBadge tone="neutral">Skipped</StatusBadge>),
    Match.exhaustive
  )

/** The reps of each set, those that fell short in red and those not clean dotted under: "5/5/5/4/3". */
const SetReps = ({
  performedSets,
}: {
  readonly performedSets: readonly PerformedWorkout.PerformedSet[]
}): JSX.Element => (
  <span className={styles['performed-lift-row__reps']}>
    {performedSets.length === 0
      ? 'No sets'
      : performedSets.map((performedSet) => (
          <Fragment key={performedSet.setNumber}>
            {performedSet.setNumber > 1 ? (
              <span className={styles['performed-lift-row__slash']}>/</span>
            ) : null}
            <span
              className={cn(
                performedSet.isShort ? styles['performed-lift-row__short-reps'] : null,
                PerformedWorkout.isClean(performedSet)
                  ? null
                  : styles['performed-lift-row__not-clean-reps']
              )}
            >
              {PerformedWorkout.repsOf(performedSet)}
            </span>
          </Fragment>
        ))}
  </span>
)

/** The one number beside a closed drawing: the rest before the first set that fell short, "1:35 before the 4". */
const ShortSetNote = ({
  performedLift,
}: {
  readonly performedLift: PerformedWorkout.PerformedLift
}): JSX.Element | null =>
  PerformedWorkout.firstShortSetWithRest(performedLift).pipe(
    Option.flatMap((performedSet) =>
      Option.map(PerformedWorkout.restInLiftBefore(performedSet), (rest) => (
        // The drawing beside it says every rest in words.
        <span key="note" className={styles['performed-lift-row__note']} aria-hidden="true">
          <span className={styles['performed-lift-row__note-rest']}>{formatRest(rest)}</span> before
          the {PerformedWorkout.repsOf(performedSet)}
        </span>
      ))
    ),
    Option.getOrNull
  )

/** Which sets were not clean, in a line under the reps: "set 4 not clean". */
const NotCleanNote = ({
  performedSets,
}: {
  readonly performedSets: readonly PerformedWorkout.PerformedSet[]
}): JSX.Element | null => {
  const notCleanSetNumbers: readonly number[] = performedSets
    .filter((performedSet) => !PerformedWorkout.isClean(performedSet))
    .map(({ setNumber }) => setNumber)
  return pipe(
    notCleanSetNumbers,
    Option.liftPredicate(Arr.isNonEmptyReadonlyArray),
    Option.map((setNumbers) => (
      <p key="not-clean" className={styles['performed-lift-row__not-clean-note']}>
        {notCleanSetsInWords(setNumbers)}
      </p>
    )),
    Option.getOrNull
  )
}

/**
 * One lift of a workout in the history: its name, load, reps and outcome. With
 * two timed sets or more its reps are drawn on a line of time under its name
 * ({@link TimeStrip}). Under the reps, a line says which sets were not clean.
 * `expanded`, the drawing stays and how long each set took and the rest
 * before it come under it, and the heart rate of the sets that have one
 * ({@link LiftHeartRate}).
 */
const PerformedLiftRow = ({
  performedLift,
  setHeartRates,
  expanded,
}: {
  readonly performedLift: PerformedWorkout.PerformedLift
  readonly setHeartRates: ReadonlyMap<string, WorkoutHeartRate.SetHeartRate>
  readonly expanded: boolean
}): JSX.Element => {
  const { exercise, exerciseRequest, outcome, performedSets } = performedLift
  // One timed set has no other to be drawn a rest from.
  const isDrawn = performedSets.filter(PerformedWorkout.isTimed).length >= 2
  return (
    <li className={styles['performed-lift-row']}>
      <div
        className={cn(
          styles['performed-lift-row__summary'],
          isDrawn ? styles['performed-lift-row__summary--over-drawing'] : null
        )}
      >
        <span className={styles['performed-lift-row__name']}>
          {ExerciseConcept.nameOf(exercise)}
        </span>{' '}
        {exerciseRequest.pipe(
          Option.map((asked) => (
            <span key="load" className={styles['performed-lift-row__load']}>
              {formatLoad(ExerciseRequest.loadOf(asked))}
            </span>
          )),
          Option.getOrNull
        )}{' '}
        {isDrawn ? null : <SetReps performedSets={performedSets} />}{' '}
        {outcome.pipe(
          Option.map((known) => (
            <span key="outcome" className={styles['performed-lift-row__outcome']}>
              <OutcomeBadge outcome={known} />
            </span>
          )),
          Option.getOrNull
        )}
      </div>
      {isDrawn ? (
        <div className={styles['performed-lift-row__drawing']}>
          <TimeStrip performedSets={performedSets} />
          {expanded ? null : <ShortSetNote performedLift={performedLift} />}
        </div>
      ) : null}
      <NotCleanNote performedSets={performedSets} />
      {isDrawn && expanded ? <SetTimesTable performedLift={performedLift} /> : null}
      {expanded && !isDrawn ? <FewSetsTimedLine performedSets={performedSets} /> : null}
      {expanded ? (
        <LiftHeartRate performedLift={performedLift} setHeartRates={setHeartRates} />
      ) : null}
    </li>
  )
}

export { PerformedLiftRow }
