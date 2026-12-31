import {
  PlannedWorkout,
  type WorkoutHeartRate,
  WorkoutProcedure,
} from '@wildflowerhealthio/strength-core'
import {
  Array as Arr,
  Data,
  DateTime,
  Duration,
  Either,
  Option,
  Order,
  pipe,
  Record as EffectRecord,
} from 'effect'

import * as FinishedWorkout from './finished-workout.ts'
import * as Session from './session.ts'
import type * as WorkoutDue from './workout-due.ts'

/**
 * A waiting finished workout as Strength submits one: whose record it goes
 * on, the `ExerciseRequest`s it was performed against, and what
 * `PlannedWorkout.submit` takes beside the planned workout.
 *
 * @remarks
 * A namespace module — consumers speak `WorkoutSubmission.Type`,
 * `WorkoutSubmission.fromWaiting`, `WorkoutSubmission.changeSet`,
 * `WorkoutSubmission.submit`. For the
 * settings page, not the ES5 `pkjs` entry: it needs Effect.
 *
 * @packageDocumentation
 */
interface WorkoutSubmission {
  /** `Session.LifterOfRecord.patientId`: whose record the workout goes on. */
  readonly patientId: string
  /** The id its `Procedure` has on every write: on the record, it says the workout was written. */
  readonly procedureId: string
  /** The id of the `ExerciseRequest` each exercise was performed against, by exercise id. */
  readonly exerciseRequestIdByExerciseId: EffectRecord.ReadonlyRecord<string, string>
  readonly start: DateTime.Utc
  readonly end: DateTime.Utc
  /** Each set entered, by exercise id; an exercise with none is absent. */
  readonly setsByExerciseId: PlannedWorkout.SetsByExerciseId
  /**
   * When the lifter warmed up for each exercise, as `PlannedWorkout.submit`
   * takes it: what the heart rate over a warm-up is cut by.
   */
  readonly warmUpSpansByExerciseId: PlannedWorkout.WarmUpSpansByExerciseId
  /**
   * The lifter's heart rate while they had the watch on, `None` when it read
   * none. Each part of it is stored under {@link procedureId} with
   * `-hr-<index, three digits>` after it.
   */
  readonly heartRate: Option.Option<WorkoutHeartRate.Type>
  /**
   * The same id for the same resource on every write: {@link procedureId} for
   * the `Procedure`, with `-<exercise index>-<set index, two digits>` after it
   * for an `Observation` and `-<exercise index>-next` for a `ServiceRequest`.
   * The exercise is named by its index in the session, never by its id, a slug
   * of any length, so the longest id is well within FHIR's 64 characters. A
   * set that Strength's correction adds later is named by its exercise's id,
   * and sorts after these as long as that id starts with a letter.
   */
  readonly mintId: (idToMint: PlannedWorkout.IdToMint) => string
}

/**
 * Why a waiting workout is not written. It stays on the phone:
 *
 * - `NotFromRecords` — its session was typed into the table, so nothing says
 *   whose record it goes on.
 * - `RecordPartlyReadable` — some of the lifter's training did not decode, so
 *   the next loads could be decided wrong.
 * - `LaterWorkoutOnRecord` — the record already has a workout started at the
 *   same time or later, which its loads were decided after.
 * - `NoProgramOnServer` — the lifter follows no program on this server: they
 *   have left it, or this is not the server the session was read from, which a
 *   session does not say.
 * - `PlanChanged` — the workout due is not the one performed: the lifter's
 *   active `ExerciseRequest`s for the day are others.
 * - `NotSubmittable` — `PlannedWorkout.submit` refused it, as for an end
 *   before its start.
 */
type Refusal = Data.TaggedEnum<{
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  NotFromRecords: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  RecordPartlyReadable: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  LaterWorkoutOnRecord: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  NoProgramOnServer: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  PlanChanged: Record<never, never>
  NotSubmittable: { readonly reason: string }
}>

