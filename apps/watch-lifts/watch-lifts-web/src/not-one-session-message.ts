import { Session, type WorkoutDue } from '@wildflowerhealthio/watch-lifts-core-js'
import { Array as Arr, Match, Option, pipe } from 'effect'

import { loadTextOf, UNIT_NAME } from './load-text.ts'

/** The name of the exercise `exerciseId` in the lifters' planned workouts, else the id. */
const exerciseNameIn = (
  lifters: ReadonlyArray<WorkoutDue.PlannedLifter>,
  exerciseId: string
): string =>
  pipe(
    lifters.flatMap(({ plannedExercises }) => plannedExercises),
    Arr.findFirst((plannedExercise) => plannedExercise.exerciseId === exerciseId),
    Option.match({ onNone: () => exerciseId, onSome: ({ name }) => name })
  )

/** Each load a refusal names, as `Ruth's Squat (61.25 kg)`. */
const loadsTextOf = (
  loads: ReadonlyArray<Session.LifterLoad>,
  lifters: ReadonlyArray<WorkoutDue.PlannedLifter>
): string =>
  loads
    .map(
      ({ lifterName, exerciseId, load }) =>
        `${lifterName}'s ${exerciseNameIn(lifters, exerciseId)} (${loadTextOf(load)})`
    )
    .join(', ')

/** What to do when two lifters' workouts do not go together; nothing for a lifter alone. */
const sendOneAloneAdvice = (lifters: ReadonlyArray<WorkoutDue.PlannedLifter>): string =>
  lifters.length > 1 ? " To send one lifter's workout alone, choose only that lifter." : ''

/**
 * Why `lifters`' workouts are not one session the watch takes
 * (`Session.make`'s refusal), in the user's terms, with what to do about it.
 */
const notOneSessionMessage = (
  notOneSession: Session.NotOneSession,
  lifters: ReadonlyArray<WorkoutDue.PlannedLifter>
): string =>
  Match.value(notOneSession).pipe(
    Match.when(
      { kind: 'NoLifterOrTooMany' },
      ({ lifterCount }) =>
        `The watch takes one or two lifters, and ${lifterCount} are chosen. Choose one or two.`
    ),
    Match.when({ kind: 'NoExerciseOrTooMany' }, ({ exerciseIds }) =>
      exerciseIds.length === 0
        ? 'The day due has no exercises, so there is nothing to send. Check the program in Strength.'
        : `${lifters.length > 1 ? 'Together these workouts have' : 'This workout has'} ` +
          `${exerciseIds.length} exercises, and the watch holds ${Session.MAX_EXERCISES}.` +
          (lifters.length > 1
            ? sendOneAloneAdvice(lifters)
            : ' Take some out of the day in Strength, then open this page again.')
    ),
    Match.when(
      { kind: 'MixedUnits' },
      ({ barUnit, loads }) =>
        `The watch takes one unit for the bar, and these loads are not all in ` +
        `${UNIT_NAME[barUnit]}: ${loadsTextOf(loads, lifters)}.${sendOneAloneAdvice(lifters)} ` +
        `${lifters.length > 1 ? 'Or change' : 'Change'} the unit of the weights in Strength.`
    ),
    Match.when(
      { kind: 'LoadNotInHalves' },
      ({ loads }) =>
        `The watch takes loads in whole and half units, and these are neither: ` +
        `${loadsTextOf(loads, lifters)}. Change them in Strength, then open this page again.`
    ),
    Match.when(
      { kind: 'PastACap' },
      ({ lifterName, exerciseId }) =>
        `${lifterName}'s ${exerciseNameIn(lifters, exerciseId)} is more than the watch holds: up ` +
        `to ${Session.MAX_SETS} sets of ${Session.MAX_REPS} reps, at up to ${Session.MAX_LOAD}. ` +
        `Change it in Strength, then open this page again.`
    ),
    Match.when(
      { kind: 'BarWeightNotSendable' },
      ({ barWeight }) => `The watch can't take a bar of ${loadTextOf(barWeight)}.`
    ),
    Match.exhaustive
  )

export { notOneSessionMessage }
