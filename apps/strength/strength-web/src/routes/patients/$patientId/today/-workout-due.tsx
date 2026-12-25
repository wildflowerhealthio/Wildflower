// oxlint-disable import/max-dependencies -- Today composes the workout's write, the draft kept of it and the change of one weight
import { ErrorBanner } from '@wildflowerhealthio/react-tundraish'
import { type ExerciseRequest, PlannedWorkout } from '@wildflowerhealthio/strength-core'
import {
  plannedWorkoutIdentityOf,
  PlannedWorkoutView,
  SubmittedWorkoutView,
  type WorkoutSubmission,
} from '@wildflowerhealthio/strength-react'
import { Array as Arr, Either, Option, pipe } from 'effect'
import { type JSX, useMemo, useState } from 'react'

import type { CurrentTraining } from '@wildflowerhealthio/strength-record'
import { now } from '../../../../clock.ts'
import { workoutIdMinter } from '../../../../ids/workout-id-minter.ts'
import { type StrengthSession, subjectOf } from '../../../../session/strength-session.ts'
import { useStrengthWrite, useStrengthWriting } from '../../../../session/use-strength-write.ts'
import { currentLoadsOf } from '../../../../start-program/current-loads.ts'
import { StartProgram } from '../../../../start-program/start-program.tsx'
import { submittedWorkoutResources } from './-submitted-workout-resources.ts'
import { useLoadChange } from './-use-load-change.ts'
import {
  readWorkoutDraft,
  removeWorkoutDraft,
  runOnLocalStorage,
  writeWorkoutDraft,
} from './-workout-draft.ts'
import styles from './-workout-due.module.css'

/**
 * What one submission writes from, fixed at its first attempt so a retry
 * writes the same resources: the planned workout submitted, the sets entered
 * and the workout's span, and the `mintId` that names its resources.
 */
interface WorkoutAttempt {
  readonly plannedWorkout: PlannedWorkout.Type
  readonly workoutSubmission: WorkoutSubmission
  readonly mintId: (idToMint: PlannedWorkout.IdToMint) => string
}

/** Props for {@link WorkoutDue}. */
interface WorkoutDueProps {
  readonly session: StrengthSession
  /** The lifter's current program, as the record read found it. */
  readonly currentTraining: CurrentTraining
  /** Every active `ExerciseRequest` of the lifter's, each kept or revoked by a restart. */
  readonly activeExerciseRequests: readonly ExerciseRequest.Type[]
}

/**
 * The workout due: `PlannedWorkout.make` over the current program, shown by
 * `PlannedWorkoutView`; a submission goes through `PlannedWorkout.submit` and
 * everything it returns is written in one batch, then shown by
 * `SubmittedWorkoutView` until the lifter moves on.
 *
 * @remarks
 * The first attempt at a submission fixes the planned workout, the sets
 * entered, the workout's span and its ids ({@link WorkoutAttempt}); while it
 * is unwritten the view keeps showing that planned workout — not the one a
 * refetch after a partly landed write would plan — with its sets fixed, and a
 * retry submits it again under the same ids, overwriting what landed. An
 * attempt is fixed once its write starts, so a submission
 * `PlannedWorkout.submit` refuses leaves the sets open to change.
 *
 * The sets entered so far and the workout's start are kept on this device as
 * the lifter's draft (`-workout-draft.ts`) with every set entered or put right, resumed when Today
 * opens on the same planned workout (`PlannedWorkoutIdentity`, so across a change of weight) within 12 hours of its start, and removed once its write succeeds,
 * whether or not Today is still open.
 *
 * "Change weight" on an exercise goes through {@link useLoadChange}. A change
 * pins the planned workout shown the same way until the record read again
 * plans a workout with it, and one whose write failed has its editor held
 * open on the load attempted, with no workout submitted, until a retry has
 * written it.
 *
 * When the program has an exercise of the day due with no active
 * `ExerciseRequest`, or several, the refusal is shown above a restart of the
 * program at the lifter's current loads.
 */
