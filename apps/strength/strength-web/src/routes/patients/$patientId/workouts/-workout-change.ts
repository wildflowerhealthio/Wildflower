import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import {
  type PlannedWorkout,
  SubmittedWorkout,
  type TrainingPlanDefinition,
} from '@wildflowerhealthio/strength-core'
import type { UnreadableCounts, WorkoutHistory } from '@wildflowerhealthio/strength-record'
import { Array as Arr, Data, Either, Match, Option, pipe } from 'effect'

/**
 * What a change of the latest workout is judged on: the program the lifter
 * follows, when they follow one, and their workout history, as one read of
 * the record found them.
 */
interface RecordRead {
  readonly trainingPlanDefinition: Option.Option<TrainingPlanDefinition.Type>
  readonly workoutHistory: WorkoutHistory
}

/** A correction or a removal of one workout, as the lifter asked for it. */
type WorkoutChange =
  | {
      readonly kind: 'removal'
      /** The id of the workout's `Procedure`. */
      readonly procedureId: string
    }
  | {
      readonly kind: 'correction'
      /** The id of the workout's `Procedure`. */
      readonly procedureId: string
      /** The reps entered for each set, by exercise id. */
      readonly setRepsByExerciseId: PlannedWorkout.SetRepsByExerciseId
      /** Names what the correction adds, the same on every attempt. */
      readonly mintId: (idToMint: SubmittedWorkout.IdToMint) => string
    }

/**
 * Part of the lifter's workout history could not be read, so no workout is
 * changed: a later workout, or a set of the latest one, may be among what
 * did not decode.
 */
class HistoryNotWhollyRead extends Data.TaggedError('HistoryNotWhollyRead')<{
  readonly unreadable: UnreadableCounts
}> {}

/** A change was asked of a workout the record, as read, no longer holds under the lifter's program. */
class WorkoutNoLongerOnRecord extends Data.TaggedError('WorkoutNoLongerOnRecord')<{
  /** The id of the workout's `Procedure`. */
  readonly procedureId: string
}> {}

/** Why a workout is not changed: one of this module's refusals, or one of core's. */
type NotChangeable =
  | HistoryNotWhollyRead
  | WorkoutNoLongerOnRecord
  | SubmittedWorkout.WorkoutStartedSinceSubmitted
  | SubmittedWorkout.ExerciseChangedSinceSubmitted

/** Whether a read of the history found anything it could not use. */
const isWhollyRead = ({ unreadable }: WorkoutHistory): boolean =>
  Object.values(unreadable).every((count) => count === 0)

/**
 * The latest workout under the lifter's program, as one that may be changed:
 * `None` when there is none; refused when the history was not wholly read.
 */
const latestChangeableWorkoutOf = ({
  trainingPlanDefinition,
  workoutHistory,
}: RecordRead): Either.Either<Option.Option<SubmittedWorkout.Type>, HistoryNotWhollyRead> =>
  isWhollyRead(workoutHistory)
    ? Either.right(
        Option.flatMap(trainingPlanDefinition, (followed) =>
          SubmittedWorkout.latest({ trainingPlanDefinition: followed, ...workoutHistory })
        )
      )
    : Either.left(new HistoryNotWhollyRead({ unreadable: workoutHistory.unreadable }))

/**
 * The workout stored under `procedureId` read back as the latest one, which
 * alone may be changed; refused when another is the latest now, when the
 * record no longer holds it, or when the history was not wholly read.
 */
const submittedWorkoutToChange = (
  procedureId: string,
  recordRead: RecordRead
): Either.Either<
  SubmittedWorkout.Type,
  HistoryNotWhollyRead | WorkoutNoLongerOnRecord | SubmittedWorkout.WorkoutStartedSinceSubmitted
> =>
  Either.flatMap(latestChangeableWorkoutOf(recordRead), (latest) => {
    const stillOnRecord = recordRead.workoutHistory.workoutProcedures.some(
      ({ id }) => id === procedureId
    )
    return pipe(
      latest,
      Option.filter(() => stillOnRecord),
      Either.fromOption(() => new WorkoutNoLongerOnRecord({ procedureId })),
      Either.flatMap((latestSubmittedWorkout) =>
        latestSubmittedWorkout.workoutProcedure.id === procedureId
          ? Either.right(latestSubmittedWorkout)
          : Either.left(
              new SubmittedWorkout.WorkoutStartedSinceSubmitted({
                procedureId,
                laterProcedureIds: Arr.of(latestSubmittedWorkout.workoutProcedure.id),
              })
            )
      )
    )
  })

