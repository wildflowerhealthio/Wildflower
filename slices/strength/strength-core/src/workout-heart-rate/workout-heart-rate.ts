import {
  Array as Arr,
  DateTime,
  Either,
  Option,
  type ParseResult,
  pipe,
  Record as EffectRecord,
} from 'effect'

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

/**
 * When the lifter warmed up for each lift of a workout, before their first set
 * of it, by the id of the lift's `ServiceRequest`
 * (`PerformedWorkout.PerformedLift.serviceRequestId`); a lift they did not
 * warm up for is absent.
 */
type WarmUpSpans = EffectRecord.ReadonlyRecord<string, ExerciseSetObservation.Span>

/** A set of a workout, a rest in it or a warm-up, and when it was. */
interface SetOrRest {
  readonly during: HeartRateObservation.During
  readonly span: ExerciseSetObservation.Span
}

/** Whether `inner` lies within `outer`, ends included. */
const isWithin = (
  inner: ExerciseSetObservation.Span,
  outer: ExerciseSetObservation.Span
): boolean =>
  DateTime.greaterThanOrEqualTo(inner.start, outer.start) &&
  DateTime.lessThanOrEqualTo(inner.end, outer.end)

/** Whether two spans share any time, more than an instant where one ends as the other starts. */
const overlap = (one: ExerciseSetObservation.Span, other: ExerciseSetObservation.Span): boolean =>
  DateTime.lessThan(one.start, other.end) && DateTime.greaterThan(one.end, other.start)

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

/** Each timed set of a lift and each rest before one, in the order done. */
const setsAndRestsOfLift = ({
  exercise,
  performedSets,
}: PerformedWorkout.PerformedLift): readonly SetOrRest[] =>
  performedSets.flatMap(({ timing }) =>
    Option.match(timing, {
      onNone: (): readonly SetOrRest[] => [],
      onSome: (setTiming) => [
        ...Option.toArray(restBefore(setTiming, exercise)),
        { during: { kind: 'set' as const, exercise }, span: setTiming.span },
      ],
    })
  )

/**
 * The lift's warm-up, when a set follows it: the lift has a set, and the
 * warm-up overlaps no timed set of the workout and ends before every timed set
 * of the lift starts. A warm-up no set follows is not stored.
 */
const warmUpOf = ({
  warmUpSpans,
  workoutSpans,
  performedLift: { serviceRequestId, performedSets },
}: {
  readonly warmUpSpans: WarmUpSpans
  readonly workoutSpans: readonly ExerciseSetObservation.Span[]
  readonly performedLift: PerformedWorkout.PerformedLift
}): Option.Option<ExerciseSetObservation.Span> =>
  pipe(
    EffectRecord.get(warmUpSpans, serviceRequestId),
    Option.filter(() => Arr.isNonEmptyReadonlyArray(performedSets)),
    Option.filter((warmUp) => !workoutSpans.some((setSpan) => overlap(warmUp, setSpan))),
    Option.filter(
      (warmUp) =>
        !performedSets.some(({ timing }) =>
          Option.exists(timing, ({ span }) => DateTime.lessThan(span.start, warmUp.end))
        )
    )
  )

/**
 * The lift's sets and rests with its warm-up among them. The rest it lies in,
 * from the lift before, ends where it starts; and the rest after it runs to the
 * lift's first set, when that is timed and no other set is between the two.
 */
