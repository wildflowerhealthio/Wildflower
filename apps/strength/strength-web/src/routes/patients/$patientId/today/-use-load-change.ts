import {
  ExerciseRequest,
  type Load,
  type PlannedWorkout,
  TrainingPlanDefinition,
} from '@wildflowerhealthio/strength-core'
import { type DateTime, Either, Option } from 'effect'
import { useState } from 'react'

import type { TrainingRecord } from '@wildflowerhealthio/strength-record'
import { now } from '../../../../clock.ts'
import { mintResourceId } from '../../../../ids/mint-resource-id.ts'
import type { StrengthSession } from '../../../../session/strength-session.ts'
import { mayHaveBeenWritten, useStrengthWrite } from '../../../../session/use-strength-write.ts'

/**
 * What one change of an exercise's load writes from, fixed once its write
 * starts so a retry writes the same resources: the planned workout it was
 * made on, the exercise in it, the load changed to, the id of the
 * `ExerciseRequest` it issues, and when it is issued.
 */
interface LoadChangeAttempt {
  readonly plannedWorkout: PlannedWorkout.Type
  readonly plannedWorkoutExercise: PlannedWorkout.Exercise
  readonly load: Load.Type
  readonly nextServiceRequestId: string
  readonly authoredOn: DateTime.Utc
  /** Whether its write has succeeded: it then only waits for the record read again. */
  readonly isWritten: boolean
  /** Whether a write of it went unanswered, so it may be on the record already. */
  readonly mayAlreadyBeSaved: boolean
  /** The record as read when its latest write started: one read after that write is another. */
  readonly writtenOver: TrainingRecord
}

/** A lifter's change of one exercise's load from Today, as {@link useLoadChange} writes it. */
interface LoadChangeWrite {
  /**
   * Changes the load of one exercise of the planned workout shown: what
   * `ExerciseRequest.changeLoad` returns, written in one transaction. While a
   * change is unwritten it writes that one again, whatever it is given.
   */
  readonly changeLoad: (
    loadChange: Pick<LoadChangeAttempt, 'plannedWorkout' | 'plannedWorkoutExercise' | 'load'>
  ) => void
  /** The change being written, or whose write went unanswered; `None` with none. */
  readonly unwritten: Option.Option<LoadChangeAttempt>
  /**
   * The planned workout to keep showing: the one a change was made on, until
   * the change is written and the record read after the write has arrived,
   * whatever that record plans.
   */
  readonly pinnedPlannedWorkout: Option.Option<PlannedWorkout.Type>
  /** Why the last change was refused or its write failed; `null` when it was not. */
  readonly error: unknown
  /** Forgets why the last change failed, once the lifter has gone on to something else. */
  readonly forgetError: () => void
}

/**
 * The write behind "Change weight": `ExerciseRequest.changeLoad` closes the
 * exercise's active `ExerciseRequest` and issues one at the new load in its
 * place, and both are written in one transaction, so the exercise always has one.
 *
 * @remarks
 * A refusal wrote nothing, so it lets the change go, to be edited or cancelled.
 * A write with no answer may have landed, so then it can't be. The attempt is fixed once its write starts
 * ({@link LoadChangeAttempt}): until it is written the caller keeps showing
 * its planned workout and offers nothing but the same change again, which
 * writes the same load under the same ids, overwriting what landed. A change
 * `ExerciseRequest.changeLoad` refuses starts no write and fixes nothing.
 *
 * A write can settle a render before the record read after it arrives, and
 * that stale record may plan a workout without the change, or none. So a
 * written attempt is let go once `trainingRecord` is another read than the
 * one its write started over — each read is a new object — whether or not it
 * plans a workout: a record holding two active requests for the lift (say,
 * another device changed it too) shows its refusal and restart, rather than
 * the workout the change was made on, whose request is now closed.
 *
 * @param write - The lifter's session, and their training record as it was
 *   last read
 */
const useLoadChange = ({
  session,
  trainingRecord,
}: {
  readonly session: StrengthSession
  readonly trainingRecord: TrainingRecord
}): LoadChangeWrite => {
  const loadChangeWrite = useStrengthWrite(session, 'load-change')
  const [loadChangeAttempt, setLoadChangeAttempt] = useState<Option.Option<LoadChangeAttempt>>(
    Option.none()
  )
  const [loadChangeRefusal, setLoadChangeRefusal] = useState<unknown>(null)
  const unwritten = Option.filter(loadChangeAttempt, (attempt) => !attempt.isWritten)
  if (
    Option.exists(
      loadChangeAttempt,
      (attempt) => attempt.isWritten && attempt.writtenOver !== trainingRecord
    )
  )
    setLoadChangeAttempt(Option.none())

  const changeLoad: LoadChangeWrite['changeLoad'] = (loadChange) => {
    const attempt: LoadChangeAttempt = {
      ...Option.getOrElse(unwritten, () => ({
        ...loadChange,
        nextServiceRequestId: mintResourceId(),
        authoredOn: now(),
        isWritten: false,
        mayAlreadyBeSaved: false,
      })),
      writtenOver: trainingRecord,
    }
    Either.match(
      ExerciseRequest.changeLoad({
        exerciseRequest: attempt.plannedWorkoutExercise.exerciseRequest,
        progressionRule: TrainingPlanDefinition.Exercise.progressionRuleOf(
          attempt.plannedWorkoutExercise.trainingPlanDefinitionExercise
        ),
        load: attempt.load,
        nextServiceRequestId: attempt.nextServiceRequestId,
        authoredOn: attempt.authoredOn,
      }),
      {
        onLeft: setLoadChangeRefusal,
        onRight: ({ current, next }) => {
          setLoadChangeRefusal(null)
          setLoadChangeAttempt(Option.some(attempt))
          loadChangeWrite.mutate([current, next], {
            onSuccess: () => {
              setLoadChangeAttempt(Option.some({ ...attempt, isWritten: true }))
            },
            onError: (writeError) => {
              setLoadChangeAttempt(
                attempt.mayAlreadyBeSaved || mayHaveBeenWritten(writeError)
                  ? Option.some({ ...attempt, mayAlreadyBeSaved: true })
                  : Option.none()
              )
            },
          })
        },
      }
    )
  }

  return {
    changeLoad,
    unwritten,
    pinnedPlannedWorkout: Option.map(loadChangeAttempt, (attempt) => attempt.plannedWorkout),
    error: loadChangeRefusal ?? loadChangeWrite.error,
    forgetError: () => {
      setLoadChangeRefusal(null)
      loadChangeWrite.reset()
    },
  }
}

export { useLoadChange, type LoadChangeAttempt, type LoadChangeWrite }
