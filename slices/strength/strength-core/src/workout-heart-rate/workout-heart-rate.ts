import { Array as Arr, Either, Option, type ParseResult } from 'effect'

import type * as ExerciseSetObservation from '../exercise-set-observation/exercise-set-observation.ts'
import type * as ExerciseConcept from '../exercise/exercise-concept.ts'
import * as HeartRateObservation from '../heart-rate-observation/heart-rate-observation.ts'
import * as HeartRateTrace from '../heart-rate-trace/heart-rate-trace.ts'
import * as PerformedWorkout from '../performed-workout/performed-workout.ts'

/** The heart rate measured over a workout, and the id to store each part of it under. */
interface WorkoutHeartRate {
  readonly trace: HeartRateTrace.Type
  /** The id of the `index`th observation, from 0, lift by lift in the workout's order: the same on every attempt. */
  readonly mintId: (index: number) => string
}

/** A set of a workout or a rest in it, and when it was. */
interface SetOrRest {
  readonly during: HeartRateObservation.During
  readonly span: ExerciseSetObservation.Span
}

/**
 * The rest before a timed set of `exercise`, and the exercise it was after:
 * the lift's own, or the lift before's; `None` when that isn't known.
 */
const restBefore = (
  setTiming: PerformedWorkout.SetTiming,
  exercise: ExerciseConcept.Type
): Option.Option<SetOrRest> =>
  Option.zipWith(
    PerformedWorkout.restSpanBefore(setTiming),
    setTiming.timeBefore,
    (span, timeBefore) => ({
      during: {
        kind: 'rest',
        previousExercise:
          timeBefore._tag === 'RestAfterLift' ? timeBefore.previousExercise : exercise,
      },
      span,
    })
  )

/** Each timed set of the workout and each rest before one, lift by lift. */
const setsAndRestsOf = ({ performedLifts }: PerformedWorkout.Type): readonly SetOrRest[] =>
  performedLifts.flatMap(({ exercise, performedSets }) =>
    performedSets.flatMap(({ timing }) =>
      Option.match(timing, {
        onNone: (): readonly SetOrRest[] => [],
        onSome: (setTiming) => [
          ...Option.toArray(restBefore(setTiming, exercise)),
          { during: { kind: 'set' as const, exercise }, span: setTiming.span },
        ],
      })
    )
  )

/**
 * The heart rate over each set of the workout and over each rest between two,
 * an observation of its own for each: what `trace` holds of the sets and rests
 * Strength shows (`PerformedWorkout`).
 *
 * @returns The observations; none for a set that isn't timed, for a rest that
 *   isn't known, or where `trace` has no reading
 */
const observationsOf = (
  { trace, mintId }: WorkoutHeartRate,
  performedWorkout: PerformedWorkout.Type
): Either.Either<readonly HeartRateObservation.Type[], ParseResult.ParseError> =>
  Either.all(
    Arr.filterMap(setsAndRestsOf(performedWorkout), ({ during, span }) =>
      Option.map(HeartRateTrace.within(trace, span), (part) => ({ during, part, end: span.end }))
    ).map(({ during, part, end }, index) =>
      HeartRateObservation.make({
        observationId: mintId(index),
        workoutProcedure: performedWorkout.workoutProcedure,
        during,
        trace: part,
        end,
      })
    )
  )

export { observationsOf }
export type { WorkoutHeartRate as Type }
