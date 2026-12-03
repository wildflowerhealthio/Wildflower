/**
 * The pure core of the importer slice.
 *
 * - The closed format registry: every registered {@link FileImporter},
 *   typed per format.
 * - The read of a batch: its picks split by the format that claims each
 *   and read into copies of records through Place (`readPickedFiles`), and
 *   one format read again under new settings (`readFormatAgain`).
 * - The import plan: one entry per record of an import, over every file
 *   that brought it. Each entry holds a choice suggested from what the
 *   server holds, which the reviewer can change. The copies are matched
 *   against the server and planned ({@link planImport}). The plan is
 *   resolved into the resources of one transaction. The write step reads
 *   the server's answer (`WriteFailure`).
 * - With no reviewer, a batch imported through its plan, every suggestion
 *   taken ({@link importWithSuggestions}), or copies already read imported
 *   the same way ({@link importCopiesWithSuggestions}).
 * - The import's machine as a page holds it ({@link ImportMachine}):
 *   every format's settings beside the phase it is at, changed by events
 *   through one pure function, which gives side effects.
 *   `ImportMachine.handleSideEffect` runs each with its machine's handler,
 *   and `ImportMachine.failedAnswerTo` answers one that failed or never
 *   ran. The page runs the state and the handler together in a kitchen-sink
 *   `Machine`. {@link reviewOf} builds the review of the planned batch
 *   under review.
 *
 * Each pipeline step is one folder under `pipeline/` (`1-batch`,
 * `2-decode`, `3-place`, `4-group`, `5-match`, `6-suggest`, `7-resolve`,
 * `8-write`), with `merging` and `plan` beside them, and `read` above them.
 * Each machine of an import is one file under `phases/`: the Planning,
 * Review and Writing machines. `state` holds the import, the one place
 * that knows the phases and more than one machine.
 * Entities export as namespaces, operations as one flat verb each.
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
 * `planImport`, `ImportMachine.handleSideEffect`,
 * {@link importWithSuggestions} and {@link importCopiesWithSuggestions}, which also require what the
 * `Matcher` they are handed requires (nothing for `noServer`).
 *
 * @packageDocumentation
 */
export {
  defaultFormatSettings,
  formatKinds,
  formatRegistry,
  isSourceFileOf,
} from './formats/registry.ts'
export type {
  BoundFormat,
  DecodeRequirements,
  FormatKind,
  FormatSettings,
} from './formats/registry.ts'
// `identifyPick`, `claimPicks` and `decodeFormat` are steps of
// `readPickedFiles`, not a surface. They stay module-level exports for it
// and for `read-batch.test.ts` and are not re-exported here.
export * from './pipeline/1-batch/index.ts'
export * from './pipeline/3-place/index.ts'
export * from './read/index.ts'
export * from './pipeline/4-group/index.ts'
export * from './pipeline/5-match/index.ts'
export * from './pipeline/6-suggest/index.ts'
export * from './pipeline/merging/index.ts'
export * from './pipeline/7-resolve/index.ts'
export * from './pipeline/8-write/index.ts'
export * from './pipeline/plan/index.ts'
export * from './phases/index.ts'
export * as ImportMachine from './import-machine/import-machine.ts'
export {
  ReadAgainFailure,
  SettingsStatus,
  settingsStatusOf,
} from './import-machine/settings-status.ts'
