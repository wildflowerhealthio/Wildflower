import type { Duration } from 'effect'
import { Array as Arr, Data, DateTime, Option, pipe } from 'effect'

import * as ExerciseRequest from '../exercise-request/exercise-request.ts'
import * as ExerciseSetObservation from '../exercise-set-observation/exercise-set-observation.ts'
import type * as ExerciseConcept from '../exercise/exercise-concept.ts'
import type * as LiftProgress from '../lift-progress/lift-progress.ts'
import * as WorkoutProcedure from '../workout-procedure/workout-procedure.ts'

/**
 * What is known of the time just before a timed set: the rest since the set
 * before it, or, when that one isn't timed, how long ago the lift's last
 * timed set was.
 */
type TimeBefore = Data.TaggedEnum<{
  /** The rest since the lift's set before this one. */
  RestInLift: { readonly rest: Duration.Duration }
  /** The rest since the last set of the lift before, `previousExercise`; this set is its lift's first. */
  RestAfterLift: {
    readonly rest: Duration.Duration
    readonly previousExercise: ExerciseConcept.Type
  }
  /** The time since the lift's set `setNumber`, the sets between the two not being timed. */
  SinceTimedSet: { readonly elapsed: Duration.Duration; readonly setNumber: number }
}>

const TimeBefore = Data.taggedEnum<TimeBefore>()

/** When a timed set was done, and what is known of the time before it. */
interface SetTiming {
  readonly span: ExerciseSetObservation.Span
  /** `None` when the record does not say: {@link timeBeforeOf}. */
  readonly timeBefore: Option.Option<TimeBefore>
}

/** One set of a lift in a workout. */
interface PerformedSet {
  readonly exerciseSetObservation: ExerciseSetObservation.Type
  /** Its place among the lift's sets, from 1. */
  readonly setNumber: number
  /** Whether it fell short of its `ExerciseRequest` (`ExerciseRequest.isShortSet`); false when that isn't known. */
  readonly isShort: boolean
  /** `None` when the set isn't timed. */
  readonly timing: Option.Option<SetTiming>
}

/** How a workout went against one `ExerciseRequest`; `skipped` when it has no set of it. */
type Outcome = 'met' | 'failed' | 'skipped'

/** One `ExerciseRequest` a workout carried out, with the sets done against it. */
interface PerformedLift {
  /** Unique in the workout, where the exercise may not be: another app may carry out two requests for one lift. */
  readonly serviceRequestId: string
  readonly exercise: ExerciseConcept.Type
  /** `None` when it isn't among those passed, so the load and the outcome aren't known. */
  readonly exerciseRequest: Option.Option<ExerciseRequest.Type>
  readonly outcome: Option.Option<Outcome>
  /** In the order done (`ExerciseSetObservation.performedIn`). */
  readonly performedSets: readonly PerformedSet[]
}

/**
 * One completed workout as it was performed, derived and never stored: its
 * lifts in the order the workout lists them, and per set how long it took and
 * the rest before it.
 */
interface Type {
  readonly workoutProcedure: WorkoutProcedure.Type
  readonly performedLifts: readonly PerformedLift[]
}

/** A set of a workout and when it was done, before the time before it is worked out. */
interface PlacedSet {
  readonly serviceRequestId: string
  readonly exercise: ExerciseConcept.Type
  readonly exerciseSetObservation: ExerciseSetObservation.Type
  /** `None` when the set isn't timed. */
  readonly span: Option.Option<ExerciseSetObservation.Span>
  /** Its place among the lift's sets, from 1. */
  readonly setNumber: number
}

/**
 * The time from `from` to `to`, as from the end of one set, or the start of a
 * warm-up, to the start of a later set; `None` when `to` is earlier, or
 * `workoutSpans` has a set under way between them, as on a record of two lifts
 * done in turns: the lifter was not resting.
 */
const uninterruptedTimeBetween = (
  workoutSpans: readonly ExerciseSetObservation.Span[],
  { from, to }: { readonly from: DateTime.Utc; readonly to: DateTime.Utc }
): Option.Option<Duration.Duration> =>
  DateTime.lessThanOrEqualTo(from, to) &&
  !workoutSpans.some(
    ({ start, end }) => DateTime.lessThan(start, to) && DateTime.greaterThan(end, from)
  )
    ? Option.some(DateTime.distanceDuration(from, to))
    : Option.none()

/**
 * What is known of the time before a set started, from the sets before it in
 * the workout: the rest since the one right before it when that is timed,
 * else the time since the last timed one when that is of the same lift.
 * `None` for the first timed set, for a lift's first timed set after an
 * untimed one, and where {@link uninterruptedTimeBetween} has none.
 */
