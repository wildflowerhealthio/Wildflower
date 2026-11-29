/**
 * The import plan: one choice per record of an import, over every file that
 * brought it, suggested from what the server holds and changed by the
 * reviewer; the copies planned, and, with no reviewer, imported through the
 * plan with every suggestion taken.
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
export type { CarriedChoices } from './carry-choices.ts'
export type { DifferencesInPlan, PossibleMerge, PossibleMerges } from './differences-in-plan.ts'
export { planImport } from './plan-import.ts'
export {
  importCopiesWithSuggestions,
  importWithSuggestions,
  type SuggestedImport,
  type SuggestedWrite,
  type UndecidedRecord,
  UndecidedRecords,
} from './import-with-suggestions.ts'
