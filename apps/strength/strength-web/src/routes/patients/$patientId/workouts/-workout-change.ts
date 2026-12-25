import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import {
  ExerciseConcept,
  ExerciseRequest,
  type PlannedWorkout,
  SubmittedWorkout,
  type TrainingPlanDefinition,
  type WorkoutProcedure,
} from '@wildflowerhealthio/strength-core'
import type { UnreadableCounts, WorkoutHistory } from '@wildflowerhealthio/strength-record'
import { Array as Arr, Data, Either, Match, Option, type ParseResult, pipe } from 'effect'

/**
 * What a change of the latest workout is judged on: the program the lifter
 * follows, when they follow one, and their workout history, as one read of
 * the record found them.
 */
interface RecordRead {
  readonly trainingPlanDefinition: Option.Option<TrainingPlanDefinition.Type>
  readonly workoutHistory: WorkoutHistory
}

/** The workout a change is asked of, as the page showed it. */
interface WorkoutShown {
  /** The id of the workout's `Procedure`. */
  readonly procedureId: string
  /** The url of the program the page showed it as the latest workout of. */
  readonly trainingPlanDefinitionUrl: string
}

/** A correction or a removal of one workout, as the lifter asked for it. */
type WorkoutChange =
  | ({ readonly kind: 'removal' } & WorkoutShown)
  | ({
      readonly kind: 'correction'
      /** The reps entered for each set, by exercise id. */
      readonly setRepsByExerciseId: PlannedWorkout.SetRepsByExerciseId
      /** Names what the correction adds, the same on every attempt. */
      readonly mintId: (idToMint: SubmittedWorkout.IdToMint) => string
    } & WorkoutShown)

/**
 * Part of the lifter's workout history could not be read, so no workout is
 * changed: a later workout, or a set of the latest one, may be among what
 * did not decode.
 */
class HistoryNotWhollyRead extends Data.TaggedError('HistoryNotWhollyRead')<{
  readonly unreadable: UnreadableCounts
}> {}

/** The lifter follows another program than the one the workout was shown under, or none. */
class ProgramChangedSinceShown extends Data.TaggedError('ProgramChangedSinceShown')<{
  /** The url of the program the workout was shown under. */
  readonly trainingPlanDefinitionUrl: string
}> {}

/** A change was asked of a workout the record, as read, no longer holds. */
class WorkoutNoLongerOnRecord extends Data.TaggedError('WorkoutNoLongerOnRecord')<{
  /** The id of the workout's `Procedure`. */
  readonly procedureId: string
}> {}

/** Why a workout cannot be removed: one of this module's refusals, or one of core's. */
type RemovalRefusal =
  | HistoryNotWhollyRead
  | ProgramChangedSinceShown
  | WorkoutNoLongerOnRecord
  | SubmittedWorkout.WorkoutStartedSinceSubmitted
  | SubmittedWorkout.ExerciseChangedSinceSubmitted

/** Why a workout cannot be corrected to the reps entered: a {@link RemovalRefusal}, or what `SubmittedWorkout.correct` refuses the reps with. */
type Refusal =
  | RemovalRefusal
  | PlannedWorkout.ExerciseNotInPlannedWorkout
  | WorkoutProcedure.DayNotInTrainingPlanDefinition
  | WorkoutProcedure.ExerciseRequestNotOfTrainingPlanDefinition
  | ParseResult.ParseError

/**
 * A refusal as the lifter reads it: one whole sentence for every case, the
 * only wording of each, used wherever a refusal is shown.
 *
 * @remarks
 * Exhaustive over {@link Refusal}: a refusal added to the union does not
 * compile until it has its sentence here.
 */
const sentenceOf = (refusal: Refusal, { workoutHistory }: RecordRead): string =>
  Match.value(refusal).pipe(
    Match.tagsExhaustive({
      HistoryNotWhollyRead: () =>
        'Part of your workout history could not be read, so the latest workout can’t be corrected or removed: a later workout, or one of its sets, may be among what is left out.',
      ProgramChangedSinceShown: () =>
        'Your program was changed on another device, so this workout can no longer be corrected or removed here.',
      WorkoutNoLongerOnRecord: () => 'This workout is no longer on your record.',
      WorkoutStartedSinceSubmitted: () =>
        'A later workout has started, so this one can no longer be corrected or removed.',
      ExerciseChangedSinceSubmitted: ({ exercises }) => {
        const exerciseNames = exercises.map(({ exerciseId }) =>
          pipe(
            Arr.findFirst(
              workoutHistory.exerciseRequests,
              (exerciseRequest) =>
                ExerciseConcept.idOf(ExerciseRequest.exerciseOf(exerciseRequest)) === exerciseId
            ),
            Option.map((exerciseRequest) =>
              ExerciseConcept.nameOf(ExerciseRequest.exerciseOf(exerciseRequest))
            ),
            Option.getOrElse(() => exerciseId)
          )
        )
        return `${new Intl.ListFormat('en-US', { type: 'conjunction' }).format(exerciseNames)} changed after this workout (the program or a weight), so it can no longer be corrected or removed.`
      },
      ExerciseNotInPlannedWorkout: ({ message }) => `These sets can’t be saved: ${message}.`,
      DayNotInTrainingPlanDefinition: ({ message }) => `These sets can’t be saved: ${message}.`,
      ExerciseRequestNotOfTrainingPlanDefinition: ({ message }) =>
        `These sets can’t be saved: ${message}.`,
      ParseError: ({ message }) => `These sets can’t be saved: ${message}`,
    })
  )