const withWarmUp = ({
  workoutSpans,
  performedLift: { exercise, performedSets },
  warmUp,
  setsAndRests,
}: {
  readonly workoutSpans: readonly ExerciseSetObservation.Span[]
  readonly performedLift: PerformedWorkout.PerformedLift
  readonly warmUp: ExerciseSetObservation.Span
  readonly setsAndRests: readonly SetOrRest[]
}): readonly SetOrRest[] => {
  const restAfterWarmUp = pipe(
    Arr.head(performedSets),
    Option.flatMap(({ timing }) => timing),
    Option.map(({ span }): ExerciseSetObservation.Span => ({ start: warmUp.end, end: span.start })),
    Option.filter((rest) => !workoutSpans.some((setSpan) => overlap(rest, setSpan)))
  )
  const warmUpAndRestAfter: readonly SetOrRest[] = [
    { during: { kind: 'warm-up', exercise }, span: warmUp },
    ...Option.toArray(
      Option.map(restAfterWarmUp, (span): SetOrRest => ({
        during: { kind: 'rest-after-warm-up', exercise },
        span,
      }))
    ),
  ]
  return Option.match(
    Arr.findFirstIndex(
      setsAndRests,
      ({ during, span }) => during.kind === 'rest' && isWithin(warmUp, span)
    ),
    {
      onNone: () => [...warmUpAndRestAfter, ...setsAndRests],
      onSome: (restIndex) =>
        setsAndRests.flatMap((setOrRest, index) =>
          index === restIndex
            ? [
                { ...setOrRest, span: { start: setOrRest.span.start, end: warmUp.start } },
                ...warmUpAndRestAfter,
              ]
            : [setOrRest]
        ),
    }
  )
}

/** Each timed set of the workout, each rest before one and each warm-up a set follows, lift by lift. */
const setsAndRestsOf = (
  { performedLifts }: PerformedWorkout.Type,
  warmUpSpans: WarmUpSpans
): readonly SetOrRest[] => {
  const workoutSpans = performedLifts.flatMap(({ performedSets }) =>
    Arr.filterMap(performedSets, ({ timing }) => Option.map(timing, ({ span }) => span))
  )
  return performedLifts.flatMap((performedLift) => {
    const setsAndRests = setsAndRestsOfLift(performedLift)
    return Option.match(warmUpOf({ warmUpSpans, workoutSpans, performedLift }), {
      onNone: () => setsAndRests,
      onSome: (warmUp) => withWarmUp({ workoutSpans, performedLift, warmUp, setsAndRests }),
    })
  })
}

/**
 * The heart rate over each set of the workout, over each rest between two and
 * over each warm-up before a lift, an observation of its own for each: what
 * `trace` holds of the sets and rests Strength shows (`PerformedWorkout`), and
 * of the warm-ups in `warmUpSpans`.
 *
 * @returns The observations; none for a set that isn't timed, for a rest that
 *   isn't known, for a warm-up no set follows, or where `trace` has no reading
 */
const observationsOf = ({
  workoutHeartRate: { trace, mintId },
  performedWorkout,
  warmUpSpans,
}: {
  readonly workoutHeartRate: WorkoutHeartRate
  readonly performedWorkout: PerformedWorkout.Type
  readonly warmUpSpans: WarmUpSpans
}): Either.Either<readonly HeartRateObservation.Type[], ParseResult.ParseError> =>
  Either.all(
    Arr.filterMap(setsAndRestsOf(performedWorkout, warmUpSpans), ({ during, span }) =>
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
  /**
   * Up to the next set, or to the warm-up before it; `None` for the last of the
   * workout as submitted, after which nothing is stored.
   */
  readonly restAfter: Option.Option<HeartRateTrace.Type>
}

/** Whether `heartRateObservation` is over what ended at `end`. */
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
 * Found by when they were measured, whole: a sequence is over one set, one
 * rest or one warm-up, as its component says, and is never cut or joined. So
 * a set that a correction took off the record leaves its own sequence
 * unclaimed, and never lends its heart rate to the rest of the set before; and
 * the rest after a lift's last set ends where a warm-up for the next starts.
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
  const overSets = ownObservations.filter(
    (heartRateObservation) =>
      !HeartRateObservation.isOverRest(heartRateObservation) &&
      !HeartRateObservation.isOverWarmUp(heartRateObservation)
  )
  const overRests = ownObservations.filter(HeartRateObservation.isOverRest)
  return new Map(
    timedSets.flatMap(({ id, span }) => {
      const setHeartRate: SetHeartRate = {
        span,
        duringSet: Option.map(
          Arr.findFirst(overSets, endsAt(span.end)),
          HeartRateObservation.traceOf
        ),
        restAfter: Option.map(
          Arr.findFirst(overRests, startsRightAfter(span.end)),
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
export type { SetHeartRate, WarmUpSpans, WorkoutHeartRate as Type }
