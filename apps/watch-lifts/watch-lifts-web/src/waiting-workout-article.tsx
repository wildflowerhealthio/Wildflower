import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { ErrorBanner } from '@wildflowerhealthio/react-tundraish'
import {
  ExerciseConcept,
  ExerciseRequest,
  Load,
  type PlannedWorkout,
} from '@wildflowerhealthio/strength-core'
import { type FinishedWorkout, WorkoutSubmission } from '@wildflowerhealthio/watch-lifts-core-js'
import { DateTime, Match, Option } from 'effect'
import { Fragment, useEffect, useRef, useState, type JSX } from 'react'

import { type ExerciseSets, exerciseSetsOf, notCleanTextOf } from './exercise-sets.ts'
import { loadTextOf } from './load-text.ts'
import { PageAction } from './page-action.tsx'
import { SetsToCheck } from './sets-to-check.tsx'
import {
  isOnRecord,
  type WaitingWorkoutWrite,
  type WorkoutWrite,
  type WriteFailure,
} from './write-waiting-workouts.ts'
import styles from './waiting-workout-article.module.css'

/** The day a workout started, where the phone is: `Thu, Dec 24`. */
const dayTextOf = ({ startedAt }: FinishedWorkout.Type): string =>
  DateTime.formatLocal(DateTime.unsafeMake(startedAt * 1000), {
    locale: 'en-US',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  })

/** What to do about a workout the page can't write, after why. */
const ENTER_IT_IN_STRENGTH =
  'It is still on this phone. Enter it in Strength if it is missing there, then remove it here.'

/** Why a workout was not written, and what the lifter can do. */
const refusalMessage = (refusal: WorkoutSubmission.Refusal, lifterName: string): string =>
  Match.value(refusal).pipe(
    Match.tagsExhaustive({
      NotFromRecords: () =>
        'Not saved to a record: its weights were typed in, not read from Strength. Remove it when you are done with it.',
      RecordPartlyReadable: () =>
        `Not saved: some of ${lifterName}'s training could not be read, so the next loads might be wrong. ${ENTER_IT_IN_STRENGTH}`,
      LaterWorkoutOnRecord: () =>
        `Not saved: ${lifterName}'s record already has a workout from then or later. ${ENTER_IT_IN_STRENGTH}`,
      NoProgramOnServer: () =>
        `Not saved: ${lifterName} has no Strength program on this server. If their record is on another server, sign in there. It is still on this phone.`,
      PlanChanged: () =>
        `Not saved: the workout ${lifterName} is due has changed since this one was sent to the watch. ${ENTER_IT_IN_STRENGTH}`,
      NotSubmittable: ({ reason }) => `Not saved: ${reason}. ${ENTER_IT_IN_STRENGTH}`,
    })
  )

/** What a progression decided, with the load it moves to: `up to 50 lb`, `stays at 45 lb`. */
const nextLoadText = ({ decision, current, next }: ExerciseRequest.Progress): string => {
  const load = ExerciseRequest.loadOf(Option.getOrElse(next, () => current))
  const loadText = loadTextOf({ value: Load.valueOf(load), unit: Load.unitOf(load) })
  return {
    increment: `up to ${loadText}`,
    hold: `stays at ${loadText}`,
    deload: `down to ${loadText}`,
  }[decision]
}

/** What `submitted` decided at each exercise: `Squat up to 50 lb, Bench Press stays at 45 lb`. */
const nextLoadsText = ({ exerciseRequestProgresses }: PlannedWorkout.Submitted): string =>
  exerciseRequestProgresses
    .map(
      (progress) =>
        `${ExerciseConcept.nameOf(ExerciseRequest.exerciseOf(progress.current))} ${nextLoadText(progress)}`
    )
    .join(', ')

/** Why a read or a write failed, as far as the server said. */
const failureReasonOf = (error: WriteFailure): string =>
  Match.value(error).pipe(
    Match.tag('WorkoutNotAccepted', ({ message }) => message),
    Match.tag('ResourcePageRequestError', ({ cause }) =>
      cause._tag === 'FhirHttpError'
        ? `The server answered ${cause.status} when the record was read.`
        : 'The server gave no answer when the record was read.'
    ),
    Match.orElse(() => 'The record could not be read.')
  )

/** What the page says came of a write, and whether it leaves the lifter something to do. */
interface WriteStatus {
  readonly text: string
  readonly isProblem: boolean
}

/**
 * What the page says of a workout removed from the phone; of one whose save
 * failed, that it may be on the record all the same.
 */
