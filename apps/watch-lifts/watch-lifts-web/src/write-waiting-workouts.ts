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
import { Array as Arr, Data, Effect, Either, Option, pipe } from 'effect'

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
 * What came of writing one waiting workout:
 *
 * - `Written` — it is on the lifter's record, with what was submitted.
 * - `AlreadyWritten` — an earlier visit wrote it, and the phone was not told.
 * - `Refused` — it can't be written on the record as it stands.
 * - `Failed` — a read or the write failed, or that of an earlier workout of
 *   the lifter's, which has to go on the record first.
 */
type WorkoutWrite = Data.TaggedEnum<{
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

/** Write `submission`, judged on a read of the lifter's record made now, unless it was written before. */
const writeSubmission = (
  submission: WorkoutSubmission.Type
): Effect.Effect<WorkoutWrite, WriteFailure, SmartServices> =>
  Effect.gen(function* () {
    if (yield* isProcedureStored(submission.procedureId)) return WorkoutWrite.AlreadyWritten()
    const trainingRecord = yield* readTrainingRecord(submission.patientId)
    if (isDecidedOnPartlyRead(trainingRecord)) {
      return WorkoutWrite.Refused({ refusal: WorkoutSubmission.Refusal.RecordPartlyReadable() })
    }
    return yield* Either.match(
      WorkoutSubmission.submit({
        submission,
        subject: IdentifierAndReference.referenceTo({
          resourceType: 'Patient',
          id: submission.patientId,
        }),
        trainingRead: trainingRecord,
      }),
      {
        onLeft: (refusal) => Effect.succeed(WorkoutWrite.Refused({ refusal })),
        onRight: (submitted) =>
          Effect.as(persistSubmitted(submitted), WorkoutWrite.Written({ submitted })),
      }
    )
  })

/** Write one waiting workout; a failure is its outcome. */
const writeWaitingWorkout = (
  waiting: FinishedWorkout.Waiting
): Effect.Effect<WorkoutWrite, never, SmartServices> =>
  Option.match(WorkoutSubmission.fromWaiting(waiting), {
    onNone: () =>
      Effect.succeed(WorkoutWrite.Refused({ refusal: WorkoutSubmission.Refusal.NotFromRecords() })),
    onSome: (submission) =>
      Effect.catchAll(writeSubmission(submission), (error) =>
        Effect.succeed(WorkoutWrite.Failed({ error }))
      ),
  })

/**
 * Write one lifter's waiting workouts, in the order performed: each decides
 * the loads the next was planned at, so once one fails the later ones are not
 * tried and fail with it.
 */
const writeWaitingWorkouts = (
  waitingOfLifter: ReadonlyArray<FinishedWorkout.Waiting>
): Effect.Effect<ReadonlyArray<WaitingWorkoutWrite>, never, SmartServices> =>
  Effect.reduce(
    WorkoutSubmission.inOrderPerformed(waitingOfLifter),
    Arr.empty<WaitingWorkoutWrite>(),
    (earlier, waiting) =>
      pipe(
        Arr.last(earlier),
        Option.map(({ workoutWrite }) => workoutWrite),
        Option.filter(WorkoutWrite.$is('Failed')),
        Option.match({
          onNone: () => writeWaitingWorkout(waiting),
          onSome: (earlierFailure) => Effect.succeed<WorkoutWrite>(earlierFailure),
        }),
        Effect.map((workoutWrite) => [...earlier, { waiting, workoutWrite }])
      )
  )

export {
  isOnRecord,
  type WaitingWorkoutWrite,
  WorkoutNotAccepted,
  WorkoutWrite,
  type WriteFailure,
  writeWaitingWorkouts,
}
