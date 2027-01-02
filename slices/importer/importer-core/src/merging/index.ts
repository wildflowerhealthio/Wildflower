/**
 * Merging: what has accumulated into each existing record, in merge order.
 * Not exported by the package: planning and review use it.
 *
 * @packageDocumentation
 */
export * as MergeSequencesByExistingRecord from './merge-sequences-by-existing-record.ts'
export { accumulatedIntoExistingOfEach, decideEntriesInMergeOrder } from './walk-in-merge-order.ts'
