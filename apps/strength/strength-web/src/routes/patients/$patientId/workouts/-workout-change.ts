import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import {
  ExerciseConcept,
  ExerciseRequest,
  ExerciseSetObservation,
  type PlannedWorkout,
  SubmittedWorkout,
  TrainingPlanDefinition,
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
      /**
       * What the lifter saw when they asked for it, which a save is held to:
       * `None` while the correction is only being shown, over the record the
       * page has.
       */
      readonly shown: Option.Option<CorrectionShown>
    } & WorkoutShown)

/** What a correction was entered over and shown to become. */
interface CorrectionShown {
  /** The program whose rules the decisions shown were made by. */
  readonly trainingPlanDefinition: TrainingPlanDefinition.Type
  /** The reps the record held for each set when the lifter entered theirs, by exercise id. */
  readonly recordedSetRepsByExerciseId: PlannedWorkout.SetRepsByExerciseId
}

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

/**
 * A correction was entered over other sets than the record now holds for
 * the workout, and they are not the sets entered: it was corrected
 * elsewhere, and saving would put back what the lifter never looked at.
 */
class WorkoutCorrectedSinceShown extends Data.TaggedError('WorkoutCorrectedSinceShown')<{
  /** The id of the workout's `Procedure`. */
  readonly procedureId: string
}> {}

/**
 * The program was edited in place since a correction was shown, so its
 * decisions would be made by other rules than the lifter saw them made by.
 */
