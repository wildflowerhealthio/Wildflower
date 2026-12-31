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
type WarmUpSpansByServiceRequestId = EffectRecord.ReadonlyRecord<
  string,
  ExerciseSetObservation.Span
>

/** What the heart rate is cut by: a set of a workout, a rest in it or a warm-up, and when it was. */
interface MeasuredSpan {
  readonly during: HeartRateObservation.During
  readonly span: ExerciseSetObservation.Span
}

/** Whether `inner` lies inside `outer`, ends included. */
const liesInside = (
  inner: ExerciseSetObservation.Span,
  outer: ExerciseSetObservation.Span
): boolean =>
  DateTime.greaterThanOrEqualTo(inner.start, outer.start) &&
  DateTime.lessThanOrEqualTo(inner.end, outer.end)

/**
 * The rest before a timed set of `exercise`, and the exercise it was after:
 * the lift's own, or the lift before's; `None` when that isn't known.
 */
const restBefore = (
  setTiming: PerformedWorkout.SetTiming,
  exercise: ExerciseConcept.Type
): Option.Option<MeasuredSpan> =>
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
}: PerformedWorkout.PerformedLift): readonly MeasuredSpan[] =>
  performedSets.flatMap(({ timing }) =>
    Option.match(timing, {
      onNone: (): readonly MeasuredSpan[] => [],
      onSome: (setTiming) => [
        ...Option.toArray(restBefore(setTiming, exercise)),
        { during: { kind: 'set' as const, exercise }, span: setTiming.span },
      ],
    })
  )

/**
 * The lift's warm-up and the start of the lift's first set, when the warm-up
 * ends no sooner than it starts, that set is timed, and no timed set of the
 * workout lies anywhere from the warm-up's start to it
 * (`PerformedWorkout.uninterruptedTimeBetween`). A warm-up span that runs
 * backwards is not stored, as the page leaves out a time a clock set back
 * made (`WorkoutSubmission.fromWaiting`): nothing says when it was. So the warm-up overlaps
 * no set, and the one stored rest it can lie in is the rest before that first
 * set. Any other warm-up is not stored: one before an untimed first set may
 * lie in another lift's rest, and none is known to be followed by a set.
 */
const warmUpOf = ({
  warmUpSpans,
  workoutSpans,
  performedLift: { serviceRequestId, performedSets },
}: {
  readonly warmUpSpans: WarmUpSpansByServiceRequestId
  readonly workoutSpans: readonly ExerciseSetObservation.Span[]
  readonly performedLift: PerformedWorkout.PerformedLift
}): Option.Option<{
  readonly warmUp: ExerciseSetObservation.Span
  readonly firstSetStart: DateTime.Utc
}> =>
  pipe(
    Option.Do,
    Option.bind('warmUp', () =>
      Option.filter(EffectRecord.get(warmUpSpans, serviceRequestId), ({ start, end }) =>
        DateTime.lessThanOrEqualTo(start, end)
      )
    ),
    Option.bind('firstSetTiming', () =>
      Option.flatMap(Arr.head(performedSets), ({ timing }) => timing)
    ),
    Option.filter(
      ({ warmUp, firstSetTiming }) =>
        DateTime.lessThanOrEqualTo(warmUp.end, firstSetTiming.span.start) &&
        Option.isSome(
          PerformedWorkout.uninterruptedTimeBetween(workoutSpans, {
            from: warmUp.start,
            to: firstSetTiming.span.start,
          })
        )
    ),
    Option.map(({ warmUp, firstSetTiming }) => ({
      warmUp,
      firstSetStart: firstSetTiming.span.start,
    }))
  )

/**
 * The lift's sets and rests with its warm-up among them: in place of the rest
 * before the first set, when that is stored, the part of it before the
 * warm-up, the warm-up, and the rest from its end to the first set.
 */
