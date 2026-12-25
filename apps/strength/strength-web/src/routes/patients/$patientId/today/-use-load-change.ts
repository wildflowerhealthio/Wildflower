import {
  ExerciseRequest,
  type Load,
  type PlannedWorkout,
  TrainingPlanDefinition,
} from '@wildflowerhealthio/strength-core-js'
import { type DateTime, Either, Option } from 'effect'
import { useState } from 'react'

import { now } from '../../../../clock.ts'
import { mintResourceId } from '../../../../ids/mint-resource-id.ts'
import type { StrengthSession } from '../../../../session/strength-session.ts'
import { useStrengthWrite } from '../../../../session/use-strength-write.ts'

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
}

/** A lifter's change of one exercise's load from Today, as {@link useLoadChange} writes it. */
interface LoadChangeWrite {
  /**
   * Changes the load of one exercise of the planned workout shown: what
   * `ExerciseRequest.changeLoad` returns, written in one batch. While a
   * change is unwritten it writes that one again, whatever it is given.
   */
  readonly changeLoad: (
    loadChange: Pick<LoadChangeAttempt, 'plannedWorkout' | 'plannedWorkoutExercise' | 'load'>
  ) => void
  /** The change whose write has started and not succeeded; `None` with none. */
  readonly unwritten: Option.Option<LoadChangeAttempt>
  /** Why the last change was refused or its write failed; `null` when it was not. */
  readonly error: unknown
}

/**
 * The write behind "Change weight": `ExerciseRequest.changeLoad` closes the
 * exercise's active `ExerciseRequest` and issues one at the new load in its
 * place, and both are written in one batch.
 *
 * @remarks
 * A batch's entries land independently, so after a failed write the record
 * may hold the exercise with two active requests or none, and the change can
 * no longer be taken back. The attempt is fixed once its write starts
 * ({@link LoadChangeAttempt}): until it is written the caller keeps showing
 * its planned workout and offers nothing but the same change again, which
 * writes the same load under the same ids, overwriting what landed. A change
 * `ExerciseRequest.changeLoad` refuses starts no write and fixes nothing.
 */
const useLoadChange = (session: StrengthSession): LoadChangeWrite => {
  const loadChangeWrite = useStrengthWrite(session, 'load-change')
  const [unwritten, setUnwritten] = useState<Option.Option<LoadChangeAttempt>>(Option.none())
  const [loadChangeRefusal, setLoadChangeRefusal] = useState<unknown>(null)

  const changeLoad: LoadChangeWrite['changeLoad'] = (loadChange) => {
    const attempt = Option.getOrElse(unwritten, (): LoadChangeAttempt => ({
      ...loadChange,
      nextServiceRequestId: mintResourceId(),
      authoredOn: now(),
    }))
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
          setUnwritten(Option.some(attempt))
          loadChangeWrite.mutate([current, next], {
            onSuccess: () => {
              setUnwritten(Option.none())
            },
          })
        },
      }
    )
  }

  return { changeLoad, unwritten, error: loadChangeRefusal ?? loadChangeWrite.error }
}

export { useLoadChange, type LoadChangeAttempt, type LoadChangeWrite }
