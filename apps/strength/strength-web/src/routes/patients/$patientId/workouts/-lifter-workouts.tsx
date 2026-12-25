import { ReadFailureLine } from '@wildflowerhealthio/smart-app-react'
import { SubmittedWorkout, type TrainingPlanDefinition } from '@wildflowerhealthio/strength-core'
import {
  type LatestWorkoutChange,
  LiftProgressView,
  WorkoutCorrectionView,
  WorkoutHistoryView,
} from '@wildflowerhealthio/strength-react'
import type { WorkoutHistory } from '@wildflowerhealthio/strength-record'
import { Data, Either, Match, Option, pipe } from 'effect'
import { type JSX, useMemo, useState } from 'react'

import { type LifterRecord, useLifterRecord } from '../-lifter-tab.tsx'
import { now } from '../../../../clock.ts'
import { workoutCorrectionIdMinter } from '../../../../ids/workout-correction-id-minter.ts'
import type { StrengthSession } from '../../../../session/strength-session.ts'
import {
  TransactionNotAccepted,
  useStrengthTransactionWrite,
  useStrengthWriting,
} from '../../../../session/use-strength-write.ts'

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

/** A correction is open on a workout the record, as read since, no longer holds. */
class WorkoutNoLongerOnRecord extends Data.TaggedError('WorkoutNoLongerOnRecord')<{
  /** The id of the workout's `Procedure`. */
  readonly procedureId: string
}> {
  // Data.TaggedError leaves `.message` empty by default; this one is shown to the lifter.
  override get message(): string {
    return 'This workout is no longer on your record, so it can’t be corrected.'
  }
}

/** Whether a write failed with nothing to say what the server did, so it may have landed. */
const mayHaveBeenWritten = (writeError: unknown): boolean =>
  writeError instanceof TransactionNotAccepted && writeError.mayHaveBeenWritten

/** Props for {@link ChangeableWorkouts}. */
interface ChangeableWorkoutsProps {
  readonly session: StrengthSession
  /** The program the lifter follows: the latest workout under it is the one that can be changed. */
  readonly trainingPlanDefinition: TrainingPlanDefinition.Type
  readonly workoutHistory: WorkoutHistory
}

/**
 * The lifter's workouts with the latest one under their program open to a
 * correction or a removal: `SubmittedWorkout.latest` reads it back,
 * `WorkoutHistoryView` offers "Correct" and "Remove" on it, "Correct" opens
 * `WorkoutCorrectionView` in place of the lists, and what
 * `SubmittedWorkout.correct` or `remove` returns is written as one
 * transaction.
 *
 * @remarks
 * Every attempt, a retry too, is made over the record as it was last read,
 * never from what an earlier attempt worked out: the record is read again
 * after each write, and core refuses when something has been built on the
 * workout since, or a correction's workout is no longer the latest. A
 * transaction lands whole or not at all, so a retry meets one of two
 * records: the workout as it was, where it writes what the first attempt
 * wrote (a correction's `mintId` is kept, and a removal mints nothing), or
 * the change already there after an answer that never came, where a
 * correction to the reps recorded rewrites each resource as it is and a
 * removed workout is no longer offered.
 *
 * After a refusal nothing was written, and a correction's sets stay open to
 * change. With no answer it may have been, so they are fixed until a retry
 * is answered.
 */
const ChangeableWorkouts = ({
  session,
  trainingPlanDefinition,
  workoutHistory,
}: ChangeableWorkoutsProps): JSX.Element => {
  const changeWrite = useStrengthTransactionWrite(session, 'workout-change')
  const writing = useStrengthWriting(session)
  /** The id of the `Procedure` of the workout whose removal was last attempted: where its error shows. */
  const [removalProcedureId, setRemovalProcedureId] = useState<Option.Option<string>>(Option.none())
  const [openCorrection, setOpenCorrection] = useState<Option.Option<OpenCorrection>>(Option.none())
  const latestSubmittedWorkout = useMemo(
    () => SubmittedWorkout.latest({ trainingPlanDefinition, ...workoutHistory }),
    [trainingPlanDefinition, workoutHistory]
  )

  if (Option.isSome(openCorrection)) {
    const { mintId, submittedWorkout: submittedWorkoutWhenOpened } = openCorrection.value
    const procedureId = submittedWorkoutWhenOpened.workoutProcedure.id
    // The workout as the record holds it now, while it is still the latest;
    // once it is not, core refuses it as it was for the workout started since.
    const submittedWorkout = pipe(
      latestSubmittedWorkout,
      Option.filter(({ workoutProcedure }) => workoutProcedure.id === procedureId),
      Option.getOrElse(() => submittedWorkoutWhenOpened)
    )
    const stillOnRecord = workoutHistory.workoutProcedures.some(({ id }) => id === procedureId)
    return (
      <WorkoutCorrectionView
        submittedWorkout={submittedWorkout}
        correct={(setRepsByExerciseId) =>
          stillOnRecord
            ? SubmittedWorkout.correct({
                submittedWorkout,
                workoutProcedures: workoutHistory.workoutProcedures,
                setRepsByExerciseId,
                mintId,
              })
            : Either.left(new WorkoutNoLongerOnRecord({ procedureId }))
        }
        saveCorrection={(corrected) => {
          changeWrite.mutate(SubmittedWorkout.correctedResourcesOf(corrected), {
            onSuccess: () => {
              setOpenCorrection(Option.none())
            },
          })
        }}
        cancelCorrection={() => {
          changeWrite.reset()
          setOpenCorrection(Option.none())
        }}
        pending={writing}
        setsFixed={mayHaveBeenWritten(changeWrite.error) && !writing}
        error={changeWrite.error}
      />
    )
  }

  const latestWorkoutChangeOf = (submittedWorkout: SubmittedWorkout.Type): LatestWorkoutChange => {
    const procedureId = submittedWorkout.workoutProcedure.id
    return {
      submittedWorkout,
      removal: SubmittedWorkout.remove({
        submittedWorkout,
        workoutProcedures: workoutHistory.workoutProcedures,
      }),
      startCorrection: () => {
        changeWrite.reset()
        setRemovalProcedureId(Option.none())
        setOpenCorrection(
          Option.some({ submittedWorkout, mintId: workoutCorrectionIdMinter(submittedWorkout) })
        )
      },
      removeWorkout: (removed) => {
        setRemovalProcedureId(Option.some(procedureId))
        changeWrite.mutate(SubmittedWorkout.removedResourcesOf(removed), {
          onSuccess: () => {
            setRemovalProcedureId(Option.none())
          },
        })
      },
      pending: writing,
      error: Option.contains(removalProcedureId, procedureId) ? changeWrite.error : null,
    }
  }

  return (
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
        latestWorkoutChange={Option.map(latestSubmittedWorkout, latestWorkoutChangeOf)}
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