/** Whether a read of the history found anything it could not use. */
const isWhollyRead = ({ unreadable }: WorkoutHistory): boolean =>
  Object.values(unreadable).every((count) => count === 0)

/**
 * The latest workout under the lifter's program, as one that may be changed:
 * `None` when they follow none or it has no workout; refused when the
 * history was not wholly read.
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
 * The workout shown read back as the latest one under the program it was
 * shown under, which alone may be changed; refused when the lifter follows
 * another program now, when the history was not wholly read, when the record
 * no longer holds the workout, or when another is the latest.
 */
const submittedWorkoutToChange = (
  { procedureId, trainingPlanDefinitionUrl }: WorkoutShown,
  recordRead: RecordRead
): Either.Either<
  SubmittedWorkout.Type,
  | HistoryNotWhollyRead
  | ProgramChangedSinceShown
  | WorkoutNoLongerOnRecord
  | SubmittedWorkout.WorkoutStartedSinceSubmitted
> => {
  const followsProgramShown = Option.exists(
    recordRead.trainingPlanDefinition,
    ({ url }) => url === trainingPlanDefinitionUrl
  )
  if (!followsProgramShown)
    return Either.left(new ProgramChangedSinceShown({ trainingPlanDefinitionUrl }))
  return Either.flatMap(latestChangeableWorkoutOf(recordRead), (latest) => {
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
}

/**
 * What a correction of the workout makes of the reps entered
 * (`SubmittedWorkout.correct`), judged on `recordRead`.
 */
const correctionOf = (
  change: Extract<WorkoutChange, { readonly kind: 'correction' }>,
  recordRead: RecordRead
): Either.Either<SubmittedWorkout.Corrected, Refusal> =>
  Either.flatMap(
    submittedWorkoutToChange(change, recordRead),
    (submittedWorkout): Either.Either<SubmittedWorkout.Corrected, Refusal> =>
      SubmittedWorkout.correct({
        submittedWorkout,
        workoutProcedures: recordRead.workoutHistory.workoutProcedures,
        setRepsByExerciseId: change.setRepsByExerciseId,
        mintId: change.mintId,
      })
  )

/** What removing the workout writes (`SubmittedWorkout.remove`), judged on `recordRead`. */
const removalOf = (
  workoutShown: WorkoutShown,
  recordRead: RecordRead
): Either.Either<SubmittedWorkout.Removed, RemovalRefusal> =>
  Either.flatMap(
    submittedWorkoutToChange(workoutShown, recordRead),
    (submittedWorkout): Either.Either<SubmittedWorkout.Removed, RemovalRefusal> =>
      SubmittedWorkout.remove({
        submittedWorkout,
        workoutProcedures: recordRead.workoutHistory.workoutProcedures,
      })
  )

/**
 * An attempt at a change was judged on the record as just read and refused,
 * so nothing was written. Its message is shown to the lifter.
 */
class WorkoutChangeRefused extends Data.TaggedError('WorkoutChangeRefused')<{
  /** Why, as {@link sentenceOf} words it. */
  readonly sentence: string
}> {
  // Data.TaggedError leaves `.message` empty by default; this one is shown to the lifter.
  override get message(): string {
    return `Nothing was changed. ${this.sentence}`
  }
}

/**
 * An attempt at a change could not read the record first, so nothing was
 * written. Its message is shown to the lifter.
 */
class RecordNotReadBeforeChange extends Data.TaggedError('RecordNotReadBeforeChange')<{
  readonly cause: unknown
}> {
  // Data.TaggedError leaves `.message` empty by default; this one is shown to the lifter.
  override get message(): string {
    return 'Nothing was changed: your record could not be read from the server just now, and a workout is only changed over the record as it stands. Try again.'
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
      ? Either.map(removalOf(change, recordRead), (removed): readonly FhirResourceWithId[] =>
          SubmittedWorkout.removedResourcesOf(removed)
        )
      : Either.map(correctionOf(change, recordRead), SubmittedWorkout.correctedResourcesOf),
    Either.mapLeft(
      (refusal: Refusal) => new WorkoutChangeRefused({ sentence: sentenceOf(refusal, recordRead) })
    )
  )

export {
  correctionOf,
  HistoryNotWhollyRead,
  latestChangeableWorkoutOf,
  RecordNotReadBeforeChange,
  removalOf,
  resourcesOfWorkoutChange,
  sentenceOf,
  WorkoutChangeRefused,
}
export type { RecordRead, Refusal, WorkoutChange, WorkoutShown }