const Refusal = Data.taggedEnum<Refusal>()

/** The `ExerciseRequest` id a planned exercise names, when its session was made from records. */
const exerciseRequestIdOf = (
  planned: Session.PlannedExercise | Session.PlannedExerciseOfRecord
): Option.Option<string> =>
  'exerciseRequestId' in planned ? Option.some(planned.exerciseRequestId) : Option.none()

/** The Patient a lifter names, when their session was made from records. */
const patientIdOf = (lifter: Session.Lifter | Session.LifterOfRecord): Option.Option<string> =>
  'patientId' in lifter ? Option.some(lifter.patientId) : Option.none()

const dateTimeOfEpochSeconds = (seconds: number): DateTime.Utc =>
  DateTime.unsafeMake(seconds * 1000)

/**
 * When a set or warm-up of `finishedWorkout` started and ended, from its
 * time: up to its entry, for as long as it took.
 *
 * @returns `None` when either isn't known, or the two put it outside its
 *   workout. The watch keeps no such time, but one updated in the middle of a
 *   workout can hold sets an earlier build kept with its clock set back, and
 *   when those were isn't known either
 */
const spanOf = (
  { startedAt, endedAt }: FinishedWorkout.Type,
  time: Option.Option<FinishedWorkout.SetTime>
): PlannedWorkout.PerformedSet['span'] =>
  pipe(
    time,
    Option.flatMap(({ enteredAt, tookSeconds }) =>
      Option.map(Option.fromNullable(tookSeconds), (seconds) => ({
        spanStartedAt: enteredAt - seconds,
        spanEndedAt: enteredAt,
      }))
    ),
    Option.filter(
      ({ spanStartedAt, spanEndedAt }) => spanStartedAt >= startedAt && spanEndedAt <= endedAt
    ),
    Option.map(({ spanStartedAt, spanEndedAt }) => ({
      start: dateTimeOfEpochSeconds(spanStartedAt),
      end: dateTimeOfEpochSeconds(spanEndedAt),
    }))
  )

/** The sets entered at the exercise at `exerciseIndex` in the session. */
const performedSetsAt = (
  finishedWorkout: FinishedWorkout.Type,
  exerciseIndex: number
): readonly PlannedWorkout.PerformedSet[] => {
  const setReps = finishedWorkout.setRepsByExerciseIndex[exerciseIndex] ?? []
  const setTimes = finishedWorkout.setTimesByExerciseIndex[exerciseIndex] ?? []
  return setReps.map((reps, setIndex) => ({
    reps,
    isClean: true,
    span: spanOf(finishedWorkout, Option.fromNullable(setTimes[setIndex])),
  }))
}

/** {@link WorkoutSubmission.heartRate} of `finishedWorkout`, stored under `procedureId`. */
const workoutHeartRateOf = (
  { startedAt, heartRate }: FinishedWorkout.Type,
  procedureId: string
): WorkoutSubmission['heartRate'] =>
  Option.map(Option.fromNullable(heartRate), (measured) => ({
    trace: {
      start: dateTimeOfEpochSeconds(startedAt),
      period: Duration.seconds(measured.everySeconds),
      samples: FinishedWorkout.heartRateSamplesOf(measured).map(Option.fromNullable),
    },
    mintId: (index) => `${procedureId}-hr-${String(index).padStart(3, '0')}`,
  }))

/** {@link WorkoutSubmission.mintId} for a workout of `session`. */
const idMinterFor =
  (session: Session.Type, procedureId: string): WorkoutSubmission['mintId'] =>
  (idToMint) => {
    if (idToMint.resourceType === 'Procedure') return procedureId
    const exerciseIndex = session.exercises.findIndex(
      ({ exerciseId }) => exerciseId === idToMint.exerciseId
    )
    // `submit` refuses a plan with any exercise the session lacks, so -1 is a bug.
    if (exerciseIndex === -1) {
      throw new Error(`The session has no exercise ${JSON.stringify(idToMint.exerciseId)}`)
    }
    return idToMint.resourceType === 'Observation'
      ? `${procedureId}-${exerciseIndex}-${String(idToMint.setIndex).padStart(2, '0')}`
      : `${procedureId}-${exerciseIndex}-next`
  }

