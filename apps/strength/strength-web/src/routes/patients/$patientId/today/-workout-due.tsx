import { ErrorBanner } from '@wildflowerhealthio/react-tundraish'
import {
  ExerciseRequest,
  PlannedWorkout,
  type TrainingPlanDefinition,
} from '@wildflowerhealthio/strength-core'
import {
  plannedWorkoutIdentityOf,
  PlannedWorkoutView,
  SubmittedWorkoutView,
  type WorkoutSubmission,
} from '@wildflowerhealthio/strength-react'
import { Array as Arr, Either, Option, pipe } from 'effect'
import { type JSX, useMemo, useState } from 'react'

import type { TrainingRecord } from '@wildflowerhealthio/strength-record'
import { now } from '../../../../clock.ts'
import { workoutIdMinter } from '../../../../ids/workout-id-minter.ts'
import { type StrengthSession, subjectOf } from '../../../../session/strength-session.ts'
import {
  mayHaveBeenWritten,
  useStrengthTransactionWrite,
  useStrengthWriting,
} from '../../../../session/use-strength-write.ts'
import { StartProgram } from '../../../../start-program/start-program.tsx'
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
  /** A write of it got no answer, so it may be on the record: only a write under its ids is safe now. */
  readonly mayAlreadyBeSaved: boolean
}

/** Props for {@link WorkoutDue}. */
interface WorkoutDueProps {
  readonly session: StrengthSession
  /** The lifter's training record, as last read: its current program, and every active `ExerciseRequest`. */
  readonly trainingRecord: TrainingRecord
  /** What Today shows while the record has no current program and no attempt holds a workout shown. */
  readonly noProgram: JSX.Element
}

/** The workout `PlannedWorkout.make` plans over a current program, or its refusal with the program refused. */
type PlannedWorkoutDue = Either.Either<
  PlannedWorkout.Type,
  { readonly refusal: unknown; readonly trainingPlanDefinition: TrainingPlanDefinition.Type }
>

/**
 * The workout due: `PlannedWorkout.make` over the current program, shown by
 * `PlannedWorkoutView`; a submission goes through `PlannedWorkout.submit` and
 * everything it returns is written as one transaction, then shown by
 * `SubmittedWorkoutView` until the lifter moves on.
 *
 * @remarks
 * The first attempt at a submission fixes the planned workout, the sets
 * entered, the workout's span and its ids ({@link WorkoutAttempt}); while it
 * is unwritten the view keeps showing that planned workout — not the one a
 * refetch would plan after a write that landed and lost its answer — with its
 * sets fixed, and a retry submits it again under the same ids, overwriting
 * what landed. A refusal wrote nothing, so it lets the attempt go and the sets
 * open again, unless an earlier write of it went unanswered. A reload,
 * leaving Today or a read that fails forgets the attempt: the record then holds the whole workout, and plans the next, or
 * none of it, and the draft is resumed. An
 * attempt is fixed once its write starts, so a submission
 * `PlannedWorkout.submit` refuses leaves the sets open to change.
 *
 * The sets entered so far and the workout's start are kept on this device as
 * the lifter's draft (`-workout-draft.ts`) with every set entered or put right, resumed when Today
 * opens on the same planned workout (`PlannedWorkoutIdentity`, so across a change of weight) within 12 hours of its start, and removed once its write succeeds,
 * whether or not Today is still open.
 *
 * "Change weight" on an exercise goes through {@link useLoadChange}. A change
 * pins the planned workout shown the same way until a record read after its
 * write has arrived, whatever that record plans, and one whose write failed has its editor held
 * open on the load attempted, with no workout submitted, until a retry has
 * written it.
 *
 * When the program has an exercise of the day due with no active
 * `ExerciseRequest`, or several, the refusal is shown above a restart of the
 * program at the lifter's current loads. With no current program it shows
 * `noProgram` — but only once no attempt holds a workout shown: a partly
 * landed change of weight can leave a one-exercise program with no active request, and
 * its retry is still what the lifter is offered. So `WorkoutDue` stays
 * mounted across the record's reads, holding its attempts.
 */