const withWarmUp = ({
  performedLift: { exercise },
  warmUp,
  firstSetStart,
  setsAndRests,
}: {
  readonly performedLift: PerformedWorkout.PerformedLift
  readonly warmUp: ExerciseSetObservation.Span
  readonly firstSetStart: DateTime.Utc
  readonly setsAndRests: readonly MeasuredSpan[]
}): readonly MeasuredSpan[] => {
  const warmUpAndRestAfter: readonly MeasuredSpan[] = [
    { during: { kind: 'warm-up', exercise }, span: warmUp },
    {
      during: { kind: 'rest-after-warm-up', exercise },
      span: { start: warmUp.end, end: firstSetStart },
    },
  ]
  return Option.match(
    Arr.findFirstIndex(
      setsAndRests,
      ({ during, span }) => during.kind === 'rest' && liesInside(warmUp, span)
    ),
    {
      onNone: () => [...warmUpAndRestAfter, ...setsAndRests],
      onSome: (restIndex) =>
        setsAndRests.flatMap((measuredSpan, index) =>
          index === restIndex
            ? [
                { ...measuredSpan, span: { start: measuredSpan.span.start, end: warmUp.start } },
                ...warmUpAndRestAfter,
              ]
            : [measuredSpan]
        ),
    }
  )
}

/** Each timed set of the workout, each rest before one and each warm-up stored, lift by lift. */
const measuredSpansOf = (
  { performedLifts }: PerformedWorkout.Type,
  warmUpSpans: WarmUpSpansByServiceRequestId
): readonly MeasuredSpan[] => {
  const workoutSpans = performedLifts.flatMap(({ performedSets }) =>
    Arr.filterMap(performedSets, ({ timing }) => Option.map(timing, ({ span }) => span))
  )
  return performedLifts.flatMap((performedLift) => {
    const setsAndRests = setsAndRestsOfLift(performedLift)
    return Option.match(warmUpOf({ warmUpSpans, workoutSpans, performedLift }), {
      onNone: () => setsAndRests,
      onSome: ({ warmUp, firstSetStart }) =>
        withWarmUp({ performedLift, warmUp, firstSetStart, setsAndRests }),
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
 *   isn't known, for a warm-up not stored (`warmUpOf`), or where `trace` has
 *   no reading
 */
const observationsOf = ({
  workoutHeartRate: { trace, mintId },
  performedWorkout,
  warmUpSpans,
}: {
  readonly workoutHeartRate: WorkoutHeartRate
  readonly performedWorkout: PerformedWorkout.Type
  readonly warmUpSpans: WarmUpSpansByServiceRequestId
}): Either.Either<readonly HeartRateObservation.Type[], ParseResult.ParseError> =>
  Either.all(
    Arr.filterMap(measuredSpansOf(performedWorkout, warmUpSpans), ({ during, span }) =>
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
  // A warm-up another writer stored ending as a set does is not that set's.
  const overSets = ownObservations.filter(
    (heartRateObservation) =>
      !HeartRateObservation.isOverRest(heartRateObservation) &&
      !HeartRateObservation.isOverWarmUp(heartRateObservation)
  )
  const overRests = ownObservations.filter(HeartRateObservation.isOverRest)
  // A set's recovery is a rest after its own lift, never one after the
  // warm-up for another that starts within a sample of its end.
  const timedSets = performedLifts.flatMap(({ exercise, performedSets }) =>
    Arr.filterMap(performedSets, ({ exerciseSetObservation, timing }) =>
      Option.map(timing, ({ span }) => ({ id: exerciseSetObservation.id, exercise, span }))
    )
  )
  return new Map(
    timedSets.flatMap(({ id, exercise, span }) => {
      const setHeartRate: SetHeartRate = {
        span,
        duringSet: Option.map(
          Arr.findFirst(overSets, endsAt(span.end)),
          HeartRateObservation.traceOf
        ),
        restAfter: Option.map(
          Arr.findFirst(
            overRests,
            (overRest) =>
              startsRightAfter(span.end)(overRest) &&
              HeartRateObservation.isOfExercise(exercise)(overRest)
          ),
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
export type { SetHeartRate, WarmUpSpansByServiceRequestId, WorkoutHeartRate as Type }
