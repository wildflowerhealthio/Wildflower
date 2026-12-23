/**
 * Suggest a plan: every record of an import suggested in merge order, so
 * that two records merging into one existing record never take one field
 * twice.
 *
 * @packageDocumentation
 */
import {
  ContributionsMemo,
  DifferencesMemo,
  type ExternalReferenceExactMatches,
  ImportPlan,
  PlanEntry,
  RecordKeyed,
  RecordReferences,
  type RecordWithCandidates,
} from '../../domain/index.ts'
import {
  type MergeSequencesByExistingRecord,
  decideEntriesInMergeOrder,
} from '../../merging/index.ts'
import type * as RecordsWithCandidates from './find-on-server/records-with-candidates.ts'
import { gradeIdentityMatches } from './grade-identity-matches.ts'
import { suggestRecord } from './suggest-record.ts'

/**
 * The plan's entry for `recordWithCandidates`: the record with candidates and its
 * suggestion, with nothing chosen and nothing edited. Its differences are
 * measured with `accumulatedIntoExisting` applied: what has accumulated
 * into existing when its record's turn comes.
 */
const suggestedEntryOf = (
  recordReferences: RecordReferences.Type,
  differencesMemo: DifferencesMemo.Type,
  contributionsMemo: ContributionsMemo.Type,
  accumulatedIntoExisting: MergeSequencesByExistingRecord.Type,
  recordWithCandidates: RecordWithCandidates.Type
): PlanEntry.Type =>
  PlanEntry.make(
    recordWithCandidates,
    suggestRecord({
      recordWithCandidates,
      isReferenced: RecordReferences.isReferenced(
        recordReferences,
        RecordKeyed.keyOf(recordWithCandidates.record)
      ),
      accumulatedIntoExisting,
      differencesMemo,
      contributionsMemo,
    })
  )

/**
 * The plan of `recordsWithCandidates`. Every record is suggested from what the
 * server holds of it, with nothing chosen and nothing edited. The entries
 * are in plan order, beside `externalReferenceExactMatches` and
 * `recordReferences`. The plan holds the differences memo of those
 * records (`DifferencesMemo.make`), the one every suggestion was measured
 * with, and the contributions memo the suggestions applied what had
 * accumulated into existing through (`ContributionsMemo.make`).
 *
 * @param recordsWithCandidates - What Find candidates gives: the import's records, in plan
 *   order, each beside what the server holds of it and the id it is written
 *   under if it is saved as new
 * @param externalReferenceExactMatches - What Find external reference targets
 *   gives: the import's external references, each beside the server records
 *   found for its target
 * @param recordReferences - The references between the records
 *   (`groupFileSetRecords`)
 *
 * @remarks
 * First each record's identity matches are graded as records of the same
 * patient as it (`gradeIdentityMatches`), from the server records as
 * stored, which no order changes.
 *
 * Records are suggested in merge order (`decideEntriesInMergeOrder`,
 * `IncomingRecord.mergeOrder`). Several records can be suggested to merge
 * into one server record. Each of them has its differences measured
 * against that record with what has accumulated into it applied
 * (`MergeSequencesByExistingRecord.applyTo`). So two suggestions never take
 * one field twice, and a decoded record never leaves a field to an
 * implied record the write may drop. References compare by what they name
 * (`EquivalentLiteralReferences`), not by their literal. The plan holds the memo
 * its suggestions filled, and the contributions memo too, so its first
 * possible merges read the contributions, the records with them applied and
 * the differences Suggest found.
 */
const suggestPlan = (
  recordsWithCandidates: RecordsWithCandidates.Type,
  externalReferenceExactMatches: ExternalReferenceExactMatches.Type,
  recordReferences: RecordReferences.Type
): ImportPlan.Type => {
  const differencesMemo = DifferencesMemo.make(recordsWithCandidates)
  const contributionsMemo = ContributionsMemo.make()
  const recordsWithGradedCandidates = gradeIdentityMatches(
    recordReferences.recordKeyIndex,
    differencesMemo,
    recordsWithCandidates
  )
  /** The entry made for the next record in merge order, suggested with what has accumulated into existing. */
  const suggestNext = (
    accumulatedIntoExisting: MergeSequencesByExistingRecord.Type,
    recordWithCandidates: RecordWithCandidates.Type
  ): PlanEntry.Type =>
    suggestedEntryOf(
      recordReferences,
      differencesMemo,
      contributionsMemo,
      accumulatedIntoExisting,
      recordWithCandidates
    )
  return ImportPlan.make({
    entries: decideEntriesInMergeOrder(contributionsMemo, recordsWithGradedCandidates, suggestNext),
    recordReferences,
    differencesMemo,
    contributionsMemo,
    externalReferenceExactMatches,
  })
}

export { suggestPlan }