const WorkoutDue = ({ session, trainingRecord, noProgram }: WorkoutDueProps): JSX.Element => {
  const workoutWrite = useStrengthTransactionWrite(
    session,
    'workout',
    (submittedWorkout: PlannedWorkout.Submitted) =>
      Promise.resolve(PlannedWorkout.resourcesToWriteOf(submittedWorkout)),
    () => {
      runOnLocalStorage(removeWorkoutDraft(session.patientId))
    }
  )
  const writing = useStrengthWriting(session)
  const [workoutAttempt, setWorkoutAttempt] = useState<Option.Option<WorkoutAttempt>>(Option.none())
  const [submitRefusal, setSubmitRefusal] = useState<unknown>(null)
  const [submitted, setSubmitted] = useState<Option.Option<PlannedWorkout.Submitted>>(Option.none())
  const { current, activeExerciseRequests } = trainingRecord
  const plannedWorkout = useMemo(
    (): Option.Option<PlannedWorkoutDue> =>
      Option.map(current, (currentTraining) =>
        Either.mapLeft(PlannedWorkout.make(currentTraining), (refusal) => ({
          refusal,
          trainingPlanDefinition: currentTraining.trainingPlanDefinition,
        }))
      ),
    [current]
  )
  const loadChange = useLoadChange({ session, trainingRecord })
  // The planned workout itself, not a fresh `Option` each render, so the draft below is read only when it changes.
  const pinnedPlannedWorkout = Option.getOrNull(loadChange.pinnedPlannedWorkout)
  // A submission under way keeps showing the planned workout it submitted,
  // and a change of load the one it was made on.
  const shownPlannedWorkout = useMemo(
    () =>
      pipe(
        Option.map(workoutAttempt, (attempt) => attempt.plannedWorkout),
        Option.orElse(() => Option.fromNullable(pinnedPlannedWorkout)),
        Option.match({
          onNone: () => plannedWorkout,
          onSome: (pinned) => Option.some<PlannedWorkoutDue>(Either.right(pinned)),
        })
      ),
    [plannedWorkout, workoutAttempt, pinnedPlannedWorkout]
  )
  // Read once per planned workout shown: the form takes it only as it opens.
  const resumedEntry = useMemo(
    () =>
      pipe(
        shownPlannedWorkout,
        Option.flatMap(Either.getRight),
        Option.flatMap((shown) =>
          runOnLocalStorage(
            readWorkoutDraft({
              patientId: session.patientId,
              plannedWorkoutIdentity: plannedWorkoutIdentityOf(shown),
              now: now(),
            })
          )
        )
      ),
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
        setsByExerciseId: PlannedWorkout.untimedSetsOf(setRepsByExerciseId),
        mintId: attempt.mintId,
      }),
      {
        onLeft: setSubmitRefusal,
        onRight: (submittedWorkout) => {
          setSubmitRefusal(null)
          setWorkoutAttempt(Option.some(attempt))
          workoutWrite.mutate(submittedWorkout, {
            onSuccess: () => {
              setWorkoutAttempt(Option.none())
              setSubmitted(Option.some(submittedWorkout))
            },
            onError: (writeError) => {
              setWorkoutAttempt(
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

  if (Option.isNone(shownPlannedWorkout)) return noProgram
  const shownPlannedWorkoutDue = shownPlannedWorkout.value
  if (Either.isLeft(shownPlannedWorkoutDue)) {
    return (
      <>
        <ErrorBanner error={shownPlannedWorkoutDue.left.refusal} />
        <StartProgram
          session={session}
          trainingPlanDefinitions={Arr.of(shownPlannedWorkoutDue.left.trainingPlanDefinition)}
          storesTrainingPlanDefinition={false}
          suggestedStartingLoads={ExerciseRequest.currentLoadsOf(activeExerciseRequests)}
          activeExerciseRequests={activeExerciseRequests}
        />
      </>
    )
  }
  return (
    <PlannedWorkoutView
      plannedWorkout={shownPlannedWorkoutDue.right}
      resumedEntry={resumedEntry}
      onEntryChange={(workoutEntry) => {
        runOnLocalStorage(
          writeWorkoutDraft({
            patientId: session.patientId,
            plannedWorkoutIdentity: plannedWorkoutIdentityOf(shownPlannedWorkoutDue.right),
            workoutEntry,
          })
        )
      }}
      now={now}
      onSubmit={(workoutSubmission) => {
        submit(
          Option.getOrElse(workoutAttempt, (): WorkoutAttempt => ({
            plannedWorkout: shownPlannedWorkoutDue.right,
            workoutSubmission,
            mintId: workoutIdMinter(shownPlannedWorkoutDue.right),
            mayAlreadyBeSaved: false,
          }))
        )
      }}
      onChangeLoad={(plannedWorkoutExercise, load) => {
        // A refused submission said nothing about this change, whoever refused it.
        setSubmitRefusal(null)
        workoutWrite.reset()
        loadChange.changeLoad({
          plannedWorkout: shownPlannedWorkoutDue.right,
          plannedWorkoutExercise,
          load,
        })
      }}
      pending={writing}
      submitting={workoutWrite.isPending}
      setsFixed={Option.isSome(workoutAttempt) && !writing}
      unwrittenLoadChange={Option.filter(loadChange.unwritten, () => !writing)}
      error={submitRefusal ?? workoutWrite.error ?? loadChange.error}
    />
  )
}

export { WorkoutDue, type WorkoutDueProps }
