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
export * as CombinedRecords from './combined-records.ts'
export {
  combineCandidatesOfType,
  combineIncomingRecords,
  CombineRefusal,
  recordsToCombineOf,
} from './combine-incoming-records.ts'
export type { CombineCandidate, RecordsToCombine } from './combine-incoming-records.ts'
export {
  answerRefusalOf,
  applySamePersonAnswer,
  keysSaidToBeOnePersonOf,
  OnePerson,
  planToAnswerOn,
  type SamePersonAnswer,
} from './apply-same-person-answer.ts'
export {
  isTakenBackWithAnswersTo,
  takeBackSamePersonAnswer,
} from './take-back-same-person-answer.ts'
export {
  editOfTerminalFrom,
  SetAsideReason,
  synthesizedCombinationOf,
  synthesizedResourceOf,
} from './synthesize-combined-resource.ts'
export type { SynthesizedCombination, ValueSetAside } from './synthesize-combined-resource.ts'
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
