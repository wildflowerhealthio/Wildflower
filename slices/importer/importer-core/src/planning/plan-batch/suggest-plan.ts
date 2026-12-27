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
  type ExternalReferenceTargetMatches,
  ImportPlan,
  PlanEntry,
  type RecordReferences,
  type RecordWithMatches,
} from '../../domain/index.ts'
import {
  type MergeSequencesByExistingRecord,
  decideEntriesInMergeOrder,
} from '../../merging/index.ts'
import { suggestRecord } from './suggest-record.ts'

/**
 * The plan of `recordsWithMatches`. Every record is suggested from what the
 * server holds of it, with nothing chosen and nothing edited. The entries
 * are in plan order, beside `externalReferenceTargetMatches` and
 * `recordReferences`. The plan holds the differences memo of those
 * records (`DifferencesMemo.make`), the one every suggestion was measured
 * with, and the contributions memo the suggestions applied what had
 * accumulated into existing through (`ContributionsMemo.make`).
 *
 * @param recordsWithMatches - The import's records, in plan order, each
 *   beside its matches as graded (`gradeCandidatesOfImport`)
 * @param externalReferenceTargetMatches - The import's external references, each
 *   beside the server records matched to its target, as graded
 *   (`gradeCandidatesOfImport`)
 * @param recordReferences - The references between the records
 *   (`groupFileSetRecords`)
 *
 * @remarks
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
  recordsWithMatches: readonly RecordWithMatches.Type[],
  externalReferenceTargetMatches: ExternalReferenceTargetMatches.Type,
  recordReferences: RecordReferences.Type
): ImportPlan.Type => {
  const differencesMemo = DifferencesMemo.make(recordsWithMatches)
  const contributionsMemo = ContributionsMemo.make()
  /**
   * The entry made for the next record in merge order: the record with
   * matches and its suggestion, its differences measured with what has
   * accumulated into existing when its turn comes applied.
   */
  const suggestNext = (
    accumulatedIntoExisting: MergeSequencesByExistingRecord.Type,
    recordWithMatches: RecordWithMatches.Type
  ): PlanEntry.Type =>
    PlanEntry.make(
      recordWithMatches.record,
      suggestRecord({
        recordWithMatches,
        accumulatedIntoExisting,
        differencesMemo,
        contributionsMemo,
      })
    )
  return ImportPlan.make({
    entries: decideEntriesInMergeOrder(contributionsMemo, recordsWithMatches, suggestNext),
    recordReferences,
    differencesMemo,
    contributionsMemo,
    externalReferenceTargetMatches,
  })
}

export { suggestPlan }
