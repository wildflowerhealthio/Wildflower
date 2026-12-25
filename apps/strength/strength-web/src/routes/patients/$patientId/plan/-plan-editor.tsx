import { type ExerciseRequest, TrainingPlanDefinition } from '@wildflowerhealthio/strength-core'
import { TrainingPlanDefinitionEditor } from '@wildflowerhealthio/strength-react'
import { Array as Arr, Option } from 'effect'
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
  /** The program the lifter followed when the form was saved; `None` with none followed. */
  readonly savedOver: Option.Option<TrainingPlanDefinition.Type>
}

/** Whether two `Option`s of training plan definitions are both none, or one stored program as it stands. */
const isSameStoredProgramIfAny = Option.getEquivalence(
  (
    firstTrainingPlanDefinition: TrainingPlanDefinition.Type,
    laterTrainingPlanDefinition: TrainingPlanDefinition.Type
  ) =>
    TrainingPlanDefinition.isSameStoredProgram({
      firstTrainingPlanDefinition,
      laterTrainingPlanDefinition,
    })
)

/**
 * Whether the record's program is one the start itself leaves: the one saved
 * over, or the one started, as a partly landed start leaves it. Anything else
 * was written elsewhere since the save.
 */
const isProgramOfStart = (
  programToStart: ProgramToStart,
  currentTrainingPlanDefinition: Option.Option<TrainingPlanDefinition.Type>
): boolean =>
  isSameStoredProgramIfAny(programToStart.savedOver, currentTrainingPlanDefinition) ||
  isSameStoredProgramIfAny(
    Option.some(programToStart.trainingPlanDefinition),
    currentTrainingPlanDefinition
  )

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
 * The editor refuses to save a form edited over a program that has changed
 * elsewhere since (see `TrainingPlanDefinitionEditor`). Once saved, the start
 * stays on screen while the record's program is the one saved over or the one
 * started — so a failed start's retry, its attempt fixed, writes the same
 * batch whatever of it landed — and gives way to the editor over the program
 * as it is now, saying the edit was not saved, when it is any other.
 */
const PlanEditor = ({
  session,
  currentTrainingPlanDefinition,
  activeExerciseRequests,
  onStarted,
}: PlanEditorProps): JSX.Element => {
  const writing = useStrengthWriting(session)
  const [newPlanDefinitionId] = useState(mintResourceId)
  const [programToStart, setProgramToStart] = useState<Option.Option<ProgramToStart>>(Option.none())
  const [startOvertaken, setStartOvertaken] = useState(false)

  if (
    Option.isSome(programToStart) &&
    !isProgramOfStart(programToStart.value, currentTrainingPlanDefinition)
  ) {
    setProgramToStart(Option.none())
    setStartOvertaken(true)
  }
  if (Option.isSome(programToStart)) {
    return (
      <StartProgram
        session={session}
        trainingPlanDefinitions={Arr.of(programToStart.value.trainingPlanDefinition)}
        storesTrainingPlanDefinition={programToStart.value.storesTrainingPlanDefinition}
        programUnsaved={programToStart.value.storesTrainingPlanDefinition}
        suggestedStartingLoads={currentLoadsOf(activeExerciseRequests)}
        activeExerciseRequests={activeExerciseRequests}
        onStarted={onStarted}
      />
    )
  }
  return (
    <>
      {startOvertaken ? (
        <p role="alert" className="text-body-3">
          The program was changed on another device before your edit was started, so your edit was
          not saved. This is the program as it is now.
        </p>
      ) : null}
      <TrainingPlanDefinitionEditor
        current={Option.getOrNull(currentTrainingPlanDefinition)}
        newPlanDefinitionId={newPlanDefinitionId}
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
              savedOver: currentTrainingPlanDefinition,
            })
          )
        }}
        pending={writing}
      />
    </>
  )
}

export { PlanEditor, type PlanEditorProps }
