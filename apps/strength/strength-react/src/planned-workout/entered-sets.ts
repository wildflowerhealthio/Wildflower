import type { PlannedWorkout } from '@wildflowerhealthio/strength-core'
import type { Option } from 'effect'

/** One set as entered: its reps, and whether every rep was clean. When it was done is never entered. */
type EnteredSet = Omit<PlannedWorkout.PerformedSet, 'span'>

/** The sets entered of one exercise, in set order; `None` for a set not done. */
type EnteredSets = readonly Option.Option<EnteredSet>[]

export type { EnteredSet, EnteredSets }
