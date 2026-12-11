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
export { resolvePlan } from './resolve/resolve-plan.ts'
export {
  possibleMergeInto,
  possibleMergeIntoPicked,
  possibleMergesOf,
  possibleMergesOfRecord,
  resourceEditStartsFrom,
  suggestedDifferencesOf,
} from './possible-merges.ts'
export type { PossibleMerge, PossibleMerges } from './possible-merges.ts'
export { chooseExisting } from './choose-existing.ts'
export { recordReviewOf, type RecordReview } from './record-review.ts'
export { reviewOf, type Review } from './review.ts'
export * as ReviewMachine from './review-machine.ts'
