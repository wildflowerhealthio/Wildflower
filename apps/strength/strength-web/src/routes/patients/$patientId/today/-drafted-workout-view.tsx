import {
  plannedWorkoutIdentityOf,
  PlannedWorkoutView,
  type PlannedWorkoutViewProps,
  type WorkoutEntry,
  type WorkoutSubmission,
} from '@wildflowerhealthio/strength-react'
import { Option } from 'effect'
import { type JSX, useEffect, useState } from 'react'

import {
  isUnderWayAt,
  isWorkoutDraftChange,
  readWorkoutDraft,
  runOnLocalStorage,
  type WorkoutDraft,
  writeWorkoutDraft,
} from './-workout-draft.ts'
import styles from './-drafted-workout-view.module.css'

/** Props for {@link DraftedWorkoutView}: the view's own, but for the entry this keeps. */
interface DraftedWorkoutViewProps extends Omit<
  PlannedWorkoutViewProps,
  'resumedEntry' | 'onEntryChange'
> {
  readonly patientId: string
}

/** What is entered of the planned workout, and the form it was entered in. */
interface EnteredWorkout {
  readonly workoutDraft: Option.Option<WorkoutDraft>
  /** Counts the forms opened, each on `workoutDraft` as it then stood: a form takes an entry only as it opens. */
  readonly formNumber: number
  /** The form was opened again because a set entered in the last one came too late. */
  readonly refusedLateSet: boolean
}

/** Put the lifter, whose tap changed nothing, at the line that says why. */
const focusOnMount = (notice: HTMLElement | null): void => {
  notice?.focus()
}

/**
 * `PlannedWorkoutView` with what is entered kept on this device as the
 * lifter's draft (`-workout-draft.ts`), and resumed as it opens. Keyed by its
 * planned workout (`plannedWorkoutKeyOf`), it opens afresh on another one.
 *
 * @remarks
 * - **A workout no longer under way** (12 hours after its start) takes no more
 *   sets: a set entered is undone, and a line above says why, with a way to
 *   start again. Submitting it ends it when its last set was entered, so a
 *   page left open overnight never writes a workout spanning days.
 * - **Another tab** changing this workout's draft changes the sets shown here
 *   too, so neither tab writes over the other's and a workout submitted in
 *   one is not submitted again from the other. While a submission from here
 *   is unwritten its own sets stay.
 */
const DraftedWorkoutView = ({
  patientId,
  onSubmit,
  ...plannedWorkoutViewProps
}: DraftedWorkoutViewProps): JSX.Element => {
  const {
    plannedWorkout,
    now,
    pending,
    submitting = false,
    setsFixed = false,
  } = plannedWorkoutViewProps
  const readKept = (): Option.Option<WorkoutDraft> =>
    runOnLocalStorage(
      readWorkoutDraft({
        patientId,
        plannedWorkoutIdentity: plannedWorkoutIdentityOf(plannedWorkout),
        now: now(),
      })
    )
  const [{ workoutDraft, formNumber, refusedLateSet }, setEnteredWorkout] =
    useState<EnteredWorkout>(() => ({
      workoutDraft: readKept(),
      formNumber: 0,
      refusedLateSet: false,
    }))

  const reopenOnKept = (): void => {
    const keptWorkoutDraft = readKept()
    setEnteredWorkout((entered) => ({
      workoutDraft: keptWorkoutDraft,
      formNumber: entered.formNumber + 1,
      refusedLateSet: false,
    }))
  }

  const submissionUnwritten = submitting || setsFixed
  useEffect(() => {
    if (submissionUnwritten) return undefined
    const followOtherTab = (event: StorageEvent): void => {
      const plannedWorkoutIdentity = plannedWorkoutIdentityOf(plannedWorkout)
      if (isWorkoutDraftChange({ event, patientId, plannedWorkoutIdentity, now: now() }))
        reopenOnKept()
    }
    window.addEventListener('storage', followOtherTab)
    return () => {
      window.removeEventListener('storage', followOtherTab)
    }
  })

  const keepEntry = (workoutEntry: WorkoutEntry): void => {
    const lastEnteredAt = now()
    const isLate = Option.exists(
      workoutEntry.start,
      (start) => !isUnderWayAt({ start, now: lastEnteredAt })
    )
    if (isLate) {
      setEnteredWorkout((entered) => ({
        ...entered,
        formNumber: entered.formNumber + 1,
        refusedLateSet: true,
      }))
      return
    }
    const enteredWorkoutDraft: WorkoutDraft = {
      plannedWorkoutIdentity: plannedWorkoutIdentityOf(plannedWorkout),
      workoutEntry,
      lastEnteredAt,
    }
    runOnLocalStorage(writeWorkoutDraft({ patientId, workoutDraft: enteredWorkoutDraft }))
    setEnteredWorkout((entered) => ({
      ...entered,
      workoutDraft: Option.some(enteredWorkoutDraft),
      refusedLateSet: false,
    }))
  }

  /** `workoutSubmission`, ended when its last set was entered if it is submitted once past. */
  const endedWhileUnderWay = (workoutSubmission: WorkoutSubmission): WorkoutSubmission =>
    isUnderWayAt({ start: workoutSubmission.start, now: workoutSubmission.end })
      ? workoutSubmission
      : {
          ...workoutSubmission,
          end: Option.match(workoutDraft, {
            onNone: () => workoutSubmission.start,
            onSome: ({ lastEnteredAt }) => lastEnteredAt,
          }),
        }

  return (
    <>
      {refusedLateSet && (
        <div className={styles['drafted-workout-view__late']}>
          <p
            key={formNumber}
            ref={focusOnMount}
            tabIndex={-1}
            role="alert"
            className={styles['drafted-workout-view__late-line']}
          >
            You started this workout more than 12 hours ago, so its sets can’t be changed. Submit it
            to save them as they are, or clear them to start it again now.
          </p>
          <button
            type="button"
            className="button-3 outline"
            disabled={pending}
            onClick={reopenOnKept}
          >
            Clear sets
          </button>
        </div>
      )}
      <PlannedWorkoutView
        key={formNumber}
        {...plannedWorkoutViewProps}
        resumedEntry={Option.map(workoutDraft, ({ workoutEntry }) => workoutEntry)}
        onEntryChange={keepEntry}
        onSubmit={(workoutSubmission) => {
          setEnteredWorkout((entered) => ({ ...entered, refusedLateSet: false }))
          onSubmit(endedWhileUnderWay(workoutSubmission))
        }}
      />
    </>
  )
}

export { DraftedWorkoutView, type DraftedWorkoutViewProps }