const timeBeforeOf = ({
  workoutSpans,
  earlierSets,
  serviceRequestId,
  start,
}: {
  readonly workoutSpans: readonly ExerciseSetObservation.Span[]
  /** The sets of the workout before this one, in order. */
  readonly earlierSets: readonly PlacedSet[]
  readonly serviceRequestId: string
  readonly start: DateTime.Utc
}): Option.Option<TimeBefore> =>
  pipe(
    Option.Do,
    Option.bind('lastTimedSet', () => Arr.findLast(earlierSets, ({ span }) => Option.isSome(span))),
    Option.bind('lastTimedSpan', ({ lastTimedSet }) => lastTimedSet.span),
    Option.bind('duration', ({ lastTimedSpan }) =>
      uninterruptedTimeBetween(workoutSpans, { from: lastTimedSpan.end, to: start })
    ),
    Option.flatMap(({ lastTimedSet, duration }) => {
      const isSetBefore = lastTimedSet === earlierSets.at(-1)
      const isSameLift = lastTimedSet.serviceRequestId === serviceRequestId
      if (isSetBefore)
        return Option.some(
          isSameLift
            ? TimeBefore.RestInLift({ rest: duration })
            : TimeBefore.RestAfterLift({
                rest: duration,
                previousExercise: lastTimedSet.exercise,
              })
        )
      return isSameLift
        ? Option.some(
            TimeBefore.SinceTimedSet({ elapsed: duration, setNumber: lastTimedSet.setNumber })
          )
        : Option.none()
    })
  )

/** How the sets of a completed workout went against the `ExerciseRequest` asked for. */
const outcomeAt = (
  asked: ExerciseRequest.Type,
  {
    workoutProcedure,
    liftSets,
  }: {
    readonly workoutProcedure: WorkoutProcedure.Type
    readonly liftSets: readonly ExerciseSetObservation.Type[]
  }
): Outcome =>
  Arr.match(liftSets, {
    onEmpty: () => 'skipped',
    onNonEmpty: (exerciseSetObservations) =>
      ExerciseRequest.isMetBy(asked, { workoutProcedure, exerciseSetObservations })
        ? 'met'
        : 'failed',
  })

/** `workoutProcedure` as performed; `workoutSets` is every set logged in it. */
const performedWorkoutOf = ({
  workoutProcedure,
  workoutSets,
  exerciseRequests,
}: {
  readonly workoutProcedure: WorkoutProcedure.Type
  readonly workoutSets: readonly ExerciseSetObservation.Type[]
  readonly exerciseRequests: readonly ExerciseRequest.Type[]
}): Type => {
  const spanOf = (
    exerciseSetObservation: ExerciseSetObservation.Type
  ): Option.Option<ExerciseSetObservation.Span> =>
    ExerciseSetObservation.spanIn(workoutProcedure, exerciseSetObservation)
  const workoutSpans = Arr.filterMap(workoutSets, spanOf)
  const lifts = Arr.filterMap(
    WorkoutProcedure.serviceRequestIdsOf(workoutProcedure),
    (serviceRequestId) => {
      const liftSets = ExerciseSetObservation.performedIn(
        { workoutProcedure, serviceRequestId },
        workoutSets
      )
      const exerciseRequest = Arr.findFirst(exerciseRequests, ({ id }) => id === serviceRequestId)
      return pipe(
        Option.map(exerciseRequest, ExerciseRequest.exerciseOf),
        Option.orElse(() => Option.map(Arr.head(liftSets), ExerciseSetObservation.exerciseOf)),
        Option.map((exercise) => ({
          serviceRequestId,
          exercise,
          exerciseRequest,
          outcome: Option.map(exerciseRequest, (asked) =>
            outcomeAt(asked, { workoutProcedure, liftSets })
          ),
          placedSets: liftSets.map((exerciseSetObservation, setIndex): PlacedSet => ({
            serviceRequestId,
            exercise,
            exerciseSetObservation,
            span: spanOf(exerciseSetObservation),
            setNumber: setIndex + 1,
          })),
        }))
      )
    }
  )
  return {
    workoutProcedure,
    performedLifts: lifts.map(({ placedSets, ...lift }, liftIndex) => {
      const setsOfEarlierLifts = lifts.slice(0, liftIndex).flatMap((earlier) => earlier.placedSets)
      return {
        ...lift,
        performedSets: placedSets.map(({ exerciseSetObservation, setNumber, span }, setIndex) => ({
          exerciseSetObservation,
          setNumber,
          isShort: Option.exists(lift.exerciseRequest, (asked) =>
            ExerciseRequest.isShortSet(asked, { exerciseSetObservation, setIndex })
          ),
          timing: Option.map(span, (ownSpan) => ({
            span: ownSpan,
            timeBefore: timeBeforeOf({
              workoutSpans,
              earlierSets: [...setsOfEarlierLifts, ...placedSets.slice(0, setIndex)],
              serviceRequestId: lift.serviceRequestId,
              start: ownSpan.start,
            }),
          })),
        })),
      }
    }),
  }
}

