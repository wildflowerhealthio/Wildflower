import type { DateTime, Option, Record as EffectRecord } from 'effect'

import type { EnteredSets } from './entered-sets.ts'

/** What the lifter has entered of a planned workout so far. */
interface WorkoutEntry {
  /**
   * The sets entered against each `ExerciseRequest`, by its id: an exercise
   * whose load is changed works at another one, with none entered.
   */
  readonly enteredSetsByExerciseRequestId: EffectRecord.ReadonlyRecord<string, EnteredSets>
  /**
   * When the first set was entered; `None` while no set is entered, so a
   * workout whose every set is made not done again starts again.
   */
  readonly start: Option.Option<DateTime.Utc>
}

export type { WorkoutEntry }