const removedStatusOf = (workoutWrite: WorkoutWrite, lifterName: string): WriteStatus => ({
  text: [
    'Will be removed from this phone when you send a session or press Done.',
    ...(workoutWrite._tag === 'Unsaved' && Option.isSome(workoutWrite.saveFailure)
      ? [`The save that failed may have reached ${lifterName}'s record: look there first.`]
      : []),
  ].join(' '),
  isProblem: false,
})

/** What the page says of a workout past the check, or `None` for one waiting to be checked and saved. */
const writeStatusOf = (
  workoutWrite: WorkoutWrite,
  lifterName: string
): Option.Option<WriteStatus> =>
  Match.value(workoutWrite).pipe(
    Match.tagsExhaustive({
      Unsaved: () => Option.none(),
      AfterUnsaved: () =>
        Option.some({
          text: `Save ${lifterName}'s earlier workout above first.`,
          isProblem: false,
        }),
      Written: () => Option.some({ text: `Saved to ${lifterName}'s record.`, isProblem: false }),
      AlreadyWritten: () =>
        Option.some({ text: `Saved to ${lifterName}'s record earlier.`, isProblem: false }),
      Refused: ({ refusal }) =>
        Option.some({ text: refusalMessage(refusal, lifterName), isProblem: true }),
      Failed: ({ error }) => Option.some(notSavedYet(error)),
    })
  )

/** A read or a write that failed, and left the workout where it was. */
const notSavedYet = (error: WriteFailure): WriteStatus => ({
  text: `Not saved yet, and still on this phone. ${failureReasonOf(error)}`,
  isProblem: true,
})

/** Props for {@link WaitingWorkoutArticle}. */
interface WaitingWorkoutArticleProps {
  readonly waitingWorkoutWrite: WaitingWorkoutWrite
  /** Whether the user has had this workout taken off the phone at the next hand-back. */
  readonly isRemoved: boolean
  /** Whether it can be removed, or kept after all, now. */
  readonly canChangeRemoval: boolean
  readonly onRemovedChange: (isRemoved: boolean) => void
  /** Whether its save is under way. */
  readonly isSaving: boolean
  /** Whether its save is the page's main button. */
  readonly isSaveMain: boolean
  /** Saves it, as `submission`. */
  readonly save: (submission: WorkoutSubmission.Type) => Promise<void>
}

/** A finished workout's loads and the reps of each set, one row per exercise the lifter was asked for. */
const RepsTable = ({
  exerciseSets,
}: {
  readonly exerciseSets: ReadonlyArray<ExerciseSets>
}): JSX.Element => (
  <table className={cn(styles['waiting-workout-article__exercises'], 'text-body-3')}>
    <thead>
      <tr>
        <th scope="col">Exercise</th>
        <th scope="col">Reps</th>
      </tr>
    </thead>
    <tbody>
      {exerciseSets.map(({ exerciseId, name, loadText, sets }) => (
        <tr key={exerciseId}>
          <th scope="row">{name}</th>
          <td>
            {loadText}{' '}
            {sets.length === 0 ? 'No sets entered' : sets.map(({ reps }) => reps).join('/')}
            {notCleanTextOf(sets).pipe(
              Option.map((notCleanText) => `, ${notCleanText.toLowerCase()}`),
              Option.getOrNull
            )}
          </td>
        </tr>
      ))}
    </tbody>
  </table>
)

/**
 * One finished workout: to check and save, or what came of writing it.
 *
 * One the record plans opens with its sets to check, each one's reps and
 * whether it was clean changeable, over its save; the changes are this
 * article's alone, kept through a failed save and gone with the page. After a
 * failed save the sets can no longer be changed: that save may have reached
 * the record, where the next try would find it and write nothing. One on
 * the record is short: that it is saved, the load each exercise moves to where
 * this visit wrote it, and the reps folded away, as written, or as the watch
 * sent them when an earlier visit wrote it. One that can't be written says
 * why and shows its reps, so it can be entered by hand.
 *
 * @remarks
 * Any not on the record can be removed from the phone: it then shows its reps,
 * as changed, so it can be entered by hand, and keeps the changes should it be
 * kept after all. Removing takes effect at the next hand-back and can be
 * undone until then. Its button stays in one place, removed or not, so focus
 * stays on it.
 */
