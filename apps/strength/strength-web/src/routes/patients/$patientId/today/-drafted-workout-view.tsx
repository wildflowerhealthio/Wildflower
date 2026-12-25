import { useQueryClient } from '@tanstack/react-query'
import type { PlannedWorkout } from '@wildflowerhealthio/strength-core'
import {
  PlannedWorkoutView,
  type PlannedWorkoutViewProps,
  type WorkoutEntry,
  type WorkoutSubmission,
} from '@wildflowerhealthio/strength-react'
import { DateTime, Duration, Option } from 'effect'
import { type JSX, useEffect, useRef, useState } from 'react'

import { strengthKeyOf } from '../../../../session/strength-session.ts'
import {
  isUnderWayAt,
  readWorkoutDraft,
  removeWorkoutDraft,
  runOnLocalStorage,
  WORKOUT_UNDER_WAY_FOR,
  type WorkoutDraft,
  workoutDraftFrom,
  writeWorkoutDraft,
} from './-workout-draft.ts'
import styles from './-drafted-workout-view.module.css'

/** Props for {@link DraftedWorkoutView}: the view's own, but for the entry this holds. */
interface DraftedWorkoutViewProps extends Omit<
  PlannedWorkoutViewProps,
  'entry' | 'onEntryChange' | 'ref'
> {
  readonly patientId: string
  /** Where the draft is kept (`workoutDraftKeyOf`), and this component's `key`. */
  readonly workoutDraftKey: string
}

/** Put the lifter, whose tap changed nothing, at the line that says why. */
const focusOnMount = (lateLine: HTMLElement | null): void => {
  lateLine?.focus()
}

/** Whether `workoutEntry` holds sets against an `ExerciseRequest` that `plannedWorkout` does not work at. */
const namesUnplannedRequest = (
  plannedWorkout: PlannedWorkout.Type,
  workoutEntry: WorkoutEntry
): boolean =>
  Object.keys(workoutEntry.enteredSetRepsByExerciseRequestId).some(
    (exerciseRequestId) =>
      !plannedWorkout.plannedWorkoutExercises.some(
        ({ exerciseRequest }) => exerciseRequest.id === exerciseRequestId
      )
  )

/**
 * `PlannedWorkoutView` with what is entered held here, kept on this device as
 * the lifter's draft (`-workout-draft.ts`), and resumed as it opens.
 *
 * @remarks
 * - **A workout no longer under way** ({@link WORKOUT_UNDER_WAY_FOR} after its
 *   start) takes no more sets: a set entered is not applied, and a line above
 *   says why, with a way to start again. Submitting it ends it when a set was
 *   last entered or put right, so a page left open overnight never writes a
 *   workout spanning days.
 * - **Another tab** keeping this draft has its sets shown here. One removing
 *   it, or entering sets at a request not planned here, shows that the record
 *   may have changed, so it is read again: a workout submitted there moves
 *   this tab on to the next, and any other removal leaves the sets here.
 * - **While a submission is unwritten** the sets shown are the ones submitted,
 *   whatever another tab enters; those show once it is refused.
 */
const DraftedWorkoutView = ({
  patientId,
  workoutDraftKey,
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
  const queryClient = useQueryClient()
  const formRef = useRef<HTMLFormElement>(null)
  const [workoutDraft, setWorkoutDraft] = useState(() =>
    runOnLocalStorage(readWorkoutDraft({ workoutDraftKey, now: now() }))
  )
  const [submittedDraft, setSubmittedDraft] = useState<Option.Option<WorkoutDraft>>(Option.none())
  /** How many sets in a row came too late, each saying so afresh. */
  const [lateSetCount, setLateSetCount] = useState(0)
  const submissionUnwritten = submitting || setsFixed
  const shownDraft = submissionUnwritten ? submittedDraft : workoutDraft

  useEffect(() => {
    const followOtherTab = ({ key, newValue }: StorageEvent): void => {
      if (key !== workoutDraftKey) return
      const keptDraft = workoutDraftFrom(newValue)
      if (Option.isSome(keptDraft)) {
        setWorkoutDraft(keptDraft)
        setLateSetCount(0)
      }
      const recordMayHaveChanged = Option.match(keptDraft, {
        onNone: () => true,
        onSome: ({ workoutEntry }) => namesUnplannedRequest(plannedWorkout, workoutEntry),
      })
      // A read that failed would close Today, and with it the submission's ids; its write reads the record anyway.
      if (recordMayHaveChanged && !submissionUnwritten)
        void queryClient.invalidateQueries({ queryKey: strengthKeyOf(patientId) })
    }
    window.addEventListener('storage', followOtherTab)
    return () => {
      window.removeEventListener('storage', followOtherTab)
    }
  }, [patientId, plannedWorkout, queryClient, submissionUnwritten, workoutDraftKey])

  const enter = (workoutEntry: WorkoutEntry): void => {
    const lastEnteredAt = now()
    if (
      Option.exists(workoutEntry.start, (start) => !isUnderWayAt({ start, now: lastEnteredAt }))
    ) {
      setLateSetCount((count) => count + 1)
      return
    }
    const enteredDraft: WorkoutDraft = { workoutEntry, lastEnteredAt }
    runOnLocalStorage(writeWorkoutDraft({ workoutDraftKey, workoutDraft: enteredDraft }))
    setWorkoutDraft(Option.some(enteredDraft))
    setLateSetCount(0)
  }

  const clearSets = (): void => {
    runOnLocalStorage(removeWorkoutDraft(workoutDraftKey))
    setWorkoutDraft(Option.none())
    setLateSetCount(0)
    formRef.current?.focus()
  }

  const submit = (workoutSubmission: WorkoutSubmission): void => {
    const { start, end } = workoutSubmission
    // A retry writes the sets first submitted, whatever another tab has entered since.
    if (!setsFixed) setSubmittedDraft(workoutDraft)
    setLateSetCount(0)
    const endWhileUnderWay = workoutDraft.pipe(
      Option.filter(() => !isUnderWayAt({ start, now: end })),
      Option.map(({ lastEnteredAt }) => lastEnteredAt),
      Option.getOrElse(() => end)
    )
    // The clock may have been set back since the start.
    onSubmit({ ...workoutSubmission, end: DateTime.max(start, endWhileUnderWay) })
  }

  return (
    <>
      {lateSetCount > 0 && (
        <div className={styles['drafted-workout-view__late']}>
          <p
            key={lateSetCount}
            ref={focusOnMount}
            tabIndex={-1}
            role="alert"
            className={styles['drafted-workout-view__late-line']}
          >
            You started this workout more than {Duration.toHours(WORKOUT_UNDER_WAY_FOR)} hours ago,
            so its sets can’t be changed. Submit it to save them as they are, or clear them to start
            it again now.
          </p>
          <button type="button" className="button-3 outline" disabled={pending} onClick={clearSets}>
            Clear sets
          </button>
        </div>
      )}
      <PlannedWorkoutView
        {...plannedWorkoutViewProps}
        ref={formRef}
        entry={Option.map(shownDraft, ({ workoutEntry }) => workoutEntry)}
        onEntryChange={enter}
        onSubmit={submit}
      />
    </>
  )
}

export { DraftedWorkoutView, type DraftedWorkoutViewProps }