const WorkoutDue = ({
  session,
  currentTraining,
  activeExerciseRequests,
}: WorkoutDueProps): JSX.Element => {
  const workoutWrite = useStrengthWrite(session, 'workout', () => {
    runOnLocalStorage(removeWorkoutDraft(session.patientId))
  })
  const writing = useStrengthWriting(session)
  const [workoutAttempt, setWorkoutAttempt] = useState<Option.Option<WorkoutAttempt>>(Option.none())
  const [submitRefusal, setSubmitRefusal] = useState<unknown>(null)
  const [submitted, setSubmitted] = useState<Option.Option<PlannedWorkout.Submitted>>(Option.none())
  const plannedWorkout = useMemo(() => PlannedWorkout.make(currentTraining), [currentTraining])
  const loadChange = useLoadChange({ session, plannedWorkout })
  // The planned workout itself, not a fresh `Option` each render, so the draft below is read only when it changes.
  const pinnedPlannedWorkout = Option.getOrNull(loadChange.pinnedPlannedWorkout)
  // A submission under way keeps showing the planned workout it submitted,
  // and a change of load the one it was made on.
  const shownPlannedWorkout = useMemo(
    () =>
      pipe(
        Option.map(workoutAttempt, (attempt) => attempt.plannedWorkout),
        Option.orElse(() => Option.fromNullable(pinnedPlannedWorkout)),
        Option.match({ onNone: () => plannedWorkout, onSome: Either.right })
      ),
    [plannedWorkout, workoutAttempt, pinnedPlannedWorkout]
  )
  // Read once per planned workout shown: the form takes it only as it opens.
  const resumedEntry = useMemo(
    () =>
      Either.match(shownPlannedWorkout, {
        onLeft: () => Option.none(),
        onRight: (shown) =>
          runOnLocalStorage(
            readWorkoutDraft({
              patientId: session.patientId,
              plannedWorkoutIdentity: plannedWorkoutIdentityOf(shown),
              now: now(),
            })
          ),
      }),
    [session.patientId, shownPlannedWorkout]
  )

  if (Option.isSome(submitted)) {
    return (
      <div className={styles['workout-due__submitted']}>
        <SubmittedWorkoutView submitted={submitted.value} />
        <button
          type="button"
          className="button-2 filled"
          onClick={() => {
            setSubmitted(Option.none())
          }}
        >
          Next workout
        </button>
      </div>
    )
  }

  const submit = (attempt: WorkoutAttempt): void => {
    const {
      workoutSubmission: { setRepsByExerciseId, start, end },
    } = attempt
    Either.match(
      PlannedWorkout.submit({
        plannedWorkout: attempt.plannedWorkout,
        subject: subjectOf(session),
        start,
        end,
        setRepsByExerciseId,
        mintId: attempt.mintId,
      }),
      {
        onLeft: setSubmitRefusal,
        onRight: (submittedWorkout) => {
          setSubmitRefusal(null)
          setWorkoutAttempt(Option.some(attempt))
          workoutWrite.mutate(submittedWorkoutResources(submittedWorkout), {
            onSuccess: () => {
              setWorkoutAttempt(Option.none())
              setSubmitted(Option.some(submittedWorkout))
            },
          })
        },
      }
    )
  }

  if (Either.isLeft(shownPlannedWorkout)) {
    return (
      <>
        <ErrorBanner error={shownPlannedWorkout.left} />
        <StartProgram
          session={session}
          trainingPlanDefinitions={Arr.of(currentTraining.trainingPlanDefinition)}
          storesTrainingPlanDefinition={false}
          suggestedStartingLoads={currentLoadsOf(activeExerciseRequests)}
          activeExerciseRequests={activeExerciseRequests}
        />
      </>
    )
  }
  return (
    <PlannedWorkoutView
      plannedWorkout={shownPlannedWorkout.right}
      resumedEntry={resumedEntry}
      onEntryChange={(workoutEntry) => {
        runOnLocalStorage(
          writeWorkoutDraft({
            patientId: session.patientId,
            plannedWorkoutIdentity: plannedWorkoutIdentityOf(shownPlannedWorkout.right),
            workoutEntry,
          })
        )
      }}
      now={now}
      onSubmit={(workoutSubmission) => {
        submit(
          Option.getOrElse(workoutAttempt, (): WorkoutAttempt => ({
            plannedWorkout: shownPlannedWorkout.right,
            workoutSubmission,
            mintId: workoutIdMinter(shownPlannedWorkout.right),
          }))
        )
      }}
      onChangeLoad={(plannedWorkoutExercise, load) => {
        loadChange.changeLoad({
          plannedWorkout: shownPlannedWorkout.right,
          plannedWorkoutExercise,
          load,
        })
      }}
      pending={writing}
      setsFixed={Option.isSome(workoutAttempt) && !writing}
      unwrittenLoadChange={Option.filter(loadChange.unwritten, () => !writing)}
      error={submitRefusal ?? workoutWrite.error ?? loadChange.error}
    />
  )
}

export { WorkoutDue, type WorkoutDueProps }
