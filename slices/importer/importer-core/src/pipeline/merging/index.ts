/**
 * Merging: how an incoming record merges into a kept one, and the
 * differences between them. Not a step of its own: Suggest, Resolve and the
 * page's differences use it.
 *
 * @packageDocumentation
 */
export * as ComparableReferences from './differences-of/comparable-references.ts'
export * as Difference from './difference.ts'
export * as KeptRecord from './kept-record.ts'
export * as KeptRecords from './kept-records.ts'
