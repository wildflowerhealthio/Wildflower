import { createFileRoute } from '@tanstack/react-router'
import { WorkoutHistoryView } from '@wildflowerhealthio/strength-react'
import type { JSX } from 'react'

import { PatientStatus } from '../-patient-status.tsx'
import { WorkoutsList } from '../-workouts-list.tsx'

/**
 * Every patient's completed workouts, under the patient line naming All
 * patients, with no progress per lift: their lifts would mix on one scale.
 * There is no tab strip and no workout can be corrected or removed: every
 * write is one lifter's.
 */
function EveryPatientsWorkouts(): JSX.Element {
  return (
    <>
      <PatientStatus patientChoice={{ kind: 'all-patients' }} />
      <WorkoutsList patientChoice={{ kind: 'all-patients' }}>
        {(workoutHistory) => (
          <WorkoutHistoryView
            workoutProcedures={workoutHistory.workoutProcedures}
            exerciseSetObservations={workoutHistory.exerciseSetObservations}
            heartRateObservations={workoutHistory.heartRateObservations}
            exerciseRequests={workoutHistory.exerciseRequests}
          />
        )}
      </WorkoutsList>
    </>
  )
}

/** `/workouts`, every patient's workouts, which the picker's All patients opens. */
const Route = createFileRoute('/workouts')({
  component: EveryPatientsWorkouts,
})

export { Route }
