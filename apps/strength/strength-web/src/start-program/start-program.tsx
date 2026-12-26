import { ExerciseRequest, type TrainingPlanDefinition } from '@wildflowerhealthio/strength-core'
import {
  StartTrainingPlanDefinitionView,
  type TrainingPlanDefinitionStart,
} from '@wildflowerhealthio/strength-react'
import { type Array as Arr, type DateTime, Either, Option } from 'effect'
import { type JSX, useState } from 'react'

import { now } from '../clock.ts'
import { serviceRequestIdMinter } from '../ids/service-request-id-minter.ts'
import { type StrengthSession, subjectOf } from '../session/strength-session.ts'
import {
  mayHaveBeenWritten,
  useStrengthWrite,
  useStrengthWriting,
} from '../session/use-strength-write.ts'
import { trainingPlanDefinitionChangeResources } from './training-plan-definition-change-resources.ts'

/**
 * What one start writes from, fixed at its first attempt so a retry writes the
 * same resources: the training plan definition and starting loads chosen, the
 * `ExerciseRequest`s it keeps or revokes, the ids of those it starts, and
 * when they are issued.
 */
interface StartAttempt {
  readonly trainingPlanDefinitionStart: TrainingPlanDefinitionStart
  readonly activeExerciseRequests: readonly ExerciseRequest.Type[]
  readonly mintServiceRequestId: (exerciseId: string) => string
  readonly authoredOn: DateTime.Utc
  /** Whether a write of it went unanswered, so it may be on the record already. */
  readonly mayAlreadyBeSaved: boolean
}

/** Props for {@link StartProgram}. */
interface StartProgramProps {
  readonly session: StrengthSession
  /** The training plan definitions to choose among, the first chosen to begin with. */
  readonly trainingPlanDefinitions: Arr.NonEmptyReadonlyArray<TrainingPlanDefinition.Type>
  /**
   * Whether the training plan definitions are not stored as they are — a
   * template minted here, or the one followed as the Plan tab edited it — so
   * the start writes the one chosen in the same transaction.
   */
  readonly storesTrainingPlanDefinition: boolean
  /**
   * Whether the training plan definition is an edit nothing has saved yet, so
   * the view says above "Start program" that starting it is what saves it.
   */
  readonly programUnsaved?: boolean
  /** Whether this saves an edit of the program the lifter follows, which the view then words as a save. */
  readonly isEdit?: boolean
  /** The loads each starting-load field begins at, by exercise id. */
  readonly suggestedStartingLoads: ExerciseRequest.StartingLoads
  /** The lifter's active `ExerciseRequest`s, each kept or revoked by the start. */
  readonly activeExerciseRequests: readonly ExerciseRequest.Type[]
  /** Called once the start has landed and the record has been read again. */
  readonly onStarted?: () => void
  /** Called as a start's write is sent, its attempt fixed: from then on it may land. */
  readonly onWriteSent?: () => void
  /** Called when the server refused it and no write of it went unanswered: nothing of it is saved. */
  readonly onRefused?: () => void
}

/**
 * Start (or restart) a training plan definition: `StartTrainingPlanDefinitionView`
 * hands back the training plan definition and a starting load per exercise,
 * `ExerciseRequest.changeTrainingPlanDefinition` keeps each active
 * `ExerciseRequest` that already asks for that work, revokes the others and
 * starts one per exercise left without, and all of it is written in one
 * transaction, with the training plan definition when it is not stored as it is —
 * nothing at all when that is stored and every request is kept.
 *
 * @remarks
 * The first attempt fixes what the start writes from ({@link StartAttempt}),
 * and a retry after a write with no answer reuses it: the same loads, so the
 * same requests kept and revoked, and the same ids started, overwriting it if
 * it landed. Until then the view shows its loads, fixed: a load changed between
 * attempts would be judged against requests the first may already have revoked.
 * A refusal wrote nothing, so it lets the attempt go and the loads open again. An attempt is
 * fixed once its write starts, so a start
 * `ExerciseRequest.changeTrainingPlanDefinition` refuses leaves the loads
 * open to change.
 */
const StartProgram = ({
  session,
  trainingPlanDefinitions,
  storesTrainingPlanDefinition,
  programUnsaved = false,
  isEdit = false,
  suggestedStartingLoads,
  activeExerciseRequests,
  onStarted,
  onWriteSent,
  onRefused,
}: StartProgramProps): JSX.Element => {
  const startWrite = useStrengthWrite(session, 'start')
  const writing = useStrengthWriting(session)
  const [startAttempt, setStartAttempt] = useState<Option.Option<StartAttempt>>(Option.none())
  const [startRefusal, setStartRefusal] = useState<unknown>(null)

  const start = (attempt: StartAttempt): void => {
    const {
      trainingPlanDefinitionStart: { trainingPlanDefinition, startingLoads },
    } = attempt
    Either.match(
      ExerciseRequest.changeTrainingPlanDefinition({
        exerciseRequests: attempt.activeExerciseRequests,
        subject: subjectOf(session),
        trainingPlanDefinition,
        startingLoads,
        mintServiceRequestId: attempt.mintServiceRequestId,
        authoredOn: attempt.authoredOn,
      }),
      {
        onLeft: setStartRefusal,
        onRight: (trainingPlanDefinitionChange) => {
          setStartRefusal(null)
          setStartAttempt(Option.some(attempt))
          onWriteSent?.()
          startWrite.mutate(
            trainingPlanDefinitionChangeResources({
              unstoredTrainingPlanDefinition: storesTrainingPlanDefinition
                ? Option.some(trainingPlanDefinition)
                : Option.none(),
              trainingPlanDefinitionChange,
            }),
            {
              onSuccess: () => {
                setStartAttempt(Option.none())
                onStarted?.()
              },
              onError: (writeError) => {
                if (attempt.mayAlreadyBeSaved || mayHaveBeenWritten(writeError)) {
                  setStartAttempt(Option.some({ ...attempt, mayAlreadyBeSaved: true }))
                  return
                }
                setStartAttempt(Option.none())
                onRefused?.()
              },
            }
          )
        },
      }
    )
  }

  return (
    <StartTrainingPlanDefinitionView
      trainingPlanDefinitions={trainingPlanDefinitions}
      suggestedStartingLoads={Option.match(startAttempt, {
        onNone: () => suggestedStartingLoads,
        onSome: ({ trainingPlanDefinitionStart }) => trainingPlanDefinitionStart.startingLoads,
      })}
      onStart={(trainingPlanDefinitionStart) => {
        start(
          Option.getOrElse(startAttempt, (): StartAttempt => ({
            trainingPlanDefinitionStart,
            activeExerciseRequests,
            mintServiceRequestId: serviceRequestIdMinter(),
            authoredOn: now(),
            mayAlreadyBeSaved: false,
          }))
        )
      }}
      pending={writing}
      startFixed={Option.isSome(startAttempt) && !writing}
      programUnsaved={programUnsaved}
      isEdit={isEdit}
      error={startRefusal ?? startWrite.error}
    />
  )
}

export { StartProgram, type StartProgramProps }
