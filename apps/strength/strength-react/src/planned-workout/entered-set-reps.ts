import type { Option } from 'effect'

/** The reps entered for each set of one exercise, in set order; `None` for a set not done. */
type EnteredSetReps = readonly Option.Option<number>[]

export type { EnteredSetReps }
