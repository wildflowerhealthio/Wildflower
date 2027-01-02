import type { SmartServices } from '@wildflowerhealthio/fhir-r4-react/smart'
import { persistTransactionBundle } from '@wildflowerhealthio/fhir-r4/clients'
import { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import { HttpStatus } from '@wildflowerhealthio/fhir-r4/http'
import { PlannedWorkout } from '@wildflowerhealthio/strength-core'
import {
  isProcedureStored,
  type ReadFailure,
  readTrainingRecord,
} from '@wildflowerhealthio/strength-record'
import { type FinishedWorkout, WorkoutSubmission } from '@wildflowerhealthio/watch-lifts-core-js'
import { Array as Arr, Data, Effect, Either, Match, Option, pipe } from 'effect'

import { isDecidedOnPartlyRead } from './training-record.ts'

/**
 * The server did not say it stored a workout. It may have, when nothing or
 * only a gateway answered; trying again finds out, since the workout is
 * looked for on the record before it is written.
 */
class WorkoutNotAccepted extends Data.TaggedError('WorkoutNotAccepted')<{
  readonly message: string
}> {}

/** A read of the record, or the write to it, that failed. */
type WriteFailure = ReadFailure | WorkoutNotAccepted

/**
 * Where one waiting workout stands with its write:
 *
 * - `Unsaved` — the record plans it, and it waits for its lifter to check its
 *   sets and save it; `saveFailure` is why the last save, if any, failed.
 * - `AfterUnsaved` — an earlier workout of the lifter's is not saved yet, and
 *   this one waits for it.
 * - `Written` — it is on the lifter's record, with what was submitted.
 * - `AlreadyWritten` — an earlier visit wrote it, and the phone was not told.
 * - `Refused` — it can't be written on the record as it stands.
 * - `Failed` — a read of the record failed, or that of an earlier workout of
 *   the lifter's, which has to go on the record first.
 */
type WorkoutWrite = Data.TaggedEnum<{
  Unsaved: {
    readonly submission: WorkoutSubmission.Type
    readonly saveFailure: Option.Option<WriteFailure>
  }
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  AfterUnsaved: Record<never, never>
  Written: { readonly submitted: PlannedWorkout.Submitted }
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  AlreadyWritten: Record<never, never>
  Refused: { readonly refusal: WorkoutSubmission.Refusal }
  Failed: { readonly error: WriteFailure }
}>

const WorkoutWrite = Data.taggedEnum<WorkoutWrite>()

/** Whether the workout is on the lifter's record, by this visit's write or an earlier one's. */
const isOnRecord = (workoutWrite: WorkoutWrite): boolean =>
  workoutWrite._tag === 'Written' || workoutWrite._tag === 'AlreadyWritten'

/** Whether the workout is still to be saved on this visit: the record plans it, or will once an earlier one is saved. */
const isUnsaved = (workoutWrite: WorkoutWrite): boolean =>
  workoutWrite._tag === 'Unsaved' || workoutWrite._tag === 'AfterUnsaved'

/** A waiting workout and what came of writing it. */
interface WaitingWorkoutWrite {
  readonly waiting: FinishedWorkout.Waiting
  readonly workoutWrite: WorkoutWrite
}

/** `submitted` written as one `transaction`, so a workout is on the record whole or not at all. */
const persistSubmitted = (
  submitted: PlannedWorkout.Submitted
): Effect.Effect<void, WorkoutNotAccepted, SmartServices> =>
  Effect.flatMap(
    persistTransactionBundle(PlannedWorkout.resourcesToWriteOf(submitted)),
    (outcomes) =>
      pipe(
        Arr.findFirst(outcomes, ({ ok }) => !ok),
        Option.match({
          onNone: () => Effect.void,
          onSome: ({ status, issues }) =>
            Effect.fail(
              new WorkoutNotAccepted({
                message:
                  status === HttpStatus.NO_RESPONSE_STATUS
                    ? 'The server gave no answer.'
                    : [`The server answered ${status}`, ...issues.map(({ text }) => text)]
                        .filter((part) => part !== '')
                        .join(': '),
              })
            ),
        })
      )
  )

/**
 * What the lifter's record, read now, makes of `submission`: on it already,
 * refused, or what writing it would put there.
 */
const judgeOnRecord = (
  submission: WorkoutSubmission.Type
): Effect.Effect<
  Either.Either<PlannedWorkout.Submitted, WorkoutWrite>,
  ReadFailure,
  SmartServices
> =>
  Effect.gen(function* () {
    if (yield* isProcedureStored(submission.procedureId)) {
      return Either.left(WorkoutWrite.AlreadyWritten())
    }
    const trainingRecord = yield* readTrainingRecord(submission.patientId)
    if (isDecidedOnPartlyRead(trainingRecord)) {
      return Either.left(
        WorkoutWrite.Refused({ refusal: WorkoutSubmission.Refusal.RecordPartlyReadable() })
      )
    }
    return Either.mapLeft(
      WorkoutSubmission.submit({
        submission,
        subject: IdentifierAndReference.referenceTo({
          resourceType: 'Patient',
          id: submission.patientId,
        }),
        trainingRead: trainingRecord,
      }),
      (refusal) => WorkoutWrite.Refused({ refusal })
    )
  })

/**
 * Save `submission`, as its lifter has checked it, judged on a read of the
 * record made now unless it was written before; a failure is its outcome,
 * and leaves it unsaved.
 */
const saveSubmission = (
  submission: WorkoutSubmission.Type
): Effect.Effect<WorkoutWrite, never, SmartServices> =>
  pipe(
    judgeOnRecord(submission),
    Effect.flatMap(
      Either.match({
        onLeft: Effect.succeed,
        onRight: (submitted) =>
          Effect.as(persistSubmitted(submitted), WorkoutWrite.Written({ submitted })),
      })
    ),
    Effect.catchAll((error) =>
      Effect.succeed(
        WorkoutWrite.Unsaved({ submission, saveFailure: Option.some<WriteFailure>(error) })
      )
    )
  )

/** Check one waiting workout against its lifter's record, writing nothing; a failure is its outcome. */
const checkWaitingWorkout = (
  waiting: FinishedWorkout.Waiting
): Effect.Effect<WorkoutWrite, never, SmartServices> =>
  Option.match(WorkoutSubmission.fromWaiting(waiting), {
    onNone: () =>
      Effect.succeed(WorkoutWrite.Refused({ refusal: WorkoutSubmission.Refusal.NotFromRecords() })),
    onSome: (submission) =>
      pipe(
        judgeOnRecord(submission),
        Effect.map(
          Either.match({
            onLeft: (judged) => judged,
            onRight: () => WorkoutWrite.Unsaved({ submission, saveFailure: Option.none() }),
          })
        ),
        Effect.catchAll((error) => Effect.succeed(WorkoutWrite.Failed({ error })))
      ),
  })

/**
 * Check one lifter's waiting workouts, writing nothing, each on its own
 * against the record as it stands, in the order performed: {@link inTurn}
 * says which wait for an earlier one.
 */
const checkWaitingWorkouts = (
  waitingOfLifter: ReadonlyArray<FinishedWorkout.Waiting>
): Effect.Effect<ReadonlyArray<WaitingWorkoutWrite>, never, SmartServices> =>
  Effect.forEach(WorkoutSubmission.inOrderPerformed(waitingOfLifter), (waiting) =>
    Effect.map(checkWaitingWorkout(waiting), (workoutWrite) => ({ waiting, workoutWrite }))
  )

/**
 * One lifter's workouts, in the order performed, each as it stands in turn:
 * each decides the loads the next was planned at, so once one is unsaved, or
 * its save is under way, the later ones wait for it, and once one has failed
 * they fail with it. One on the record stays so, whatever came before it,
 * and passes on what holds the later ones back. One removed from the phone
 * holds nothing back, as if it were not there, and keeps its own write.
 */
const inTurn = (
  writesOfLifter: ReadonlyArray<WaitingWorkoutWrite>,
  {
    isRemoved,
    isSaving,
  }: {
    readonly isRemoved: (id: FinishedWorkout.Id) => boolean
    readonly isSaving: (id: FinishedWorkout.Id) => boolean
  }
): ReadonlyArray<WaitingWorkoutWrite> =>
  Arr.mapAccum(
    writesOfLifter,
    Option.none<WorkoutWrite>(),
    (heldBackAs, ownWrite): [Option.Option<WorkoutWrite>, WaitingWorkoutWrite] => {
      const { finishedWorkout } = ownWrite.waiting
      if (isRemoved(finishedWorkout)) return [heldBackAs, ownWrite]
      const workoutWrite = isOnRecord(ownWrite.workoutWrite)
        ? ownWrite.workoutWrite
        : Option.getOrElse(heldBackAs, () => ownWrite.workoutWrite)
      const laterHeldBackAs = Match.value(workoutWrite).pipe(
        Match.tag('Failed', (failure) => Option.some<WorkoutWrite>(failure)),
        Match.tag('Unsaved', 'AfterUnsaved', () =>
          Option.some<WorkoutWrite>(WorkoutWrite.AfterUnsaved())
        ),
        Match.orElse(() =>
          Option.orElse(heldBackAs, () =>
            isSaving(finishedWorkout)
              ? Option.some<WorkoutWrite>(WorkoutWrite.AfterUnsaved())
              : Option.none()
          )
        )
      )
      return [laterHeldBackAs, { waiting: ownWrite.waiting, workoutWrite }]
    }
  )[1]

export {
  checkWaitingWorkouts,
  inTurn,
  isOnRecord,
  isUnsaved,
  saveSubmission,
  type WaitingWorkoutWrite,
  WorkoutNotAccepted,
  WorkoutWrite,
  type WriteFailure,
}
