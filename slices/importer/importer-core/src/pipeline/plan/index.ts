/**
 * The import plan: one entry per record of an import, over every file that
 * brought it, each holding a choice suggested from what the server holds and
 * changed by the reviewer; the copies planned, and, with no reviewer,
 * imported through the plan with every suggestion taken.
 *
 * @packageDocumentation
 */
export * as RecordChoice from '../../domain/plan/record-choice.ts'
export * as PlanEntry from '../../domain/plan/plan-entry.ts'
export * as ImportPlan from '../../domain/plan/import-plan.ts'
export {
  possibleMergeInto,
  possibleMergeIntoPicked,
  possibleMergesOf,
  possibleMergesOfRecord,
} from '../../review/possible-merges.ts'
export type { PossibleMerge, PossibleMerges } from '../../review/possible-merges.ts'
export type { PlannedBatch } from '../../domain/plan/planned-batch.ts'
export { planImport } from '../../planning/plan-batch/plan-import.ts'
export {
  importCopiesWithSuggestions,
  importWithSuggestions,
  type SuggestedImport,
  type SuggestedWrite,
  type UndecidedRecord,
  UndecidedRecords,
} from '../../import-with-suggestions/import-with-suggestions.ts'
