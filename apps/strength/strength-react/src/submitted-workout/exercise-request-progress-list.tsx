import { ItemList, StatusBadge, type StatusTone } from '@wildflowerhealthio/react-tundraish'
import {
  ExerciseConcept,
  ExerciseRequest,
  ExerciseSetObservation,
  type PlannedWorkout,
} from '@wildflowerhealthio/strength-core'
import { Option, pipe } from 'effect'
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

/** The reps of the sets submitted against the `ExerciseRequest`, in order. */
const setRepsAgainst = ({
  exerciseRequest,
  exerciseSetObservations,
}: {
  readonly exerciseRequest: ExerciseRequest.Type
  readonly exerciseSetObservations: readonly ExerciseSetObservation.Type[]
}): readonly number[] =>
  exerciseSetObservations
    .filter(
      (exerciseSetObservation) =>
        ExerciseSetObservation.serviceRequestIdOf(exerciseSetObservation) === exerciseRequest.id
    )
    .map(ExerciseSetObservation.repsOf)

/**
 * What a submission does to each exercise, as a list: the increment / hold /
 * deload decision `PlannedWorkout.submit` made, the load it moves from and
 * to, and the reps entered. An exercise with no set entered holds and says
 * so.
 *
 * @remarks
 * Every decision is `strength-core`'s, read off each `ExerciseRequest.Progress`:
 * the old load from its `current` `ExerciseRequest`, the new one from its
 * `next`. With `decisionBefore`, an exercise whose decision is no longer the
 * one made before says which it was ("was Increase").
 */
const ExerciseRequestProgressList = ({
  submitted,
  decisionBefore,
}: {
  readonly submitted: PlannedWorkout.Submitted
  /** The decision made before at the exercise worked at under a `ServiceRequest` id, to set a changed one against. */
  readonly decisionBefore?: (serviceRequestId: string) => Option.Option<ExerciseRequest.Decision>
}): JSX.Element => (
  <ItemList
    items={submitted.exerciseRequestProgresses.map(({ decision, current, next }) => {
      const setReps = setRepsAgainst({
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
          setReps.length === 0 ? 'No sets entered' : formatSetReps(setReps),
          ...pipe(
            Option.fromNullable(decisionBefore),
            Option.flatMap((decisionBeforeAt) => decisionBeforeAt(current.id)),
            Option.filter((before) => before !== decision),
            Option.map((before) => `was ${DECISION_BADGE_OF[before].text}`),
            Option.toArray
          ),
        ].join(' · '),
        badge: <StatusBadge tone={badge.tone}>{badge.text}</StatusBadge>,
      }
    })}
  />
)

export { ExerciseRequestProgressList }
