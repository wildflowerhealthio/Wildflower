import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { ErrorBanner } from '@wildflowerhealthio/react-tundraish'
import {
  ExerciseConcept,
  ExerciseRequest,
  Load,
  type PlannedWorkout,
} from '@wildflowerhealthio/strength-core'
import type { FinishedWorkout, WorkoutSubmission } from '@wildflowerhealthio/watch-lifts-core-js'
import { Array as Arr, DateTime, Match, Option, pipe } from 'effect'
import type { JSX } from 'react'

import { loadTextOf } from './load-text.ts'
import {
  type WaitingWorkoutWrite,
  WorkoutWrite,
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

/** What a progression decided, with the load it moves to: `Up to 50 lb`, `Stays at 45 lb`. */
const nextLoadText = ({ decision, current, next }: ExerciseRequest.Progress): string => {
  const load = ExerciseRequest.loadOf(Option.getOrElse(next, () => current))
  const loadText = loadTextOf({ value: Load.valueOf(load), unit: Load.unitOf(load) })
  return {
    increment: `Up to ${loadText}`,
    hold: `Stays at ${loadText}`,
    deload: `Down to ${loadText}`,
  }[decision]
}

/** What `submitted` decided at the exercise `exerciseId`. */
const nextLoadTextAt = (
  { exerciseRequestProgresses }: PlannedWorkout.Submitted,
  exerciseId: string
): Option.Option<string> =>
  pipe(
    Arr.findFirst(
      exerciseRequestProgresses,
      ({ current }) => ExerciseConcept.idOf(ExerciseRequest.exerciseOf(current)) === exerciseId
    ),
    Option.map(nextLoadText)
  )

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

const writeStatusOf = (
  workoutWrite: WorkoutWrite,
  { lifterName, isRemoved }: { readonly lifterName: string; readonly isRemoved: boolean }
): WriteStatus =>
  Match.value(workoutWrite).pipe(
    Match.tagsExhaustive({
      Written: () => ({ text: `Saved to ${lifterName}'s record.`, isProblem: false }),
      AlreadyWritten: () => ({
        text: `Saved to ${lifterName}'s record earlier.`,
        isProblem: false,
      }),
      Refused: ({ refusal }) =>
        isRemoved
          ? {
              text: 'Will be removed from this phone when you send a session or press Done.',
              isProblem: false,
            }
          : { text: refusalMessage(refusal, lifterName), isProblem: true },
      Failed: ({ error }) => ({
        text: `Not saved yet, and still on this phone. ${failureReasonOf(error)}`,
        isProblem: true,
      }),
    })
  )

/** Props for {@link WaitingWorkoutArticle}. */
interface WaitingWorkoutArticleProps {
  readonly waitingWorkoutWrite: WaitingWorkoutWrite
  /** Whether the user has had this workout taken off the phone at the next hand-back. */
  readonly isRemoved: boolean
  readonly onRemovedChange: (isRemoved: boolean) => void
}

/**
 * One finished workout and what came of writing it: its loads and reps, the
 * next load where it was written, and otherwise why not. The reps are always
 * shown, so a workout that can't be written can be entered by hand.
 *
 * @remarks
 * Only a refused workout can be removed from the phone: a failed one may yet
 * be written, and the others are gone from it anyway. Removing takes effect at
 * the next hand-back and can be undone until then.
 */
const WaitingWorkoutArticle = ({
  waitingWorkoutWrite: {
    waiting: { session, finishedWorkout },
    workoutWrite,
  },
  isRemoved,
  onRemovedChange,
}: WaitingWorkoutArticleProps): JSX.Element => {
  const { lifterIndex, setRepsByExerciseIndex } = finishedWorkout
  const lifterName = session.lifters[lifterIndex]?.name ?? ''
  const isWritten = WorkoutWrite.$is('Written')(workoutWrite)
  const writeStatus = writeStatusOf(workoutWrite, { lifterName, isRemoved })
  return (
    <article className={styles['waiting-workout-article']}>
      <h3 className="text-heading-1">
        {lifterName}, {dayTextOf(finishedWorkout)}
      </h3>
      {writeStatus.isProblem ? (
        <ErrorBanner error={writeStatus.text} />
      ) : (
        <p className="text-body-3" role="status">
          {writeStatus.text}
        </p>
      )}
      <table className={cn(styles['waiting-workout-article__exercises'], 'text-body-3')}>
        <thead>
          <tr>
            <th scope="col">Exercise</th>
            <th scope="col">Reps</th>
            {isWritten && <th scope="col">Next time</th>}
          </tr>
        </thead>
        <tbody>
          {session.exercises.map(({ exerciseId, name, planned }, exerciseIndex) => {
            const plannedExercise = planned[lifterIndex] ?? null
            const setReps = setRepsByExerciseIndex[exerciseIndex] ?? []
            return plannedExercise === null ? null : (
              <tr key={exerciseId}>
                <th scope="row">{name}</th>
                <td>
                  {loadTextOf({ value: plannedExercise.load, unit: session.unit })}{' '}
                  {setReps.length === 0 ? 'No sets entered' : setReps.join('/')}
                </td>
                {isWritten && (
                  <td>{Option.getOrNull(nextLoadTextAt(workoutWrite.submitted, exerciseId))}</td>
                )}
              </tr>
            )
          })}
        </tbody>
      </table>
      {workoutWrite._tag === 'Refused' && (
        <button
          type="button"
          className="button-2"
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
