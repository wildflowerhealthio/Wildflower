import { useMutation, useQueryClient } from '@tanstack/react-query'
import { PartialBanner } from '@wildflowerhealthio/react-tundraish'
import { ReadFailureLine } from '@wildflowerhealthio/smart-app-react'
import { SubmittedWorkout, type TrainingPlanDefinition } from '@wildflowerhealthio/strength-core'
import {
  type LatestWorkoutChange,
  LiftProgressView,
  WorkoutCorrectionView,
  WorkoutHistoryView,
} from '@wildflowerhealthio/strength-react'
import type { WorkoutHistory } from '@wildflowerhealthio/strength-record'
import { Either, Match, Option, pipe } from 'effect'
import { type JSX, useState } from 'react'

import { type LifterRecord, useLifterRecord } from '../-lifter-tab.tsx'
import { now } from '../../../../clock.ts'
import { workoutCorrectionIdMinter } from '../../../../ids/workout-correction-id-minter.ts'
import { trainingRecordQueryOf, workoutHistoryQueryOf } from '../../../../record/record-queries.ts'
import { strengthKeyOf, type StrengthSession } from '../../../../session/strength-session.ts'
import {
  TransactionNotAccepted,
  useStrengthTransactionWrite,
  useStrengthWriting,
} from '../../../../session/use-strength-write.ts'
import {
  correctionOf,
  latestChangeableWorkoutOf,
  type RecordRead,
  resourcesOfWorkoutChange,
  type WorkoutChange,
  WorkoutChangeRefused,
} from './-workout-change.ts'

/**
 * A correction of a workout, open on the page: the workout as it stood when
 * "Correct" was tapped, shown while no later read holds it as the latest,
 * and the `mintId` that names what the correction adds, the same on every
 * attempt.
 */
interface OpenCorrection {
  readonly submittedWorkout: SubmittedWorkout.Type
  readonly mintId: (idToMint: SubmittedWorkout.IdToMint) => string
}

/** Whether a write failed with nothing to say what the server did, so it may have landed. */
const mayHaveBeenWritten = (writeError: unknown): boolean =>
  writeError instanceof TransactionNotAccepted && writeError.mayHaveBeenWritten

/**
 * The lifter's record read from the server now, whatever is cached: the
 * training record and the workout history, each put in the cache the
 * screens read, so they show what was found.
 */
const useReadRecordAfresh = (session: StrengthSession): (() => Promise<RecordRead>) => {
  const queryClient = useQueryClient()
  return () =>
    Promise.all([
      queryClient.query({
        ...trainingRecordQueryOf(session.runAuthed, session.patientId),
        staleTime: 0,
      }),
      queryClient.query({
        ...workoutHistoryQueryOf(session.runAuthed, session.patientId),
        staleTime: 0,
      }),
    ]).then(([trainingRecord, workoutHistory]) => ({
      trainingPlanDefinition: Option.map(
        trainingRecord.current,
        ({ trainingPlanDefinition }) => trainingPlanDefinition
      ),
      workoutHistory,
    }))
}

/** Props for {@link ChangeableWorkouts}. */
interface ChangeableWorkoutsProps {
  readonly session: StrengthSession
  /** The program the lifter follows: the latest workout under it is the one that can be changed. */
  readonly trainingPlanDefinition: TrainingPlanDefinition.Type
  readonly workoutHistory: WorkoutHistory
}

/**
 * The lifter's workouts with the latest one under their program open to a
 * correction or a removal: `WorkoutHistoryView` offers "Correct" and
 * "Remove" on it, "Correct" opens `WorkoutCorrectionView` in place of the
 * lists, and what `SubmittedWorkout.correct` or `remove` returns is written
 * as one transaction.
 *
 * @remarks
 * What the page shows is a cached read, which may be minutes old. So every
 * attempt — "Remove workout" in the dialog and every "Save", a retry too —
 * first reads the training record and the workout history from the server
 * and waits for both, then judges the change on what that read found
 * (`-workout-change.ts`) and writes what it then makes; nothing an earlier
 * attempt or the page worked out is sent. A read that fails writes nothing
 * and is shown; a change the fresh record refuses writes nothing and says
 * why ({@link WorkoutChangeRefused}). Tapping "Correct" or "Remove" reads
 * afresh too, with the controls disabled until it lands, so what is shown
 * and confirmed is current.
 *
 * That leaves the time between an attempt's read and its write, a request
 * apart: a workout submitted from another device inside it is still written
 * over. Only a precondition on the write (`If-Match` on each entry, which
 * `fhir-r4`'s bundle writer does not send) closes it.
 *
 * A transaction lands whole or not at all, so an attempt after an answer
 * that never came meets either the workout as it was, and writes the change
 * again, or the change already there: a correction to the reps recorded
 * rewrites each resource as it is, and a removed workout is refused as no
 * longer on the record. After a refusal nothing was written, and a
 * correction's sets stay open to change; with no answer it may have been, so
 * they are fixed until a retry is answered.
 */
