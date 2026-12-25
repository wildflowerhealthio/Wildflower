import {
  PlannedWorkoutView,
  type PlannedWorkoutViewProps,
  type WorkoutEntry,
  type WorkoutSubmission,
} from '@wildflowerhealthio/strength-react'
import { DateTime, Duration, Option } from 'effect'
import { type JSX, useRef, useState } from 'react'

import {
  isUnderWayAt,
  readWorkoutDraft,
  removeWorkoutDraft,
  runOnLocalStorage,
  WORKOUT_UNDER_WAY_FOR,
  type WorkoutDraft,
  writeWorkoutDraft,
} from './-workout-draft.ts'
import styles from './-drafted-workout-view.module.css'

/** Props for {@link DraftedWorkoutView}: the view's own, but for the entry this holds. */
interface DraftedWorkoutViewProps extends Omit<
  PlannedWorkoutViewProps,
  'entry' | 'onEntryChange' | 'ref'
> {
  /** Where the draft is kept (`workoutDraftKeyOf`), and this component's `key`. */
  readonly workoutDraftKey: string
}

/** Put the lifter, whose tap changed nothing, at the line that says why. */
const focusOnMount = (lateLine: HTMLElement | null): void => {
  lateLine?.focus()
}

/**
 * `PlannedWorkoutView` with what is entered held here, kept on this device as
 * the lifter's draft (`-workout-draft.ts`), and resumed as it opens.
 *
 * @remarks
 * A workout no longer under way ({@link WORKOUT_UNDER_WAY_FOR} after its
 * start) takes no more sets: a set entered is not applied, and a line above
 * says why, with a way to start again. Submitting it ends it when a set was
 * last entered or put right, so a page left open overnight never writes a
 * workout spanning days.
 */
const DraftedWorkoutView = ({
  workoutDraftKey,
  onSubmit,
  ...plannedWorkoutViewProps
}: DraftedWorkoutViewProps): JSX.Element => {
  const { now, pending } = plannedWorkoutViewProps
  const formRef = useRef<HTMLFormElement>(null)
  const [workoutDraft, setWorkoutDraft] = useState(() =>
    runOnLocalStorage(readWorkoutDraft({ workoutDraftKey, now: now() }))
  )
  /** How many sets in a row came too late, each saying so afresh. */
  const [lateSetCount, setLateSetCount] = useState(0)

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
        entry={Option.map(workoutDraft, ({ workoutEntry }) => workoutEntry)}
        onEntryChange={enter}
        onSubmit={submit}
      />
    </>
  )
}

export { DraftedWorkoutView, type DraftedWorkoutViewProps }
