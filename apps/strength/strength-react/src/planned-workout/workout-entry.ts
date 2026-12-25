import type { DateTime, Option, Record as EffectRecord } from 'effect'

import type { EnteredSetReps } from './entered-set-reps.ts'

/** What the lifter has entered of a planned workout so far. */
interface WorkoutEntry {
  /** The sets of each exercise a set has been entered for, by exercise id. */
  readonly enteredSetRepsByExerciseId: EffectRecord.ReadonlyRecord<string, EnteredSetReps>
  /** When the first set was entered; `None` until then. */
  readonly start: Option.Option<DateTime.Utc>
}

export type { WorkoutEntry }
