import { ErrorBanner } from '@wildflowerhealthio/react-tundraish'
import {
  ExerciseRequest,
  PlannedWorkout,
  type TrainingPlanDefinition,
} from '@wildflowerhealthio/strength-core'
import {
  plannedWorkoutKeyOf,
  SubmittedWorkoutView,
  type WorkoutSubmission,
} from '@wildflowerhealthio/strength-react'
import { Array as Arr, Either, Option, pipe } from 'effect'
import { type JSX, useEffect, useMemo, useState } from 'react'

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
import { DraftedWorkoutView } from './-drafted-workout-view.tsx'
import { useLoadChange } from './-use-load-change.ts'
import {
  localStorageKeys,
  removePastWorkoutDrafts,
  removeWorkoutDraft,
  runOnLocalStorage,
  workoutDraftKeyOf,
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

/** A submitted workout to write, and where its draft is kept, which goes once it is written. */
interface WorkoutToWrite {
  readonly submittedWorkout: PlannedWorkout.Submitted
  readonly workoutDraftKey: string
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
 * `DraftedWorkoutView`; a submission goes through `PlannedWorkout.submit` and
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
 * open again, unless an earlier write of it went unanswered. A reload or
 * leaving Today forgets the attempt: the record then holds the whole workout, and plans the next, or
 * none of it, and the draft is resumed. An
 * attempt is fixed once its write starts, so a submission
 * `PlannedWorkout.submit` refuses leaves the sets open to change.
 *
 * The sets entered so far are kept on this device as the lifter's draft
 * ({@link DraftedWorkoutView}), and removed once the workout's write
 * succeeds, whether or not Today is still open. Opening Today also removes
 * every lifter's draft whose workout is no longer under way.
 *
 * "Change weight" on an exercise goes through {@link useLoadChange}. A change
 * pins the planned workout shown the same way until a record read after its
 * write has arrived, whatever that record plans, and one whose write got no answer has its
 * editor held open on the load attempted, with no workout submitted, until a
 * retry has written it. A refused one is let go.
 *
 * When the program has an exercise of the day due with no active
 * `ExerciseRequest`, or several, the refusal is shown above a restart of the
 * program at the lifter's current loads. With no current program it shows
 * `noProgram` — but only once no attempt holds a workout shown: the
 * program may have ended elsewhere meanwhile, and the retry is still what the
 * lifter is offered. So `WorkoutDue` stays
 * mounted across the record's reads, holding its attempts.
 */
const WorkoutDue = ({ session, trainingRecord, noProgram }: WorkoutDueProps): JSX.Element => {
  const workoutWrite = useStrengthTransactionWrite(
    session,
    'workout',
    ({ submittedWorkout }: WorkoutToWrite) =>
      Promise.resolve(PlannedWorkout.resourcesToWriteOf(submittedWorkout)),
    ({ workoutDraftKey }) => {
      runOnLocalStorage(removeWorkoutDraft(workoutDraftKey))
    }
  )
  useEffect(() => {
    runOnLocalStorage(removePastWorkoutDrafts({ storedKeys: localStorageKeys(), now: now() }))
  }, [])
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
  // A submission under way keeps showing the planned workout it submitted,
  // and a change of load the one it was made on.
  const shownPlannedWorkout = pipe(
    Option.map(workoutAttempt, (attempt) => attempt.plannedWorkout),
    Option.orElse(() => loadChange.pinnedPlannedWorkout),
    Option.match({
      onNone: () => plannedWorkout,
      onSome: (pinned) => Option.some<PlannedWorkoutDue>(Either.right(pinned)),
    })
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

  const draftKeyOf = (draftedWorkout: PlannedWorkout.Type): string =>
    workoutDraftKeyOf({
      patientId: session.patientId,
      plannedWorkoutKey: plannedWorkoutKeyOf(draftedWorkout),
    })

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
          workoutWrite.mutate(
            {
              submittedWorkout,
              workoutDraftKey: draftKeyOf(attempt.plannedWorkout),
            },
            {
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
            }
          )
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
  const workoutDraftKey = draftKeyOf(shownPlannedWorkoutDue.right)
  // The read after a failed submission may plan the next workout, which it says nothing about.
  const submitWriteError =
    workoutWrite.variables?.workoutDraftKey === workoutDraftKey ? workoutWrite.error : null
  return (
    <DraftedWorkoutView
      key={workoutDraftKey}
      workoutDraftKey={workoutDraftKey}
      plannedWorkout={shownPlannedWorkoutDue.right}
      now={now}
      onSubmit={(workoutSubmission) => {
        // A refused change of weight said nothing about the workout, nor of the next one.
        loadChange.forgetError()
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
      submitError={submitRefusal ?? submitWriteError}
      loadChangeError={loadChange.error}
    />
  )
}

export { WorkoutDue, type WorkoutDueProps }