class ProgramEditedSinceShown extends Data.TaggedError('ProgramEditedSinceShown')<{
  /** The url of the program. */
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
  | SubmittedWorkout.LatestWorkoutNotReadWhole
  | SubmittedWorkout.WorkoutStartedSinceSubmitted
  | SubmittedWorkout.ExerciseChangedSinceSubmitted

/**
 * A refusal that answers a screen gone stale, not the workout: once the
 * record is read again and shown, the same save is judged anew.
 */
type SinceShownRefusal = WorkoutCorrectedSinceShown | ProgramEditedSinceShown

/**
 * Why a workout cannot be corrected to the reps entered: a
 * {@link RemovalRefusal}, a {@link SinceShownRefusal}, or what
 * `SubmittedWorkout.correct` refuses the reps with.
 */
type Refusal =
  | RemovalRefusal
  | SinceShownRefusal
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
      LatestWorkoutNotReadWhole: ({ mismatch }) =>
        Match.value(mismatch).pipe(
          Match.when(
            'exercise-request-not-in-record',
            () =>
              'One of this workout’s lifts could not be read from your record, so the workout can no longer be corrected or removed here.'
          ),
          Match.whenOr(
            'day-not-in-program',
            'exercise-not-in-program',
            () =>
              'Your program was edited after this workout and no longer has its day or one of its lifts, so the workout can no longer be corrected or removed here.'
          ),
          Match.exhaustive
        ),
      WorkoutCorrectedSinceShown: () =>
        'This workout’s sets were changed on another device after you opened it. Check every lift, then save again.',
      ProgramEditedSinceShown: () =>
        'Your program was edited on another device. Check what each lift becomes, then save again.',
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
 * history was not wholly read, or when the latest workout no longer matches
 * the program.
 */
const latestChangeableWorkoutOf = ({
  trainingPlanDefinition,
  workoutHistory,
}: RecordRead): Either.Either<
  Option.Option<SubmittedWorkout.Type>,
  HistoryNotWhollyRead | SubmittedWorkout.LatestWorkoutNotReadWhole
> =>
  isWhollyRead(workoutHistory)
    ? Option.match(trainingPlanDefinition, {
        onNone: () => Either.right(Option.none()),
        onSome: (followed) =>
          SubmittedWorkout.latest({ trainingPlanDefinition: followed, ...workoutHistory }),
      })
    : Either.left(new HistoryNotWhollyRead({ unreadable: workoutHistory.unreadable }))

/** The id of the `Procedure` of the latest workout under the lifter's program, read whole or not. */
const latestProcedureIdOf = (
  latest: ReturnType<typeof latestChangeableWorkoutOf>
): Option.Option<string> =>
  Either.match(latest, {
    onLeft: (notRead) =>
      notRead._tag === 'LatestWorkoutNotReadWhole'
        ? Option.some(notRead.workoutProcedure.id)
        : Option.none(),
    onRight: Option.map(({ workoutProcedure }) => workoutProcedure.id),
  })

/**
 * The workout shown read back as the latest one under the program it was
 * shown under, which alone may be changed; refused when the lifter follows
 * another program now, when the history was not wholly read, when the record
 * no longer holds the workout, when another is the latest, or when it no
 * longer matches the program.
 */
const submittedWorkoutToChange = (
  { procedureId, trainingPlanDefinitionUrl }: WorkoutShown,
  recordRead: RecordRead
): Either.Either<SubmittedWorkout.Type, RemovalRefusal> => {
  const followsProgramShown = Option.exists(
    recordRead.trainingPlanDefinition,
    ({ url }) => url === trainingPlanDefinitionUrl
  )
  if (!followsProgramShown)
    return Either.left(new ProgramChangedSinceShown({ trainingPlanDefinitionUrl }))
  if (!isWhollyRead(recordRead.workoutHistory))
    return Either.left(
      new HistoryNotWhollyRead({ unreadable: recordRead.workoutHistory.unreadable })
    )
  const stillOnRecord = recordRead.workoutHistory.workoutProcedures.some(
    ({ id }) => id === procedureId
  )
  if (!stillOnRecord) return Either.left(new WorkoutNoLongerOnRecord({ procedureId }))
  const latest = latestChangeableWorkoutOf(recordRead)
  // On the record and not the latest under its own program: another workout is.
  const startedSince = (laterProcedureId: string): RemovalRefusal =>
    new SubmittedWorkout.WorkoutStartedSinceSubmitted({
      procedureId,
      laterProcedureIds: Arr.of(laterProcedureId),
    })
  return pipe(
    latestProcedureIdOf(latest),
    Option.filter((latestProcedureId) => latestProcedureId !== procedureId),
    Option.match({
      onSome: (laterProcedureId) => Either.left(startedSince(laterProcedureId)),
      onNone: () =>
        Either.flatMap(
          latest,
          Either.fromOption((): RemovalRefusal => new WorkoutNoLongerOnRecord({ procedureId }))
        ),
    })
  )
}

/** The reps the record holds for each set of each exercise of the workout, by exercise id. */
const recordedSetRepsByExerciseIdOf = (
  submittedWorkout: SubmittedWorkout.Type
): PlannedWorkout.SetRepsByExerciseId =>
  Object.fromEntries(
    submittedWorkout.submittedWorkoutExercises.map((submittedWorkoutExercise) => [
      SubmittedWorkout.exerciseIdOf(submittedWorkoutExercise),
      submittedWorkoutExercise.exerciseSetObservations.map(ExerciseSetObservation.repsOf),
    ])
  )

const sameReps = Arr.getEquivalence<number>((left, right) => left === right)

/** The reps of an exercise among `setRepsByExerciseId`; none when it has none. */
const repsAt = (
  setRepsByExerciseId: PlannedWorkout.SetRepsByExerciseId,
  exerciseId: string
): readonly number[] => setRepsByExerciseId[exerciseId] ?? []

/**
 * Whether the record still shows what a correction was entered over and
 * shown to become; else which {@link SinceShownRefusal} answers it.
 */
const stillAsShown = (
  change: Extract<WorkoutChange, { readonly kind: 'correction' }>,
  submittedWorkout: SubmittedWorkout.Type
): Either.Either<SubmittedWorkout.Type, SinceShownRefusal> =>
  Option.match(change.shown, {
    onNone: () => Either.right(submittedWorkout),
    onSome: (shown) => {
      const recordedNow = recordedSetRepsByExerciseIdOf(submittedWorkout)
      const correctedElsewhere = Object.keys(recordedNow).some(
        (exerciseId) =>
          !sameReps(
            repsAt(recordedNow, exerciseId),
            repsAt(shown.recordedSetRepsByExerciseId, exerciseId)
          ) &&
          !sameReps(repsAt(recordedNow, exerciseId), repsAt(change.setRepsByExerciseId, exerciseId))
      )
      if (correctedElsewhere)
        return Either.left(new WorkoutCorrectedSinceShown({ procedureId: change.procedureId }))
      return TrainingPlanDefinition.isSameProgram({
        firstTrainingPlanDefinition: shown.trainingPlanDefinition,
        laterTrainingPlanDefinition: submittedWorkout.trainingPlanDefinition,
      })
        ? Either.right(submittedWorkout)
        : Either.left(
            new ProgramEditedSinceShown({
              trainingPlanDefinitionUrl: change.trainingPlanDefinitionUrl,
            })
          )
    },
  })

/**
 * What a correction of the workout makes of the reps entered
 * (`SubmittedWorkout.correct`), judged on `recordRead`.
 */
const correctionOf = (
  change: Extract<WorkoutChange, { readonly kind: 'correction' }>,
  recordRead: RecordRead
): Either.Either<SubmittedWorkout.Corrected, Refusal> =>
  pipe(
    submittedWorkoutToChange(change, recordRead),
    Either.flatMap((submittedWorkout): Either.Either<SubmittedWorkout.Type, Refusal> =>
      stillAsShown(change, submittedWorkout)
    ),
    Either.flatMap((submittedWorkout): Either.Either<SubmittedWorkout.Corrected, Refusal> =>
      SubmittedWorkout.correct({
        submittedWorkout,
        workoutProcedures: recordRead.workoutHistory.workoutProcedures,
        setRepsByExerciseId: change.setRepsByExerciseId,
        mintId: change.mintId,
      })
    )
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
  /**
   * Whether the record as just read refuses the change for as long as it
   * stands, so that the page, showing that record, says the same in place;
   * `false` for a {@link SinceShownRefusal}, which only this attempt met.
   */
  readonly standsOnRecord: boolean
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
      (refusal: Refusal) =>
        new WorkoutChangeRefused({
          sentence: sentenceOf(refusal, recordRead),
          standsOnRecord:
            refusal._tag !== 'WorkoutCorrectedSinceShown' &&
            refusal._tag !== 'ProgramEditedSinceShown',
        })
    )
  )

export {
  correctionOf,
  HistoryNotWhollyRead,
  latestChangeableWorkoutOf,
  latestProcedureIdOf,
  RecordNotReadBeforeChange,
  removalOf,
  resourcesOfWorkoutChange,
  sentenceOf,
  WorkoutChangeRefused,
}
export type { CorrectionShown, RecordRead, Refusal, WorkoutChange, WorkoutShown }
