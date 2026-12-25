import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { SubmittedWorkout, type TrainingPlanDefinition } from '@wildflowerhealthio/strength-core'
import {
  type LatestWorkoutChange,
  LiftProgressView,
  WorkoutCorrectionView,
  WorkoutHistoryView,
} from '@wildflowerhealthio/strength-react'
import type { WorkoutHistory } from '@wildflowerhealthio/strength-record'
import { Either, Option, pipe } from 'effect'
import { type JSX, useMemo, useState } from 'react'

import { useLifterRecord } from '../-lifter-tab.tsx'
import { now } from '../../../../clock.ts'
import { workoutCorrectionIdMinter } from '../../../../ids/workout-correction-id-minter.ts'
import type { StrengthSession } from '../../../../session/strength-session.ts'
import {
  useStrengthTransactionWrite,
  useStrengthWriting,
} from '../../../../session/use-strength-write.ts'

/**
 * What one removal of a workout writes, fixed at its first attempt so a
 * retry writes the same resources.
 */
interface RemovalAttempt {
  /** The id of the `Procedure` of the workout removed. */
  readonly procedureId: string
  readonly resources: readonly FhirResourceWithId[]
}

/**
 * A correction of the latest workout, open on the page: the workout as it
 * stood when "Correct" was tapped, the `mintId` that names what the
 * correction adds, and, once "Save" has been tapped, the
 * correction that first attempt made, which a retry writes again.
 */
interface OpenCorrection {
  readonly submittedWorkout: SubmittedWorkout.Type
  readonly mintId: (idToMint: SubmittedWorkout.IdToMint) => string
  readonly attempted: Option.Option<SubmittedWorkout.Corrected>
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
 * correction or a removal: `SubmittedWorkout.latest` reads it back,
 * `WorkoutHistoryView` offers "Correct" and "Remove" on it, "Correct" opens
 * `WorkoutCorrectionView` in place of the lists, and what
 * `SubmittedWorkout.correct` or `remove` returns is written as one
 * transaction.
 *
 * @remarks
 * A transaction lands whole or not at all, so no part of a change is ever
 * on the record alone. The first attempt at a change still fixes what it
 * writes ({@link RemovalAttempt}, {@link OpenCorrection}), and a retry sends
 * the same resources: when a response is lost the server may hold the change
 * already, and the same `PUT`s leave it as it is. The record is read again
 * after every attempt; a removal whose workout is no longer the latest once
 * it is has landed, and its error is dropped.
 */
const ChangeableWorkouts = ({
  session,
  trainingPlanDefinition,
  workoutHistory,
}: ChangeableWorkoutsProps): JSX.Element => {
  const changeWrite = useStrengthTransactionWrite(session, 'workout-change')
  const writing = useStrengthWriting(session)
  const [removalAttempt, setRemovalAttempt] = useState<Option.Option<RemovalAttempt>>(Option.none())
  const [openCorrection, setOpenCorrection] = useState<Option.Option<OpenCorrection>>(Option.none())
  const latestSubmittedWorkout = useMemo(
    () => SubmittedWorkout.latest({ trainingPlanDefinition, ...workoutHistory }),
    [trainingPlanDefinition, workoutHistory]
  )

  if (Option.isSome(openCorrection)) {
    const { submittedWorkout, mintId, attempted } = openCorrection.value
    return (
      <WorkoutCorrectionView
        submittedWorkout={submittedWorkout}
        correct={(setRepsByExerciseId) =>
          Option.match(attempted, {
            onSome: (corrected) => Either.right(corrected),
            onNone: () =>
              SubmittedWorkout.correct({
                submittedWorkout,
                workoutProcedures: workoutHistory.workoutProcedures,
                setRepsByExerciseId,
                mintId,
              }),
          })
        }
        saveCorrection={(corrected) => {
          setOpenCorrection(
            Option.some({ submittedWorkout, mintId, attempted: Option.some(corrected) })
          )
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
        setsFixed={Option.isSome(attempted) && !writing}
        error={changeWrite.error}
      />
    )
  }

  const latestWorkoutChangeOf = (submittedWorkout: SubmittedWorkout.Type): LatestWorkoutChange => {
    const procedureId = submittedWorkout.workoutProcedure.id
    const removalAttemptHere = Option.filter(
      removalAttempt,
      (attempt) => attempt.procedureId === procedureId
    )
    return {
      submittedWorkout,
      removal: SubmittedWorkout.remove({
        submittedWorkout,
        workoutProcedures: workoutHistory.workoutProcedures,
      }),
      startCorrection: () => {
        changeWrite.reset()
        setRemovalAttempt(Option.none())
        setOpenCorrection(
          Option.some({
            submittedWorkout,
            mintId: workoutCorrectionIdMinter(submittedWorkout),
            attempted: Option.none(),
          })
        )
      },
      removeWorkout: (removed) => {
        const attempt = Option.getOrElse(removalAttemptHere, (): RemovalAttempt => ({
          procedureId,
          resources: SubmittedWorkout.removedResourcesOf(removed),
        }))
        setRemovalAttempt(Option.some(attempt))
        changeWrite.mutate(attempt.resources, {
          onSuccess: () => {
            setRemovalAttempt(Option.none())
          },
        })
      },
      pending: writing,
      error: Option.isSome(removalAttemptHere) ? changeWrite.error : null,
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
 * removed ({@link ChangeableWorkouts}); until then, and with no program, the
 * workouts only read.
 */
const LifterWorkouts = ({
  workoutHistory,
}: {
  readonly workoutHistory: WorkoutHistory
}): JSX.Element => {
  const lifterRecordRead = useLifterRecord()
  return pipe(
    Option.liftPredicate(lifterRecordRead, (read) => read.kind === 'read'),
    Option.flatMap(({ session, trainingRecord }) =>
      Option.map(trainingRecord.current, ({ trainingPlanDefinition }) => (
        <ChangeableWorkouts
          key="changeable"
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
  )
}

export { LifterWorkouts }
