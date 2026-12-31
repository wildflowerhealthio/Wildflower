/**
 * Review: a planned batch's possible merges and the review a person reads
 * off it, the plan resolved into the resources of one transaction and the
 * totals of what it writes, and the machine that waits on the reviewer.
 *
 * @packageDocumentation
 */
export * as PlanTotals from './resolve/plan-totals.ts'
export * as PlanResolution from './resolve/plan-resolution.ts'
export * as ImportWrite from './resolve/import-write.ts'
export * as ReferenceTarget from './resolve/reference-target.ts'
export { resolvePlan } from './resolve/resolve-plan.ts'
export { otherRecordCollidingWith } from './choose-existing.ts'
export * as IncomingMerges from './incoming-merges.ts'
export {
  mergeCandidatesOfType,
  mergeIncomingRecords,
  MergeRefusal,
  recordsToMergeOf,
} from './merge-incoming-records.ts'
export type { MergeCandidate, RecordsToMerge } from './merge-incoming-records.ts'
export { synthesizedMergeOf, synthesizedResourceOf } from './synthesize-merged-resource.ts'
export type { SynthesizedMerge } from './synthesize-merged-resource.ts'
export {
  possibleMergeIntoPicked,
  possibleMergesOf,
  possibleMergesOfRecord,
  resourceEditStartsFrom,
} from './possible-merges.ts'
export type { PossibleMerge } from './possible-merges.ts'
export { recordReviewOf, type RecordReview } from './record-review.ts'
export type { Review } from './review.ts'
export * as ReviewMachine from './review-machine.ts'