const WaitingWorkoutArticle = ({
  waitingWorkoutWrite: { waiting, workoutWrite },
  isRemoved,
  canChangeRemoval,
  onRemovedChange,
  isSaving,
  isSaveMain,
  save,
}: WaitingWorkoutArticleProps): JSX.Element => {
  const { session, finishedWorkout } = waiting
  const lifterName = session.lifters[finishedWorkout.lifterIndex]?.name ?? ''
  /** The sets as the lifter has changed them; `None` until the first change. */
  const [changed, setChanged] = useState(Option.none<WorkoutSubmission.Type>())
  const headingRef = useRef<HTMLHeadingElement>(null)
  const saveButtonRef = useRef<HTMLButtonElement>(null)
  /** Whether a save was pressed here and has not settled, so focus follows its outcome. */
  const isSavePressedRef = useRef(false)
  // The save button is disabled while it runs, and gone once the workout is
  // saved or refused: focus goes back to it on a failure, else to the heading
  // over what came of it.
  useEffect(() => {
    if (!isSavePressedRef.current || isSaving) return
    isSavePressedRef.current = false
    if (workoutWrite._tag === 'Unsaved') saveButtonRef.current?.focus()
    else headingRef.current?.focus()
  }, [isSaving, workoutWrite._tag])
  const writeStatus = isRemoved
    ? Option.some(removedStatusOf(workoutWrite, lifterName))
    : writeStatusOf(workoutWrite, lifterName)
  const statusLine = writeStatus.pipe(
    Option.map(({ text, isProblem }) =>
      isProblem ? (
        <ErrorBanner key="status" error={text} />
      ) : (
        <p key="status" className="text-body-3" role="status">
          {text}
        </p>
      )
    ),
    Option.getOrNull
  )
  return (
    <article className={styles['waiting-workout-article']}>
      <h3 ref={headingRef} className="text-heading-1" tabIndex={-1}>
        {lifterName}, {dayTextOf(finishedWorkout)}
      </h3>
      {statusLine}
      {isRemoved ? (
        <RepsTable exerciseSets={exerciseSetsOf(waiting, changed)} />
      ) : (
        Match.value(workoutWrite).pipe(
          Match.tag('Unsaved', ({ submission, saveFailure }) => {
            const checked = Option.getOrElse(changed, () => submission)
            return (
              <>
                <SetsToCheck
                  exerciseSets={exerciseSetsOf(waiting, Option.some(checked))}
                  disabled={isSaving || Option.isSome(saveFailure)}
                  changeSet={(setChange) => {
                    setChanged((before) =>
                      Option.orElse(
                        WorkoutSubmission.changeSet(
                          Option.getOrElse(before, () => submission),
                          setChange
                        ),
                        () => before
                      )
                    )
                  }}
                />
                {saveFailure.pipe(
                  Option.map((error) => (
                    <Fragment key="save-failure">
                      <ErrorBanner error={notSavedYet(error).text} />
                      <p className="text-body-3">
                        The sets stay as they were sent: that save may have reached the record.
                      </p>
                    </Fragment>
                  )),
                  Option.getOrNull
                )}
                {Option.isNone(saveFailure) && (
                  <p className="text-body-3">Check the sets, then save.</p>
                )}
                <PageAction
                  ref={saveButtonRef}
                  isMain={isSaveMain}
                  disabled={isSaving}
                  onClick={() => {
                    isSavePressedRef.current = true
                    void save(checked)
                  }}
                >
                  {Match.value({ isSaving, hasFailed: Option.isSome(saveFailure) }).pipe(
                    Match.when({ isSaving: true }, () => 'Saving…'),
                    Match.when({ hasFailed: true }, () => 'Try saving again'),
                    Match.orElse(() => `Save to ${lifterName}'s record`)
                  )}
                </PageAction>
              </>
            )
          }),
          Match.tag('Written', ({ submitted }) => (
            <>
              <p className="text-body-3">Next time: {nextLoadsText(submitted)}.</p>
              <details className={styles['waiting-workout-article__reps']}>
                <summary
                  className={cn(styles['waiting-workout-article__reps-summary'], 'text-body-3')}
                >
                  {lifterName}&apos;s reps
                </summary>
                <RepsTable exerciseSets={exerciseSetsOf(waiting, changed)} />
              </details>
            </>
          )),
          Match.tag('AlreadyWritten', () => (
            <details className={styles['waiting-workout-article__reps']}>
              <summary
                className={cn(styles['waiting-workout-article__reps-summary'], 'text-body-3')}
              >
                {lifterName}&apos;s reps as the watch sent them
              </summary>
              <RepsTable exerciseSets={exerciseSetsOf(waiting, Option.none())} />
            </details>
          )),
          Match.tag('Refused', 'AfterUnsaved', 'Failed', () => (
            <RepsTable exerciseSets={exerciseSetsOf(waiting, changed)} />
          )),
          Match.exhaustive
        )
      )}
      {!isOnRecord(workoutWrite) && (
        <button
          type="button"
          className="button-2"
          disabled={!canChangeRemoval}
          onClick={() => {
            onRemovedChange(!isRemoved)
          }}
        >
          {isRemoved ? 'Keep on this phone' : 'Remove from this phone'}
        </button>
      )}
    </article>
  )
}

export { WaitingWorkoutArticle, type WaitingWorkoutArticleProps }
