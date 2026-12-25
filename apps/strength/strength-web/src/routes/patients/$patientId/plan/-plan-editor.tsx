import { type ExerciseRequest, TrainingPlanDefinition } from '@wildflowerhealthio/strength-core'
import { TrainingPlanDefinitionEditor } from '@wildflowerhealthio/strength-react'
import { Array as Arr, Option, pipe } from 'effect'
import { type JSX, useState } from 'react'

import { mintResourceId } from '../../../../ids/mint-resource-id.ts'
import type { StrengthSession } from '../../../../session/strength-session.ts'
import { useStrengthWriting } from '../../../../session/use-strength-write.ts'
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

/** What a save hands {@link StartProgram}: the training plan definition to start, and whether the start writes it. */
interface ProgramToStart {
  readonly trainingPlanDefinition: TrainingPlanDefinition.Type
  /** Whether the save changed the program, so the start writes the training plan definition in its batch. */
  readonly storesTrainingPlanDefinition: boolean
}

/**
 * Edit the program: `TrainingPlanDefinitionEditor` over the current training
 * plan definition (or an empty form, which offers StrongLifts 5×5); "Save"
 * hands the training plan definition it made to {@link StartProgram}, which
 * starts it at the lifter's current loads and writes it in one batch with the
 * `ExerciseRequest`s it revokes and starts.
 *
 * @remarks
 * The editor opened over the program the lifter follows edits it in place:
 * the save is under its id, so under its url, and the workouts and attempts
 * performed under it still count. With no program followed, the form is a
 * different program, under an id minted when the tab opens, and its start
 * revokes every active `ExerciseRequest`. A save that made the same program as
 * the current one (`TrainingPlanDefinition.isSameProgram`) writes no
 * `PlanDefinition`.
 *
 * The editor is not keyed on the program: a failed start stays on screen,
 * its attempt fixed, when the record is read again with whatever of it
 * landed, so the retry writes the same batch.
 */
const PlanEditor = ({
  session,
  currentTrainingPlanDefinition,
  activeExerciseRequests,
  onStarted,
}: PlanEditorProps): JSX.Element => {
  const writing = useStrengthWriting(session)
  const [planDefinitionId] = useState(() =>
    pipe(
      currentTrainingPlanDefinition,
      Option.map(({ id }) => id),
      Option.getOrElse(mintResourceId)
    )
  )
  const [programToStart, setProgramToStart] = useState<Option.Option<ProgramToStart>>(Option.none())

  if (Option.isSome(programToStart)) {
    return (
      <StartProgram
        session={session}
        trainingPlanDefinitions={Arr.of(programToStart.value.trainingPlanDefinition)}
        storesTrainingPlanDefinition={programToStart.value.storesTrainingPlanDefinition}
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
        const followedTrainingPlanDefinitionUnchanged = Option.filter(
          currentTrainingPlanDefinition,
          (followedTrainingPlanDefinition) =>
            TrainingPlanDefinition.isSameProgram({
              firstTrainingPlanDefinition: followedTrainingPlanDefinition,
              laterTrainingPlanDefinition: madeTrainingPlanDefinition,
            })
        )
        setProgramToStart(
          Option.some({
            trainingPlanDefinition: Option.getOrElse(
              followedTrainingPlanDefinitionUnchanged,
              () => madeTrainingPlanDefinition
            ),
            storesTrainingPlanDefinition: Option.isNone(followedTrainingPlanDefinitionUnchanged),
          })
        )
      }}
      pending={writing}
    />
  )
}

export { PlanEditor, type PlanEditorProps }
