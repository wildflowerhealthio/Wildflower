import { createFileRoute } from '@tanstack/react-router'
import type { JSX } from 'react'

import { WorkoutsList } from '../../../-workouts-list.tsx'
import { LifterWorkouts } from './-lifter-workouts.tsx'

/**
 * The Workouts tab: each lift's progress over the lifter's completed
 * workouts, and the workouts, the latest of which can be corrected or
 * removed.
 */
function WorkoutsTab(): JSX.Element {
  const { patientId } = Route.useParams()
  return (
    <WorkoutsList patientChoice={{ kind: 'patient', patientId }}>
      {(workoutHistory) => <LifterWorkouts workoutHistory={workoutHistory} />}
    </WorkoutsList>
  )
}

/** `/patients/$patientId/workouts`, the lifter's Workouts tab. */
const Route = createFileRoute('/patients/$patientId/workouts')({
  component: WorkoutsTab,
})

export { Route }
