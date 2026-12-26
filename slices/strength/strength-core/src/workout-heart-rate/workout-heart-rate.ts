import { Array as Arr, DateTime, Either, Option, type ParseResult } from 'effect'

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

/** The heart rate stored of one set and of the rest after it. */
interface SetHeartRate {
  /** When the set started and ended: where its ramp up is measured from, and its recovery. */
  readonly span: ExerciseSetObservation.Span
  readonly duringSet: Option.Option<HeartRateTrace.Type>
  /** Up to the next set; `None` for the last of the workout as submitted, after which nothing is stored. */
  readonly restAfter: Option.Option<HeartRateTrace.Type>
}

/** Whether `heartRateObservation` is over the set or rest that ended at `end`. */
const endsAt =
  (end: DateTime.Utc) =>
  ({ effectivePeriod }: HeartRateObservation.Type): boolean =>
    DateTime.Equivalence(effectivePeriod.end, end)

/** Whether `heartRateObservation`'s first sample is the first there can be after `instant`. */
const startsRightAfter =
  (instant: DateTime.Utc) =>
  (heartRateObservation: HeartRateObservation.Type): boolean => {
    const { start, period } = HeartRateObservation.traceOf(heartRateObservation)
    return (
      DateTime.greaterThanOrEqualTo(start, instant) &&
      DateTime.lessThan(start, DateTime.addDuration(instant, period))
    )
  }

/**
 * The heart rate stored of each timed set of a workout, by the id of the set's
 * `Observation`; no entry for a set with none.
 *
 * @param heartRateObservations - Those of any workouts, in any order
 *
 * @remarks
 * Found by when they were measured, whole: a sequence is over one set or one
 * rest and is never cut or joined. So a set that a correction took off the
 * record leaves its own sequence unclaimed, and doesn't lend its heart rate to
 * the rest of the set before. The exception is one that began before a single
 * sample of that rest was taken: by time alone it is the rest.
 */
const forEachTimedSet = (
  { workoutProcedure, performedLifts }: PerformedWorkout.Type,
  heartRateObservations: readonly HeartRateObservation.Type[]
): ReadonlyMap<string, SetHeartRate> => {
  const ownObservations = heartRateObservations.filter(
    (heartRateObservation) =>
      HeartRateObservation.procedureIdOf(heartRateObservation) === workoutProcedure.id
  )
  const timedSets = performedLifts.flatMap(({ performedSets }) =>
    Arr.filterMap(performedSets, ({ exerciseSetObservation, timing }) =>
      Option.map(timing, ({ span }) => ({ id: exerciseSetObservation.id, span }))
    )
  )
  const [betweenSets, duringSets] = Arr.partition(ownObservations, (heartRateObservation) =>
    timedSets.some(({ span }) => endsAt(span.end)(heartRateObservation))
  )
  return new Map(
    timedSets.flatMap(({ id, span }) => {
      const setHeartRate: SetHeartRate = {
        span,
        duringSet: Option.map(
          Arr.findFirst(duringSets, endsAt(span.end)),
          HeartRateObservation.traceOf
        ),
        restAfter: Option.map(
          Arr.findFirst(betweenSets, startsRightAfter(span.end)),
          HeartRateObservation.traceOf
        ),
      }
      return Option.isSome(setHeartRate.duringSet) || Option.isSome(setHeartRate.restAfter)
        ? [[id, setHeartRate] as const]
        : []
    })
  )
}

const beatsOf = (trace: Option.Option<HeartRateTrace.Type>): readonly number[] =>
  Option.toArray(trace)
    .flatMap(HeartRateTrace.readingsOf)
    .map(({ beatsPerMinute }) => beatsPerMinute)

/**
 * The highest the heart rate got to for a set. Read over the rest after it
 * too: it goes on rising for some seconds once the set has ended.
 */
const highestOf = ({ duringSet, restAfter }: SetHeartRate): Option.Option<number> =>
  Arr.match([...beatsOf(duringSet), ...beatsOf(restAfter)], {
    onEmpty: () => Option.none(),
    onNonEmpty: (beats) => Option.some(Math.max(...beats)),
  })

/** The lowest it came down to in the rest after the set. */
const lowestAfterOf = ({ restAfter }: SetHeartRate): Option.Option<number> =>
  Arr.match(beatsOf(restAfter), {
    onEmpty: () => Option.none(),
    onNonEmpty: (beats) => Option.some(Math.min(...beats)),
  })

export { forEachTimedSet, highestOf, lowestAfterOf, observationsOf }
export type { SetHeartRate, WorkoutHeartRate as Type }
