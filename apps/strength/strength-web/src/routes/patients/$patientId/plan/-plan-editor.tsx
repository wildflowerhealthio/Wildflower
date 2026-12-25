import { type ExerciseRequest, TrainingPlanDefinition } from '@wildflowerhealthio/strength-core'
import { TrainingPlanDefinitionEditor } from '@wildflowerhealthio/strength-react'
import { Array as Arr, Option } from 'effect'
import { type JSX, useState } from 'react'

import { mintResourceId } from '../../../../ids/mint-resource-id.ts'
import type { StrengthSession } from '../../../../session/strength-session.ts'
import { useStrengthWrite, useStrengthWriting } from '../../../../session/use-strength-write.ts'
import { currentLoadsOf } from '../../../../start-program/current-loads.ts'
import { StartProgram } from '../../../../start-program/start-program.tsx'

/** Props for {@link PlanEditor}. */
interface PlanEditorProps {
  readonly session: StrengthSession
  /** The training plan definition the lifter follows, which the editor begins from; `None` for an empty form. */
  readonly currentTrainingPlanDefinition: Option.Option<TrainingPlanDefinition.Type>
  /** Every active `ExerciseRequest` of the lifter's: their current loads, kept or revoked by the start. */
  readonly activeExerciseRequests: readonly ExerciseRequest.Type[]
  /** Called once the training plan definition "Save" made has been started. */
  readonly onStarted: () => void
}

/**
 * Edit the program: `TrainingPlanDefinitionEditor` over the current training
 * plan definition (or an empty form, which offers StrongLifts 5×5); "Save"
 * writes the training plan definition it made, then {@link StartProgram}
 * starts it at the lifter's current loads.
 *
 * @remarks
 * A save that made the same program as the current one
 * (`TrainingPlanDefinition.isSameProgram`) writes nothing, and
 * {@link StartProgram} restarts the current one: the workouts performed under
 * it still say which day is due, and each lift left at its load keeps its
 * `ExerciseRequest` and the attempts at it.
 *
 * Any other save is a new `PlanDefinition` under an id minted when the tab
 * opens, never the current one rewritten: the closed `ExerciseRequest`s and
 * the workouts already performed instantiate the current one's url, and keep
 * reading against it. A retry of a failed save writes the same id.
 */
const PlanEditor = ({
  session,
  currentTrainingPlanDefinition,
  activeExerciseRequests,
  onStarted,
}: PlanEditorProps): JSX.Element => {
  const trainingPlanDefinitionWrite = useStrengthWrite(session, 'training-plan-definition')
  const writing = useStrengthWriting(session)
  const [planDefinitionId] = useState(mintResourceId)
  const [trainingPlanDefinitionToStart, setTrainingPlanDefinitionToStart] = useState<
    Option.Option<TrainingPlanDefinition.Type>
  >(Option.none())

  if (Option.isSome(trainingPlanDefinitionToStart)) {
    return (
      <StartProgram
        session={session}
        trainingPlanDefinitions={Arr.of(trainingPlanDefinitionToStart.value)}
        storesTrainingPlanDefinition={false}
        suggestedStartingLoads={currentLoadsOf(activeExerciseRequests)}
        activeExerciseRequests={activeExerciseRequests}
        onStarted={onStarted}
      />
    )
  }
  return (
    <TrainingPlanDefinitionEditor
      initial={Option.getOrNull(currentTrainingPlanDefinition)}
      planDefinitionId={planDefinitionId}
      onSave={(madeTrainingPlanDefinition) => {
        const sameProgramAlreadyFollowed = Option.filter(
          currentTrainingPlanDefinition,
          (followedTrainingPlanDefinition) =>
            TrainingPlanDefinition.isSameProgram({
              firstTrainingPlanDefinition: followedTrainingPlanDefinition,
              laterTrainingPlanDefinition: madeTrainingPlanDefinition,
            })
        )
        if (Option.isSome(sameProgramAlreadyFollowed)) {
          setTrainingPlanDefinitionToStart(sameProgramAlreadyFollowed)
          return
        }
        trainingPlanDefinitionWrite.mutate([madeTrainingPlanDefinition], {
          onSuccess: () => {
            setTrainingPlanDefinitionToStart(Option.some(madeTrainingPlanDefinition))
          },
        })
      }}
      pending={writing}
      error={trainingPlanDefinitionWrite.error}
    />
  )
}

export { PlanEditor, type PlanEditorProps }
