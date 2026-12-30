import type { PlannedWorkout } from '@wildflowerhealthio/strength-core'
import { Option } from 'effect'

/** One set as entered: its reps, and whether every rep was clean. When it was done is never entered. */
type EnteredSet = Omit<PlannedWorkout.PerformedSet, 'span'>

/** The sets entered of one exercise, in set order; `None` for a set not done. */
type EnteredSets = readonly Option.Option<EnteredSet>[]

/**
 * `enteredSet` once `setReps` are entered for it, `None` for "Not done": a
 * set entered from not done is clean, a done set keeps its mark of not clean
 * when its reps change, and "Not done" clears the mark with the reps.
 */
const enteredSetWithReps = (
  enteredSet: Option.Option<EnteredSet>,
  setReps: Option.Option<number>
): Option.Option<EnteredSet> =>
  Option.map(setReps, (reps) => ({
    reps,
    isClean: Option.match(enteredSet, { onNone: () => true, onSome: ({ isClean }) => isClean }),
  }))

export { enteredSetWithReps }
export type { EnteredSet, EnteredSets }
