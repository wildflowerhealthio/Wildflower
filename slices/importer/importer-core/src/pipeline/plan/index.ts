/**
 * The import plan as a value: one choice per record of an import, over every
 * file that brought it, suggested from what the server holds and changed by
 * the reviewer; the kept records its merges make, walked in merge order; and
 * what merging a record of it would change, and its choices carried onto a
 * plan read again.
 *
 * @packageDocumentation
 */
export * as RecordChoice from './record-choice.ts'
export * as Suggestion from './suggestion.ts'
export * as PlannedRecord from './planned-record.ts'
export * as ImportPlan from './import-plan.ts'
export * as KeptRecords from './kept-records.ts'
export { differencesInPlan, possibleMergesOf } from './differences-in-plan.ts'
export { carryChoices } from './carry-choices.ts'
export { foldInMergeOrder } from './fold-in-merge-order.ts'
export type { CarriedChoices } from './carry-choices.ts'
export type { DifferencesInPlan, PossibleMerge, PossibleMerges } from './differences-in-plan.ts'
