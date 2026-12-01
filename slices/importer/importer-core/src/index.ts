/**
 * The pure core of the importer slice: the closed format registry — every
 * registered {@link FileImporter}, typed per format — and the batch
 * machinery a shell drives: a batch's picks split by the format that claims
 * each and read into copies of records through Place
 * ({@link readBatchCopies}), and one format of it read again under new
 * settings ({@link rereadFormatCopies}); the copies matched against the server
 * and planned ({@link planImport}); and, with no reviewer, the batch imported
 * through its plan, every suggestion taken, against the server the caller
 * names ({@link importWithSuggestions}), or copies already read imported the
 * same way ({@link importCopiesWithSuggestions}). Beside them, the import
 * plan those steps build: one choice per record of an import, over every file
 * that brought it, suggested from what the server holds, changed by the
 * reviewer, and resolved into the resources of one transaction, sent by
 * the import's work ({@link runWork}), whose answer the write step reads
 * (`WriteFailure`); and the state of an import as a page
 * holds it ({@link ImportState}), changed by events through one pure
 * reducer, whose work {@link runWork} runs. Each step is one folder, in
 * the order they depend on each other (`batch`, `decode`, `place`, `read`,
 * `group`, `match`, `merging`, `plan`, `suggest`, `resolve`, `write`,
 * `state`), each importing only the folders before it, through their
 * indexes; entities export as namespaces, operations as one flat verb
 * each.
 *
 * @remarks
 * Sits between the format bindings (`har-importer-core`,
 * `lifelabs-pdf-importer-core`, `dicom-importer-core`) and the React shell
 * (`importer-react`), which adds each format's `SettingsPicker` (for a format
 * that has settings) to the registry here and runs these functions from its
 * hooks. No DOM, no `fs`, no React. Every export is a value or an Effect whose only
 * requirement is what a registered format's decode needs to read its bytes
 * ({@link DecodeRequirements}), which the host provides, but for
 * `matchAgainstServer`, which asks the server and so also requires the FHIR
 * client (`FhirR4ResourcesHttpApiClient`), and for
 * `planImport`, {@link runWork},
 * {@link importWithSuggestions} and {@link importCopiesWithSuggestions}, which also require what the
 * `Matcher` they are handed requires (nothing for `noServer`).
 *
 * @packageDocumentation
 */
export { defaultFormatSettings, formatKinds, formatRegistry, isSourceFileOf } from './registry.ts'
export type { BoundFormat, DecodeRequirements, FormatKind, FormatSettings } from './registry.ts'
// Each folder's index is what the folders after it read of it. The names
// below are the package's: a step one folder hands the folders after it
// (`claimPicks`, `decodeFormat`, `differencesOf`, `mergedOf`,
// `foldInMergeOrder`) is not, since the shell drives the whole read and
// the whole plan, never a leg of them. `ReadRegistry` is, because the
// read and the import with no reviewer take one.
export type { ReadRegistry, UnrecognizedFile } from './pipeline/1-batch/index.ts'
export {
  fileCopiesOf,
  type FileSetNotes,
  FileSetOrigin,
  type FormatCopies,
  PlacedResource,
  type PlacingFormat,
} from './pipeline/3-place/index.ts'
export { type BatchCopies, copiesOf, readBatchCopies, rereadFormatCopies } from './read/index.ts'
export {
  groupPlacedResources,
  IncomingRecord,
  RecordKey,
  RecordReferences,
} from './pipeline/4-group/index.ts'
export {
  ExistingRecord,
  matchAgainstServer,
  MatchedExternalReference,
  MatchedRecord,
  MatchedRecords,
  type Matcher,
  type MatchFailure,
  noServer,
} from './pipeline/5-match/index.ts'
export { ComparableReferences, Difference, KeptRecord } from './pipeline/merging/index.ts'
export {
  type CarriedChoices,
  carryChoices,
  differencesInPlan,
  type DifferencesInPlan,
  ImportPlan,
  KeptRecords,
  PlannedRecord,
  type PossibleMerge,
  type PossibleMerges,
  possibleMergesOf,
  RecordChoice,
  Suggestion,
} from './pipeline/plan/index.ts'
export { planImport, suggestPlan } from './pipeline/6-suggest/index.ts'
export {
  countTotals,
  ImportWrite,
  PlanResolution,
  PlanTotals,
  ReferenceTable,
  resolvePlan,
} from './pipeline/7-resolve/index.ts'
export { WriteFailure } from './pipeline/8-write/index.ts'
export {
  importCopiesWithSuggestions,
  ImportEvent,
  ImportState,
  importWithSuggestions,
  type Review,
  runWork,
  type RunWork,
  SettingsStatus,
  type SuggestedImport,
  type SuggestedWrite,
  type UndecidedRecord,
  UndecidedRecords,
  Work,
  type WorkEnvironment,
} from './state/index.ts'
