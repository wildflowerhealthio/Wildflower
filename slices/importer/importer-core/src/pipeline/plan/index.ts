/**
 * The import plan: one entry per record of an import, over every file that
 * brought it, each holding a choice suggested from what the server holds and
 * changed by the reviewer; the copies planned, and, with no reviewer,
 * imported through the plan with every suggestion taken.
 *
 * @packageDocumentation
 */
export * as RecordChoice from './record-choice.ts'
export * as PlanEntry from './plan-entry.ts'
export * as ImportPlan from './import-plan.ts'
export {
  possibleMergeInto,
  possibleMergeIntoPicked,
  possibleMergesOf,
  possibleMergesOfRecord,
} from './possible-merges.ts'
export { keepChoices } from './keep-choices.ts'
export type { KeptChoices } from './keep-choices.ts'
export type { PossibleMerge, PossibleMerges } from './possible-merges.ts'
export { planImport } from './plan-import.ts'
export {
  importCopiesWithSuggestions,
  importWithSuggestions,
  type SuggestedImport,
  type SuggestedWrite,
  type UndecidedRecord,
  UndecidedRecords,
} from './import-with-suggestions.ts'
