import type { RunSmart } from '@wildflowerhealthio/fhir-r4-react/smart'
import {
  readTrainingRecord,
  readWorkoutHistory,
  type TrainingRecord,
  type WorkoutHistory,
} from '@wildflowerhealthio/strength-record'

import { strengthKeyOf } from '../session/strength-session.ts'

/**
 * The two reads of a lifter's record as queries, each under the lifter's key
 * (`strengthKeyOf`): what a screen shows them through, and what a change of
 * the latest workout reads afresh before it writes.
 *
 * @packageDocumentation
 */

/** A read of the record as a query: where it is cached, and how it is read. */
interface RecordQuery<Read> {
  readonly queryKey: readonly unknown[]
  readonly queryFn: () => Promise<Read>
}

/** The lifter's training record (`readTrainingRecord`). */
const trainingRecordQueryOf = (
  runAuthed: RunSmart,
  patientId: string
): RecordQuery<TrainingRecord> => ({
  queryKey: [...strengthKeyOf(patientId), 'training'],
  queryFn: () => runAuthed(readTrainingRecord(patientId)),
})

/** The workout history (`readWorkoutHistory`) of one lifter, or, for `null`, of every patient. */
const workoutHistoryQueryOf = (
  runAuthed: RunSmart,
  patientScope: string | null
): RecordQuery<WorkoutHistory> => ({
  queryKey: [...strengthKeyOf(patientScope), 'history'],
  queryFn: () => runAuthed(readWorkoutHistory(patientScope)),
})

export { trainingRecordQueryOf, workoutHistoryQueryOf }