/**
 * Each completed workout as it was performed, earliest first by start
 * (`WorkoutProcedure.completedByStart`).
 *
 * @remarks
 * A set logged against an `ExerciseRequest` that is not passed is listed by
 * its own exercise, with neither load nor outcome: a workout is never hidden
 * for a missing `ServiceRequest`. One with no set either has nothing to name
 * it by, and is left out.
 */
const forEachCompleted = (history: LiftProgress.History): readonly Type[] => {
  const exerciseSetObservationsByWorkoutId = Arr.groupBy(
    history.exerciseSetObservations,
    ExerciseSetObservation.procedureIdOf
  )
  return WorkoutProcedure.completedByStart(history.workoutProcedures).map((workoutProcedure) =>
    performedWorkoutOf({
      workoutProcedure,
      workoutSets: exerciseSetObservationsByWorkoutId[workoutProcedure.id] ?? [],
      exerciseRequests: history.exerciseRequests,
    })
  )
}

/** Reps completed in a set, clean or not. */
const repsOf = ({ exerciseSetObservation }: PerformedSet): number =>
  ExerciseSetObservation.repsOf(exerciseSetObservation)

/** Whether every rep of a set was made with clean form (`ExerciseSetObservation.isClean`). */
const isClean = ({ exerciseSetObservation }: PerformedSet): boolean =>
  ExerciseSetObservation.isClean(exerciseSetObservation)

/** When the lifter rested just before a timed set, from the end of the set before it; `None` when that isn't known. */
const restSpanBefore = ({
  span,
  timeBefore,
}: SetTiming): Option.Option<ExerciseSetObservation.Span> =>
  pipe(
    timeBefore,
    Option.flatMap(
      TimeBefore.$match({
        RestInLift: ({ rest }) => Option.some(rest),
        RestAfterLift: ({ rest }) => Option.some(rest),
        SinceTimedSet: () => Option.none(),
      })
    ),
    Option.map((rest) => ({
      start: DateTime.subtractDuration(span.start, rest),
      end: span.start,
    }))
  )

/** How long a timed set took. */
const tookOf = ({ span: { start, end } }: SetTiming): Duration.Duration =>
  DateTime.distanceDuration(start, end)

/** Whether a set is timed: when it was done is on the record. */
const isTimed = ({ timing }: PerformedSet): boolean => Option.isSome(timing)

/**
 * How long the workout took, when any set in it is timed. One entered on a
 * form ends when it is submitted, which says little of how long it took.
 */
const lengthIfTimed = ({
  workoutProcedure,
  performedLifts,
}: Type): Option.Option<Duration.Duration> =>
  performedLifts.some(({ performedSets }) => performedSets.some(isTimed))
    ? Option.map(WorkoutProcedure.endOf(workoutProcedure), (end) =>
        DateTime.distanceDuration(WorkoutProcedure.startOf(workoutProcedure), end)
      )
    : Option.none()

/** The rest just before a set, when it runs from the set before it in the same lift. */
const restInLiftBefore = ({ timing }: PerformedSet): Option.Option<Duration.Duration> =>
  pipe(
    timing,
    Option.flatMap(({ timeBefore }) => timeBefore),
    Option.filter(TimeBefore.$is('RestInLift')),
    Option.map(({ rest }) => rest)
  )

/** The first set of a lift that fell short after a rest that is known within the lift. */
const firstShortSetWithRest = ({ performedSets }: PerformedLift): Option.Option<PerformedSet> =>
  Arr.findFirst(
    performedSets,
    (performedSet) => performedSet.isShort && Option.isSome(restInLiftBefore(performedSet))
  )

export {
  firstShortSetWithRest,
  forEachCompleted,
  isClean,
  isTimed,
  lengthIfTimed,
  repsOf,
  performedWorkoutOf,
  restInLiftBefore,
  restSpanBefore,
  TimeBefore,
  tookOf,
  uninterruptedTimeBetween,
}
export type { Outcome, PerformedLift, PerformedSet, SetTiming, Type }
