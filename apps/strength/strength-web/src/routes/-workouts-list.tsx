import { type UseQueryResult, useQuery } from '@tanstack/react-query'
import {
  LoadingLine,
  type PatientChoice,
  patientScopeOf,
  ReadFailureLine,
} from '@wildflowerhealthio/smart-app-react'
import type { JSX } from 'react'

import { readWorkoutHistory, type WorkoutHistory } from '@wildflowerhealthio/strength-record'
import { UnreadableNotice } from '../record/unreadable-notice.tsx'
import { useStrengthContext } from '../router-context.ts'
import { strengthKeyOf } from '../session/strength-session.ts'

/** What the workouts list shows: whose workouts it names, and their read. */
interface WorkoutHistoryRead {
  /** The workouts as the read lines name them: the lifter's, or every patient's. */
  readonly subject: string
  /** The workouts, read only once the list is open. */
  readonly workoutHistory: UseQueryResult<WorkoutHistory>
}

/**
 * The completed workouts (`readWorkoutHistory`) of the patient chosen, or,
 * for every patient, all of them, read unscoped.
 */
const useWorkoutHistory = (patientChoice: PatientChoice): WorkoutHistoryRead => {
  const { runAuthed } = useStrengthContext()
  const patientScope = patientScopeOf(patientChoice)
  const workoutHistory = useQuery({
    queryKey: [...strengthKeyOf(patientScope), 'history'],
    queryFn: () => runAuthed(readWorkoutHistory(patientScope)),
  })
  return {
    subject:
      patientChoice.kind === 'patient' ? 'your workout history' : "every patient's workout history",
    workoutHistory,
  }
}

/** Props for {@link WorkoutsList}. */
interface WorkoutsListProps {
  readonly patientChoice: PatientChoice
  /** The list's body, over the workouts once they are read. */
  readonly children: (workoutHistory: WorkoutHistory) => JSX.Element
}

/**
 * The workouts of `patientChoice` read (`readWorkoutHistory`), what of them
 * could not be read said above, and `children` over them: a lifter's
 * Workouts tab, and every patient's `/workouts`. When a later read of them
 * fails, the failure is said above the workouts last read, which stay up: a
 * change the lifter has open over them is not lost.
 */
function WorkoutsList({ patientChoice, children }: WorkoutsListProps): JSX.Element {
  const { subject, workoutHistory } = useWorkoutHistory(patientChoice)
  if (workoutHistory.data === undefined) {
    return workoutHistory.isError ? (
      <ReadFailureLine subject={subject} error={workoutHistory.error} />
    ) : (
      <LoadingLine subject={subject} />
    )
  }
  return (
    <>
      {workoutHistory.isError ? (
        <ReadFailureLine subject={subject} error={workoutHistory.error} />
      ) : null}
      <UnreadableNotice unreadable={workoutHistory.data.unreadable} />
      {children(workoutHistory.data)}
    </>
  )
}

export { WorkoutsList, type WorkoutsListProps }
