import {
  fetchAllResourcePages,
  fetchProcedurePage,
  fetchServiceRequestPage,
  type SmartClient,
} from '@wildflowerhealthio/fhir-r4-react/smart'
import {
  type ExerciseRequest,
  type ExerciseSetObservation,
  type HeartRateObservation,
  StrengthFeature,
  WorkoutProcedure,
} from '@wildflowerhealthio/strength-core'
import { Array as Arr, Effect } from 'effect'

import {
  decodeExerciseRequests,
  decodeExerciseSetObservations,
  decodeHeartRateObservations,
  decodeWorkoutProcedures,
  fetchEveryObservation,
  type ReadFailure,
  SEARCH_CONCURRENCY,
} from './read-every-page.ts'
import { NO_UNREADABLE, type UnreadableCounts } from './unreadable-counts.ts'

/**
 * Every completed workout the lifter performed, under any training plan
 * definition, with its sets, its heart rates and the `ExerciseRequest`s it carried out —
 * everything `WorkoutHistoryView` and `LiftProgressView` take.
 */
interface WorkoutHistory {
  /** Every lifting `ExerciseRequest`, closed ones too; none withdrawn. */
  readonly exerciseRequests: readonly ExerciseRequest.Type[]
  readonly workoutProcedures: readonly WorkoutProcedure.Type[]
  readonly exerciseSetObservations: readonly ExerciseSetObservation.Type[]
  /** The lifters' heart rates over the workouts' sets and rests, where measured. */
  readonly heartRateObservations: readonly HeartRateObservation.Type[]
  readonly unreadable: UnreadableCounts
}

/**
 * Read the lifter's whole workout history: every lifting `ExerciseRequest` in
 * any status and every workout, then the sets and heart rates `part-of` each
 * completed one.
 * `patientId` `null` reads every patient's, unscoped.
 *
 * @remarks
 * One `Observation` search per completed workout — the groups the history shows. A
 * workout still in progress is passed over by the view, so nothing in it is
 * read. A withdrawn workout or `ExerciseRequest` (`entered-in-error`) is left
 * out before decoding: it is in none of the lists and is not counted
 * unreadable.
 */
const readWorkoutHistory = (
  patientId: string | null
): Effect.Effect<WorkoutHistory, ReadFailure, SmartClient> =>
  Effect.gen(function* () {
    const [serviceRequests, procedures] = yield* Effect.all(
      [
        fetchAllResourcePages(fetchServiceRequestPage, {
          patientId,
          categoryToken: StrengthFeature.TOKEN,
          instantiatesCanonicalUrl: null,
        }),
        fetchAllResourcePages(fetchProcedurePage, {
          patientId,
          categoryToken: StrengthFeature.TOKEN,
          instantiatesCanonicalUrl: null,
        }),
      ],
      { concurrency: 'unbounded' }
    )
    const exerciseRequests = decodeExerciseRequests(serviceRequests)
    const workoutProcedures = decodeWorkoutProcedures(procedures)
    const observationReads = yield* Effect.forEach(
      workoutProcedures.resources.filter(WorkoutProcedure.isCompleted),
      (workoutProcedure) =>
        fetchEveryObservation({
          patientId,
          basedOnReference: null,
          partOfReference: `Procedure/${workoutProcedure.id}`,
        }),
      { concurrency: SEARCH_CONCURRENCY }
    )
    const exerciseSetObservations = observationReads.map(decodeExerciseSetObservations)
    return {
      exerciseRequests: exerciseRequests.resources,
      workoutProcedures: workoutProcedures.resources,
      exerciseSetObservations: exerciseSetObservations.flatMap(({ resources }) => resources),
      heartRateObservations: observationReads.flatMap(decodeHeartRateObservations),
      unreadable: {
        ...NO_UNREADABLE,
        exerciseRequests: exerciseRequests.unreadableCount,
        workoutProcedures: workoutProcedures.unreadableCount,
        exerciseSetObservations: Arr.reduce(
          exerciseSetObservations,
          0,
          (total, { unreadableCount }) => total + unreadableCount
        ),
      },
    }
  })

export { readWorkoutHistory, type WorkoutHistory }