const ChangeableWorkouts = ({
  session,
  trainingPlanDefinition,
  workoutHistory,
}: ChangeableWorkoutsProps): JSX.Element => {
  const readRecordAfresh = useReadRecordAfresh(session)
  const changeWrite = useStrengthTransactionWrite(
    session,
    'workout-change',
    (workoutChange: WorkoutChange) =>
      readRecordAfresh().then((recordRead) =>
        Either.match(resourcesOfWorkoutChange(workoutChange, recordRead), {
          onLeft: (refused) => Promise.reject(refused),
          onRight: (resources) => Promise.resolve(resources),
        })
      )
  )
  // Under the lifter's key, so the controls wait on it as on a write. A read
  // that fails here is said by the read lines, and by the attempt's own read.
  const recordRefresh = useMutation({
    mutationKey: [...strengthKeyOf(session.patientId), 'workout-change-refresh'],
    mutationFn: readRecordAfresh,
  })
  const writing = useStrengthWriting(session)
  /** The id of the `Procedure` of the workout whose removal was last attempted. */
  const [removalProcedureId, setRemovalProcedureId] = useState<Option.Option<string>>(Option.none())
  const [openCorrection, setOpenCorrection] = useState<Option.Option<OpenCorrection>>(Option.none())
  const recordRead: RecordRead = {
    trainingPlanDefinition: Option.some(trainingPlanDefinition),
    workoutHistory,
  }
  const latestChangeableWorkout = latestChangeableWorkoutOf(recordRead)
  const latestIfWhollyRead = Either.getOrElse(
    latestChangeableWorkout,
    (): Option.Option<SubmittedWorkout.Type> => Option.none()
  )

  if (Option.isSome(openCorrection)) {
    const { mintId, submittedWorkout: submittedWorkoutWhenOpened } = openCorrection.value
    const procedureId = submittedWorkoutWhenOpened.workoutProcedure.id
    return (
      <WorkoutCorrectionView
        // The workout as the record holds it now, while it is still the latest.
        submittedWorkout={pipe(
          latestIfWhollyRead,
          Option.filter(({ workoutProcedure }) => workoutProcedure.id === procedureId),
          Option.getOrElse(() => submittedWorkoutWhenOpened)
        )}
        correct={(setRepsByExerciseId) =>
          correctionOf({ kind: 'correction', procedureId, setRepsByExerciseId, mintId }, recordRead)
        }
        saveCorrection={(setRepsByExerciseId) => {
          changeWrite.mutate(
            { kind: 'correction', procedureId, setRepsByExerciseId, mintId },
            {
              onSuccess: () => {
                setOpenCorrection(Option.none())
              },
            }
          )
        }}
        cancelCorrection={() => {
          changeWrite.reset()
          setOpenCorrection(Option.none())
        }}
        pending={writing}
        saving={changeWrite.isPending}
        setsFixed={mayHaveBeenWritten(changeWrite.error) && !writing}
        // A refusal on the record just read shows where the decisions would.
        error={changeWrite.error instanceof WorkoutChangeRefused ? null : changeWrite.error}
      />
    )
  }

  const latestWorkoutChangeOf = (submittedWorkout: SubmittedWorkout.Type): LatestWorkoutChange => {
    const procedureId = submittedWorkout.workoutProcedure.id
    const removal = SubmittedWorkout.remove({
      submittedWorkout,
      workoutProcedures: workoutHistory.workoutProcedures,
    })
    return {
      submittedWorkout,
      removal,
      startRemoval: () => {
        recordRefresh.mutate()
      },
      startCorrection: () => {
        changeWrite.reset()
        setRemovalProcedureId(Option.none())
        setOpenCorrection(
          Option.some({ submittedWorkout, mintId: workoutCorrectionIdMinter(submittedWorkout) })
        )
        recordRefresh.mutate()
      },
      removeWorkout: () => {
        setRemovalProcedureId(Option.some(procedureId))
        changeWrite.mutate(
          { kind: 'removal', procedureId },
          {
            onSuccess: () => {
              setRemovalProcedureId(Option.none())
            },
          }
        )
      },
      pending: writing,
      error: Match.value(changeWrite.error).pipe(
        Match.when(
          () => Option.isNone(removalProcedureId),
          () => null
        ),
        // An answer that never came is about the workout it was sent for: once
        // that one is no longer the latest, the removal landed.
        Match.when(
          (writeError) =>
            mayHaveBeenWritten(writeError) && !Option.contains(removalProcedureId, procedureId),
          () => null
        ),
        // The line in place of the actions already says why this workout cannot be changed.
        Match.when(
          (writeError) => writeError instanceof WorkoutChangeRefused && Either.isLeft(removal),
          () => null
        ),
        Match.orElse((writeError) => writeError)
      ),
    }
  }

  return (
    <>
      {Either.isLeft(latestChangeableWorkout) ? (
        <PartialBanner>
          Because part of your workout history could not be read, the latest workout can’t be
          corrected or removed here: a later workout, or one of its sets, may be among what is left
          out.
        </PartialBanner>
      ) : null}
      <LiftProgressView
        workoutProcedures={workoutHistory.workoutProcedures}
        exerciseSetObservations={workoutHistory.exerciseSetObservations}
        exerciseRequests={workoutHistory.exerciseRequests}
        now={now}
      />
      <WorkoutHistoryView
        workoutProcedures={workoutHistory.workoutProcedures}
        exerciseSetObservations={workoutHistory.exerciseSetObservations}
        exerciseRequests={workoutHistory.exerciseRequests}
        latestWorkoutChange={Option.map(latestIfWhollyRead, latestWorkoutChangeOf)}
      />
    </>
  )
}

