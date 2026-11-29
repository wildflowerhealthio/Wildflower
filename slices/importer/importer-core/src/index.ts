/**
 * The pure core of the importer slice: the closed format registry — every
 * registered {@link FileImporter}, typed per format — and the batch
 * machinery a shell drives: a batch's picks split by the format that claims
 * each and read into copies of records through the import stage
 * ({@link readBatchCopies}), and one format of it read again under new
 * settings ({@link rereadFormatCopies}); the copies matched against the store
 * and planned ({@link planImport}); and, with no reviewer, the batch imported
 * through its plan, every suggestion taken, against the store the caller
 * names ({@link importWithSuggestions}), or copies already read imported the
 * same way ({@link importCopiesWithSuggestions}).
 *
 * @remarks
 * Sits between the format bindings (`har-importer-core`,
 * `lifelabs-pdf-importer-core`, `dicom-importer-core`) and the React shell
 * (`importer-react`), which adds each format's `SettingsPicker` (for a format
 * that has settings) to the registry here and runs these functions from its
 * hooks. No DOM, no `fs`, no React. Every export is a value or an Effect whose only
 * requirement is what a registered format's decode needs to read its bytes
 * ({@link DecodeRequirements}), which the host provides, but for
 * `findStoredMatch`, which asks the store and so also requires the FHIR
 * client (`FhirR4ResourcesHttpApiClient`), and for `planImport`,
 * {@link importWithSuggestions} and {@link importCopiesWithSuggestions}, which also require what the
 * `FindStoredMatch` they are handed requires (nothing for `noStore`).
 *
 * @packageDocumentation
 */
export { defaultFormatSettings, formatKinds, formatRegistry, isSourceFileOf } from './registry.ts'
export type { BoundFormat, DecodeRequirements, FormatKind, FormatSettings } from './registry.ts'
// `identifyPick`, `claimPicks` and `decodeFormat` are steps of
// `readBatchCopies`, not a surface: the shell drives the whole read, never a
// leg of it. They stay module-level exports for it and for
// `read-batch.test.ts` and are not re-exported here.
export type { ImportingFormat } from './pipeline/3-place/import-decoded.ts'
export type { UnrecognizedFile } from './pipeline/1-batch/claim-picks.ts'
export {
  type FileSetNotes,
  fileCopiesOf,
  type FormatCopies,
} from './pipeline/3-place/file-copies-of.ts'
export {
  type FindStoredMatch,
  findStoredMatch,
  noStore,
  type StoredMatchFailure,
} from './pipeline/5-match/find-stored-match.ts'
export { planImport } from './pipeline/plan/plan-import.ts'
export {
  type BatchCopies,
  copiesOf,
  readBatchCopies,
  rereadFormatCopies,
} from './read/read-batch-copies.ts'
export {
  importCopiesWithSuggestions,
  importWithSuggestions,
  type SuggestedImport,
  type SuggestedWrite,
  type UndecidedRecord,
  UndecidedRecords,
} from './pipeline/plan/import-with-suggestions.ts'