/**
 * What a correction of the workout makes of the reps entered
 * (`SubmittedWorkout.correct`), judged on `recordRead`.
 */
const correctionOf = (
  change: Extract<WorkoutChange, { readonly kind: 'correction' }>,
  recordRead: RecordRead
): Either.Either<
  SubmittedWorkout.Corrected,
  NotChangeable | Either.Either.Left<ReturnType<typeof SubmittedWorkout.correct>>
> =>
  Either.flatMap(submittedWorkoutToChange(change.procedureId, recordRead), (submittedWorkout) =>
    SubmittedWorkout.correct({
      submittedWorkout,
      workoutProcedures: recordRead.workoutHistory.workoutProcedures,
      setRepsByExerciseId: change.setRepsByExerciseId,
      mintId: change.mintId,
    })
  )

/** What removing the workout writes (`SubmittedWorkout.remove`), judged on `recordRead`. */
const removalOf = (
  procedureId: string,
  recordRead: RecordRead
): Either.Either<SubmittedWorkout.Removed, NotChangeable> =>
  Either.flatMap(submittedWorkoutToChange(procedureId, recordRead), (submittedWorkout) =>
    SubmittedWorkout.remove({
      submittedWorkout,
      workoutProcedures: recordRead.workoutHistory.workoutProcedures,
    })
  )

/** A refusal as the lifter reads it, after "Nothing was changed:". */
const refusalAsReadOf = (refusal: unknown): string =>
  Match.value(refusal).pipe(
    Match.when(
      Match.instanceOf(SubmittedWorkout.WorkoutStartedSinceSubmitted),
      () =>
        'a later workout has been started or submitted since this one, so it can no longer be corrected or removed.'
    ),
    Match.when(
      Match.instanceOf(SubmittedWorkout.ExerciseChangedSinceSubmitted),
      () =>
        'the program or a lift’s weight has changed since this workout, so it can no longer be corrected or removed.'
    ),
    Match.when(
      Match.instanceOf(WorkoutNoLongerOnRecord),
      () => 'this workout is no longer on your record.'
    ),
    Match.when(
      Match.instanceOf(HistoryNotWhollyRead),
      () =>
        'part of your workout history could not be read, so the latest workout can’t be corrected or removed.'
    ),
    Match.orElse((other) => (other instanceof Error ? other.message : String(other)))
  )

/**
 * A change was judged on the record as just read and refused, so nothing was
 * written. Its message is shown to the lifter.
 */
class WorkoutChangeRefused extends Data.TaggedError('WorkoutChangeRefused')<{
  readonly refusal: unknown
}> {
  // Data.TaggedError leaves `.message` empty by default; this one is shown to the lifter.
  override get message(): string {
    return `Nothing was changed: ${refusalAsReadOf(this.refusal)}`
  }
}

/**
 * Every resource `change` writes, judged on `recordRead`; or
 * {@link WorkoutChangeRefused} with why nothing is written.
 */
const resourcesOfWorkoutChange = (
  change: WorkoutChange,
  recordRead: RecordRead
): Either.Either<readonly FhirResourceWithId[], WorkoutChangeRefused> =>
  pipe(
    change.kind === 'removal'
      ? Either.map(removalOf(change.procedureId, recordRead), SubmittedWorkout.removedResourcesOf)
      : Either.map(correctionOf(change, recordRead), SubmittedWorkout.correctedResourcesOf),
    Either.mapLeft((refusal: unknown) => new WorkoutChangeRefused({ refusal }))
  )

export {
  correctionOf,
  HistoryNotWhollyRead,
  latestChangeableWorkoutOf,
  removalOf,
  resourcesOfWorkoutChange,
  WorkoutChangeRefused,
  WorkoutNoLongerOnRecord,
}
export type { RecordRead, WorkoutChange }
