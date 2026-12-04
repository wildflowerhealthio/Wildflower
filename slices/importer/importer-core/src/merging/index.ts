/**
 * Merging: what an incoming record contributes to the existing record it
 * merges into, in merge order. Not exported by the package: planning and
 * review use it.
 *
 * @packageDocumentation
 */
export * as Contribution from './contribution.ts'
export * as ContributionsByExistingRecord from './contributions-by-existing-record.ts'
export * as MergeSequence from './merge-sequence.ts'
export { contributionsAheadOfEach, decideEntriesInMergeOrder } from './walk-in-merge-order.ts'
