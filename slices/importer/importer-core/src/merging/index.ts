/**
 * Merging: what has accumulated into each existing record, in merge order.
 * Not exported by the package: planning and review use it.
 *
 * @packageDocumentation
 */
export * as MergeSequencesByRecordMergedInto from './merge-sequences-by-record-merged-into.ts'
export {
  accumulatedIntoRecordsOfEach,
  type DecidedAhead,
  decideEntriesInMergeOrder,
  entryAheadMergedIntoOf,
} from './walk-in-merge-order.ts'