/**
 * `waiting` as a submission to its lifter's record.
 *
 * @returns `None` when its session was typed into the table: it names no
 *   Patient and no `ExerciseRequest`
 */
const fromWaiting = ({
  session,
  finishedWorkout,
}: FinishedWorkout.Waiting): Option.Option<WorkoutSubmission> => {
  const { lifterIndex } = finishedWorkout
  const plannedExercises = session.exercises.flatMap(({ exerciseId, planned }, exerciseIndex) =>
    pipe(
      Option.fromNullable(planned[lifterIndex]),
      Option.map((plannedExercise) => ({
        exerciseId,
        exerciseRequestId: exerciseRequestIdOf(plannedExercise),
        performedSets: performedSetsAt(finishedWorkout, exerciseIndex),
        warmUpSpan: spanOf(
          finishedWorkout,
          Option.fromNullable(finishedWorkout.warmUpTimesByExerciseIndex[exerciseIndex])
        ),
      })),
      Option.toArray
    )
  )
  const procedureId = `wl-${session.id}-${lifterIndex}`
  return pipe(
    Option.all({
      patientId: Option.flatMap(Option.fromNullable(session.lifters[lifterIndex]), patientIdOf),
      exerciseRequestIds: Option.all(
        plannedExercises.map(({ exerciseId, exerciseRequestId }) =>
          Option.map(exerciseRequestId, (id) => [exerciseId, id] as const)
        )
      ),
    }),
    Option.map(({ patientId, exerciseRequestIds }) => ({
      patientId,
      procedureId,
      exerciseRequestIdByExerciseId: EffectRecord.fromEntries(exerciseRequestIds),
      start: dateTimeOfEpochSeconds(finishedWorkout.startedAt),
      end: dateTimeOfEpochSeconds(finishedWorkout.endedAt),
      setsByExerciseId: EffectRecord.fromEntries(
        plannedExercises
          .filter(({ performedSets }) => performedSets.length > 0)
          .map(({ exerciseId, performedSets }) => [exerciseId, performedSets] as const)
      ),
      warmUpSpansByExerciseId: EffectRecord.fromEntries(
        Arr.filterMap(plannedExercises, ({ exerciseId, warmUpSpan }) =>
          Option.map(warmUpSpan, (span) => [exerciseId, span] as const)
        )
      ),
      heartRate: workoutHeartRateOf(finishedWorkout, procedureId),
      mintId: idMinterFor(session, procedureId),
    }))
  )
}

/** A change to one set of a submission: which set, and its reps and form as they should be written. */
interface SetChange {
  readonly exerciseId: string
  /** The set's place in its exercise, from 0. */
  readonly setIndex: number
  /** 0 to `Session.MAX_REPS`, as on the watch: 0 is a set attempted with no rep made. */
  readonly reps: number
  readonly isClean: boolean
}

/**
 * `submission` with one set's reps and form changed, as the lifter puts them
 * right before it is written. The set keeps its span, and so the heart rate
 * keeps its cutting; no set is added or taken away.
 *
 * @returns `None` when the submission has no such set, or the reps are not a
 *   whole number from 0 to `Session.MAX_REPS`
 */
const changeSet = (
  submission: WorkoutSubmission,
  { exerciseId, setIndex, reps, isClean }: SetChange
): Option.Option<WorkoutSubmission> =>
  pipe(
    EffectRecord.get(submission.setsByExerciseId, exerciseId),
    Option.filter(() => Number.isInteger(reps) && reps >= 0 && reps <= Session.MAX_REPS),
    Option.flatMap((performedSets) =>
      Arr.modifyOption(performedSets, setIndex, (performedSet) => ({
        ...performedSet,
        reps,
        isClean,
      }))
    ),
    Option.map((performedSets) => ({
      ...submission,
      setsByExerciseId: { ...submission.setsByExerciseId, [exerciseId]: performedSets },
    }))
  )

