/**
 * Suggest a plan: every record of an import suggested in merge order, so
 * that two records merging into one existing record never take one field
 * twice.
 *
 * @packageDocumentation
 */
import * as RecordReferences from '../4-group/record-references.ts'
import type * as MatchedRecord from '../5-match/matched-record.ts'
import type * as MatchedRecords from '../5-match/matched-records.ts'
import type * as Contributions from '../merging/contributions.ts'
import * as ComparableReferences from '../merging/differences-of/comparable-references.ts'
import { foldInMergeOrder } from '../merging/fold-in-merge-order.ts'
import * as ImportPlan from '../plan/import-plan.ts'
import * as PlannedRecord from '../plan/planned-record.ts'
import { suggestRecord } from './suggest-record.ts'

/**
 * One record of the plan: the matched record and its suggestion, its
 * differences measured with the contributions ahead of it applied
 * (`contributionsAhead`), nothing chosen and nothing edited.
 */
const planRecord = (
  recordReferences: RecordReferences.Type,
  comparableReferences: ComparableReferences.Type,
  contributionsAhead: Contributions.Type,
  matchedRecord: MatchedRecord.Type
): PlannedRecord.Type =>
  PlannedRecord.make(
    matchedRecord,
    suggestRecord({
      matchedRecord,
      isReferenced: RecordReferences.isReferenced(recordReferences, matchedRecord.record.key),
      contributionsAhead,
      comparableReferences,
    })
  )

/**
 * The plan of `matchedRecords`, every record suggested from what the server
 * holds of it, nothing chosen and nothing edited, the records in plan order
 * beside `recordReferences` and the comparable references of the matched
 * records (`ComparableReferences.of`), the ones every suggestion was
 * measured with; no fresh id drawn yet (`ImportPlan.drawFreshIds`).
 *
 * @param matchedRecords - The import's records, in plan order, each beside
 *   what the server holds of it, and its external references beside the
 *   server records found for their targets (Match)
 * @param recordReferences - The references between the records (`groupPlacedResources`)
 *
 * @remarks
 * Records are suggested in merge order, a step over the plan's one fold
 * (`foldInMergeOrder`: `IncomingRecord.mergeOrder`, then plan order):
 * decoded records first, placeholders after. A record suggested to merge
 * into a server record a record ahead of it is suggested to merge into has
 * its differences measured against that existing record with the
 * contributions ahead applied (`Contributions.withContributionsApplied`), so
 * two suggestions never take one field twice, and a decoded record never
 * leaves a field to a placeholder the write may drop. References compare by
 * what they name (`ComparableReferences`), not by their literal.
 */
const suggestPlan = (
  matchedRecords: MatchedRecords.Type,
  recordReferences: RecordReferences.Type
): ImportPlan.Type => {
  const comparableReferences = ComparableReferences.of(matchedRecords.records)
  /** One record suggested against the contributions ahead of it, beside it contributing by its suggestion. */
  const suggestNext = (
    contributionsAhead: Contributions.Type,
    matchedRecord: MatchedRecord.Type
  ): readonly [PlannedRecord.Type, PlannedRecord.Type] => {
    const planned = planRecord(
      recordReferences,
      comparableReferences,
      contributionsAhead,
      matchedRecord
    )
    return [planned, planned]
  }
  return ImportPlan.make({
    records: foldInMergeOrder(matchedRecords.records, suggestNext),
    recordReferences,
    comparableReferences,
    matchedExternalReferences: matchedRecords.externalReferences,
  })
}

export { suggestPlan }
