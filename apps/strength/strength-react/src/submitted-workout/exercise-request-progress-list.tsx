import { ItemList, StatusBadge, type StatusTone } from '@wildflowerhealthio/react-tundraish'
import {
  ExerciseConcept,
  ExerciseRequest,
  ExerciseSetObservation,
  type Load,
  type PlannedWorkout,
} from '@wildflowerhealthio/strength-core'
import { Array as Arr, Option, pipe } from 'effect'
import type { JSX } from 'react'

import { formatLoad, formatSetReps } from '../load-format.ts'

/** How each decision reads, and the badge tone it wears. */
const DECISION_BADGE_OF: {
  readonly [Decision in ExerciseRequest.Decision]: {
    readonly text: string
    readonly tone: StatusTone
  }
} = {
  increment: { text: 'Increase', tone: 'success' },
  hold: { text: 'Hold', tone: 'neutral' },
  deload: { text: 'Deload', tone: 'warning' },
}

/** What was decided at an exercise before: the decision, and the load it moved to, if it moved. */
interface ProgressBefore {
  readonly decision: ExerciseRequest.Decision
  readonly nextLoad: Option.Option<Load.Type>
}

/**
 * How an exercise's outcome differs from the one decided before, as the
 * list says it; `None` when the decision and the next load are the same.
 */
const changeFromBeforeOf = (
  before: ProgressBefore,
  { decision, next }: Pick<ExerciseRequest.Progress, 'decision' | 'next'>
): Option.Option<string> => {
  if (before.decision !== decision)
    return Option.some(`was ${DECISION_BADGE_OF[before.decision].text}`)
  return pipe(
    Option.all({ loadBefore: before.nextLoad, nextExerciseRequest: next }),
    Option.filter(
      ({ loadBefore, nextExerciseRequest }) =>
        formatLoad(loadBefore) !== formatLoad(ExerciseRequest.loadOf(nextExerciseRequest))
    ),
    Option.map(({ loadBefore }) => `was → ${formatLoad(loadBefore)}`)
  )
}

/** The sets submitted against the `ExerciseRequest`, in order. */
const setsAgainst = ({
  exerciseRequest,
  exerciseSetObservations,
}: {
  readonly exerciseRequest: ExerciseRequest.Type
  readonly exerciseSetObservations: readonly ExerciseSetObservation.Type[]
}): readonly ExerciseSetObservation.Type[] =>
  exerciseSetObservations.filter(
    (exerciseSetObservation) =>
      ExerciseSetObservation.serviceRequestIdOf(exerciseSetObservation) === exerciseRequest.id
  )

const setNumberList = new Intl.ListFormat('en-US', { type: 'conjunction' })

/**
 * Which of an exercise's sets were not clean, as the list says it: `"set 3
 * not clean"`, `"sets 2 and 4 not clean"`; `None` when every one was clean.
 */
const notCleanSetsTextOf = (sets: readonly ExerciseSetObservation.Type[]): Option.Option<string> =>
  pipe(
    sets.flatMap((set, setIndex) => (ExerciseSetObservation.isClean(set) ? [] : [setIndex + 1])),
    Option.liftPredicate(Arr.isNonEmptyReadonlyArray),
    Option.map(
      (setNumbers) =>
        `${setNumbers.length === 1 ? 'set' : 'sets'} ${setNumberList.format(setNumbers.map(String))} not clean`
    )
  )

/**
 * What a submission does to each exercise, as a list: the increment / hold /
 * deload decision `PlannedWorkout.submit` made, the load it moves from and
 * to, the reps entered, and which sets were not clean, when any were. An
 * exercise with no set entered holds and says so.
 *
 * @remarks
 * Every decision is `strength-core`'s, read off each `ExerciseRequest.Progress`:
 * the old load from its `current` `ExerciseRequest`, the new one from its
 * `next`. With `progressBefore`, an exercise whose outcome is no longer the
 * one decided before says what it was: the decision when that changed ("was
 * Increase"), else the next load when only that did ("was → 50 lb").
 */
const ExerciseRequestProgressList = ({
  submitted,
  progressBefore,
}: {
  readonly submitted: PlannedWorkout.Submitted
  /** What was decided before at the exercise worked at under a `ServiceRequest` id, to set a changed outcome against. */
  readonly progressBefore?: (serviceRequestId: string) => Option.Option<ProgressBefore>
}): JSX.Element => (
  <ItemList
    // A lift with sets not clean and a changed outcome says more than one line holds.
    maxLines={null}
    items={submitted.exerciseRequestProgresses.map(({ decision, current, next }) => {
      const sets = setsAgainst({
        exerciseRequest: current,
        exerciseSetObservations: submitted.exerciseSetObservations,
      })
      const load = formatLoad(ExerciseRequest.loadOf(current))
      const badge = DECISION_BADGE_OF[decision]
      return {
        id: current.id,
        title: ExerciseConcept.nameOf(ExerciseRequest.exerciseOf(current)),
        subtitle: [
          Option.match(next, {
            onNone: () => load,
            onSome: (nextExerciseRequest) =>
              `${load} → ${formatLoad(ExerciseRequest.loadOf(nextExerciseRequest))}`,
          }),
          sets.length === 0
            ? 'No sets entered'
            : formatSetReps(sets.map(ExerciseSetObservation.repsOf)),
          ...Option.toArray(notCleanSetsTextOf(sets)),
          ...pipe(
            Option.fromNullable(progressBefore),
            Option.flatMap((progressBeforeAt) => progressBeforeAt(current.id)),
            Option.flatMap((before) => changeFromBeforeOf(before, { decision, next })),
            Option.toArray
          ),
        ].join(' · '),
        badge: <StatusBadge tone={badge.tone}>{badge.text}</StatusBadge>,
      }
    })}
  />
)

export { ExerciseRequestProgressList }
export type { ProgressBefore }
