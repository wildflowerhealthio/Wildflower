import * as DifferencesMemo from '../../domain/differences/differences-memo.ts'
import type * as MatchedRecord from '../../domain/matches/matched-record.ts'
import * as ImportPlan from '../../domain/plan/import-plan.ts'
import * as PlanEntry from '../../domain/plan/plan-entry.ts'
/**
 * Suggest a plan: every record of an import suggested in merge order, so
 * that two records merging into one existing record never take one field
 * twice.
 *
 * @packageDocumentation
 */
import * as RecordReferences from '../../domain/records/record-references.ts'
import type * as Contributions from '../../merging/contributions.ts'
import { decideInMergeOrder } from '../../merging/walk-in-merge-order.ts'
import type * as MatchedRecords from './match/matched-records.ts'
import { suggestRecord } from './suggest-record.ts'

/**
 * The plan's entry for `matchedRecord`: the matched record and its
 * suggestion, with nothing chosen and nothing edited. Its differences are
 * measured with `contributionsAhead`, the contributions ahead of it, applied.
 */
const suggestedEntryOf = (
  recordReferences: RecordReferences.Type,
  differencesMemo: DifferencesMemo.Type,
  contributionsAhead: Contributions.Type,
  matchedRecord: MatchedRecord.Type
): PlanEntry.Type =>
  PlanEntry.make(
    matchedRecord,
    suggestRecord({
      matchedRecord,
      isReferenced: RecordReferences.isReferenced(recordReferences, matchedRecord.record.key),
      contributionsAhead,
      differencesMemo,
    })
  )

/**
 * The plan of `matchedRecords`. Every record is suggested from what the
 * server holds of it, with nothing chosen and nothing edited. The entries
 * are in plan order, beside the matched external references and
 * `recordReferences`. The plan holds the differences memo of the matched
 * records (`DifferencesMemo.of`), the one every suggestion was measured
 * with.
 *
 * @param matchedRecords - What Match gives: the import's records, in plan
 *   order, each beside what the server holds of it and the id it is written
 *   under if it is saved as new; and the import's external references, each
 *   beside the server records found for its target
 * @param recordReferences - The references between the records
 *   (`groupPlacedResources`)
 *
 * @remarks
 * Records are suggested in merge order (`decideInMergeOrder`:
 * `IncomingRecord.mergeOrder`, then plan order): decoded records first,
 * placeholders after. Several records can be suggested to merge into one
 * server record. Each of them has its differences measured against that
 * record with the contributions ahead of it applied
 * (`Contributions.withContributionsApplied`). So two suggestions never take
 * one field twice, and a decoded record never leaves a field to a
 * placeholder the write may drop. References compare by what they name
 * (`ComparableReferences`), not by their literal. The plan holds the memo
 * its suggestions filled, so its first possible merges read the differences
 * Suggest found.
 */
const suggestPlan = (
  matchedRecords: MatchedRecords.Type,
  recordReferences: RecordReferences.Type
): ImportPlan.Type => {
  const differencesMemo = DifferencesMemo.of(matchedRecords.records)
  /** The entry made for the next record in merge order, suggested with the contributions ahead of it. */
  const suggestNext = (
    contributionsAhead: Contributions.Type,
    matchedRecord: MatchedRecord.Type
  ): PlanEntry.Type =>
    suggestedEntryOf(recordReferences, differencesMemo, contributionsAhead, matchedRecord)
  return ImportPlan.make({
    entries: decideInMergeOrder(matchedRecords.records, suggestNext),
    recordReferences,
    differencesMemo,
    matchedExternalReferences: matchedRecords.externalReferences,
  })
}

export { suggestPlan }
