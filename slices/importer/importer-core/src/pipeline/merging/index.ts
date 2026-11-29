/**
 * Merging: how an incoming record merges into a kept one, and the
 * differences between them, knowing nothing of plans. Not a step of its
 * own: the plan, Suggest and Resolve use it.
 *
 * @packageDocumentation
 */
export * as ComparableReferences from './differences-of/comparable-references.ts'
export * as Difference from './difference.ts'
export * as KeptRecord from './kept-record.ts'
export { type Merged, mergedOf } from './kept-record-as-merged.ts'
export { differencesOf } from './differences-of/differences-of.ts'