/** Whether `plannedWorkout` asks for exactly the `ExerciseRequest`s the workout was performed against. */
const isPerformedAgainst = (
  plannedWorkout: PlannedWorkout.Type,
  { exerciseRequestIdByExerciseId }: WorkoutSubmission
): boolean => {
  const { plannedWorkoutExercises } = plannedWorkout
  return (
    plannedWorkoutExercises.length === EffectRecord.size(exerciseRequestIdByExerciseId) &&
    plannedWorkoutExercises.every((plannedWorkoutExercise) =>
      Option.contains(
        EffectRecord.get(
          exerciseRequestIdByExerciseId,
          PlannedWorkout.exerciseIdOf(plannedWorkoutExercise)
        ),
        plannedWorkoutExercise.exerciseRequest.id
      )
    )
  )
}

/** Whether the lifter's record has a completed workout that started when `submission` did, or later. */
const hasWorkoutSince = (
  { workoutProcedures }: WorkoutDue.CurrentTraining,
  { start }: WorkoutSubmission
): boolean =>
  Option.exists(WorkoutProcedure.latestCompleted(workoutProcedures), (latest) =>
    DateTime.greaterThanOrEqualTo(WorkoutProcedure.startOf(latest), start)
  )

/**
 * What writing `submission` puts on the lifter's record: the workout due
 * there, submitted through `PlannedWorkout.submit` as Strength submits it.
 *
 * @param inputs - The submission; the lifter as `subject`; and what a read
 *   of their training record holds, made just before the write
 * @returns What to write, or why the workout can't be: the record must still
 *   plan the workout performed, by its `ExerciseRequest`s, with no workout
 *   since
 */
const submit = ({
  submission,
  subject,
  trainingRead,
}: {
  readonly submission: WorkoutSubmission
  readonly subject: Parameters<typeof PlannedWorkout.submit>[0]['subject']
  readonly trainingRead: Pick<WorkoutDue.TrainingRead, 'current'>
}): Either.Either<PlannedWorkout.Submitted, Refusal> =>
  pipe(
    Either.fromOption(trainingRead.current, () => Refusal.NoProgramOnServer()),
    Either.filterOrLeft(
      (current) => !hasWorkoutSince(current, submission),
      () => Refusal.LaterWorkoutOnRecord()
    ),
    Either.flatMap((current) =>
      Either.mapLeft(PlannedWorkout.make(current), () => Refusal.PlanChanged())
    ),
    Either.filterOrLeft(
      (plannedWorkout) => isPerformedAgainst(plannedWorkout, submission),
      () => Refusal.PlanChanged()
    ),
    Either.flatMap((plannedWorkout) =>
      Either.mapLeft(
        PlannedWorkout.submit({
          plannedWorkout,
          subject,
          start: submission.start,
          end: submission.end,
          setsByExerciseId: submission.setsByExerciseId,
          heartRate: submission.heartRate,
          warmUpSpansByExerciseId: submission.warmUpSpansByExerciseId,
          mintId: submission.mintId,
        }),
        ({ message }) => Refusal.NotSubmittable({ reason: message })
      )
    )
  )

/** Earliest first by when they started: the order waiting workouts are written in, each deciding the loads of the next. */
const inOrderPerformed = (
  waiting: ReadonlyArray<FinishedWorkout.Waiting>
): ReadonlyArray<FinishedWorkout.Waiting> =>
  Arr.sortWith(waiting, ({ finishedWorkout }) => finishedWorkout.startedAt, Order.number)

export { changeSet, fromWaiting, inOrderPerformed, Refusal, submit }
export type { SetChange, WorkoutSubmission as Type }
