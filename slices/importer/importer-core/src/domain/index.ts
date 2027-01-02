/**
 * The values two or more machines of an import know: the file sets a batch
 * is read as and the settings of each, the file-set records they bring,
 * what their decodes' diagnostic questions answered about them,
 * the records they make, what the server holds of them, the differences
 * between an incoming record and an existing one, the import plan, and
 * what a record merging into an existing one contributes to it.
 *
 * @packageDocumentation
 */
export * as FileSetRecord from './records/file-set-record.ts'
export * as RecordKey from './records/record-key.ts'
export * as RecordKeyed from './records/record-keyed.ts'
export * as OnePerRecord from './records/one-per-record.ts'
export * as IncomingResource from './records/incoming-resource.ts'
export * as RecordDesignation from './records/record-designation.ts'
export * as FileSetMember from './records/file-set-member.ts'
export * as IncomingRecord from './records/incoming-record.ts'
export * as RecordReferences from './records/record-references.ts'
export * as RecordKeyIndex from './records/record-key-index.ts'
export * as FileSet from './batch/file-set.ts'
export * as RequestedSettings from './batch/requested-settings.ts'
export * as DecodeDiagnostics from './batch/decode-diagnostics.ts'
export * as DecodeDiagnosticsText from './batch/decode-diagnostics-text.ts'
export * as ExistingRecord from './candidates/existing-record.ts'
export * as LogicalReferenceMap from './candidates/logical-reference-map.ts'
export * as RecordWithCandidates from './candidates/record-with-candidates.ts'
export * as RecordWithMatches from './candidates/record-with-matches.ts'
export * as ChoiceGroup from './differences/choice-group.ts'
export * as Difference from './differences/difference.ts'
export * as DifferencesMemo from './differences/differences-memo.ts'
export { fieldsRemovedBy } from './differences/differences-of.ts'
export * as RecordChoice from './plan/record-choice.ts'
export * as Suggestion from './plan/suggestion.ts'
export * as RecordReviewed from './plan/record-reviewed.ts'
export * as PlanEntry from './plan/plan-entry.ts'
export * as Contribution from './plan/contribution.ts'
export * as MergeSequence from './plan/merge-sequence.ts'
export * as ContributionsMemo from './plan/contributions-memo.ts'
export * as SamePersonQuestion from './plan/same-person-question.ts'
export * as ImportPlan from './plan/import-plan.ts'
export {
  type BatchAsRead,
  fileSetRecordsOf,
  type DuplicateFile,
  fileSetWithId,
  notesOf,
  type NotesRegistry,
  type PlannedBatch,
} from './plan/planned-batch.ts'