/**
 * A lifter's workouts: `LiftProgressView`, each lift's load over them, above
 * `WorkoutHistoryView`. Once the lifter's training record is read and names
 * the program they follow, the latest workout under it can be corrected or
 * removed ({@link ChangeableWorkouts}); while it is read, and with no
 * program, the workouts only read.
 *
 * @remarks
 * A training record read that failed is said above the workouts, as Today
 * and Plan say it: it is why nothing can be corrected or removed. When it is
 * a later read that failed, the record last read still names the program,
 * so a change open over it stays open.
 */
const LifterWorkouts = ({
  workoutHistory,
}: {
  readonly workoutHistory: WorkoutHistory
}): JSX.Element => {
  const lifterRecordRead = useLifterRecord()
  const lifterRecord = Match.value(lifterRecordRead).pipe(
    Match.when({ kind: 'read' }, (read): Option.Option<LifterRecord> => Option.some(read)),
    Match.when({ kind: 'failed' }, ({ lastRead }) => lastRead),
    Match.when({ kind: 'loading' }, () => Option.none()),
    Match.exhaustive
  )
  return (
    <>
      {lifterRecordRead.kind === 'failed' ? (
        <ReadFailureLine subject="your training" error={lifterRecordRead.error} />
      ) : null}
      {pipe(
        lifterRecord,
        Option.flatMap(({ session, trainingRecord }) =>
          Option.map(trainingRecord.current, ({ trainingPlanDefinition }) => (
            <ChangeableWorkouts
              key="workouts"
              session={session}
              trainingPlanDefinition={trainingPlanDefinition}
              workoutHistory={workoutHistory}
            />
          ))
        ),
        Option.getOrElse(() => (
          <>
            <LiftProgressView
              workoutProcedures={workoutHistory.workoutProcedures}
              exerciseSetObservations={workoutHistory.exerciseSetObservations}
              exerciseRequests={workoutHistory.exerciseRequests}
              now={now}
            />
            <WorkoutHistoryView
              workoutProcedures={workoutHistory.workoutProcedures}
              exerciseSetObservations={workoutHistory.exerciseSetObservations}
              exerciseRequests={workoutHistory.exerciseRequests}
            />
          </>
        ))
      )}
    </>
  )
}

export { LifterWorkouts }
