/**
 * Suggest a plan: every record of an import suggested in merge order, so
 * that two records merging into one kept record never take one field twice.
 *
 * @packageDocumentation
 */
import { Array as Arr, type HashMap, Order } from 'effect'

import * as IncomingRecord from '../4-group/incoming-record.ts'
import type * as RecordKey from '../4-group/record-key.ts'
import * as RecordReferences from '../4-group/record-references.ts'
import type * as MatchedRecord from '../5-match/matched-record.ts'
import type * as MatchedRecords from '../5-match/matched-records.ts'
import * as ComparableReferences from '../merging/differences-of/comparable-references.ts'
import * as KeptRecords from '../merging/kept-records.ts'
import * as ImportPlan from '../plan/import-plan.ts'
import * as PlannedRecord from '../plan/planned-record.ts'
import { suggestRecord } from './suggest-record.ts'

/**
 * One record of the plan: the matched record and its suggestion, its
 * differences measured against the kept records as the records ahead of it
 * merged into them (`mergedSoFar`), nothing chosen and nothing edited.
 */
const planRecord = (
  recordReferences: RecordReferences.Type,
  comparableReferences: ComparableReferences.Type,
  mergedSoFar: KeptRecords.Type,
  matchedRecord: MatchedRecord.Type
): PlannedRecord.Type =>
  PlannedRecord.make(
    matchedRecord,
    suggestRecord({
      matchedRecord,
      isReferenced: RecordReferences.isReferenced(recordReferences, matchedRecord.record.key),
      mergedSoFar,
      comparableReferences,
    })
  )

/** A record beside its position in plan order. */
interface PlacedInPlan<A> {
  readonly position: number
  readonly value: A
}

/** In plan order: by position. */
const byPosition = Order.mapInput(Order.number, ({ position }: PlacedInPlan<unknown>) => position)

/**
 * The plan of `matchedRecords`, every record suggested from what the server
 * holds of it, nothing chosen and nothing edited, the records in plan order
 * beside `recordReferences`.
 *
 * @param matchedRecords - The import's records, in plan order, each beside
 *   what the server holds of it, and its external references beside the
 *   server records found for their targets (Match)
 * @param recordReferences - The references between the records (`groupPlacedResources`)
 * @param freshIds - The fresh id of each record a server record sits under
 *   its derived id, by its key (`ImportPlan.drawFreshIds`), which the plan
 *   holds
 *
 * @remarks
 * Records are suggested in merge order (`IncomingRecord.inMergeOrder`:
 * `IncomingRecord.mergeOrder`, then plan order): decoded records first,
 * placeholders after. A record suggested to merge into a server record a record ahead of
 * it is suggested to merge into has its differences measured against that
 * kept record as the earlier merge leaves it (`KeptRecords.asMergedIn`), so two
 * suggestions never take one field twice, and a decoded record never leaves
 * a field to a placeholder the write may drop. References compare by
 * what they name (`ComparableReferences`), not by their literal.
 */
const suggestPlan = (
  matchedRecords: MatchedRecords.Type,
  recordReferences: RecordReferences.Type,
  freshIds: HashMap.HashMap<RecordKey.Type, string>
): ImportPlan.Type => {
  const comparableReferences = ComparableReferences.of(matchedRecords.records)
  const inMergeOrder = IncomingRecord.inMergeOrder(
    Arr.map(matchedRecords.records, (value, position): PlacedInPlan<MatchedRecord.Type> => ({
      position,
      value,
    })),
    ({ value }) => value.record
  )
  /** The next record suggested against the merges suggested so far, and those merges with its own. */
  const suggestNext = (
    mergedSoFar: KeptRecords.Type,
    { position, value: matchedRecord }: PlacedInPlan<MatchedRecord.Type>
  ): [KeptRecords.Type, PlacedInPlan<PlannedRecord.Type>] => {
    const planned = planRecord(recordReferences, comparableReferences, mergedSoFar, matchedRecord)
    return [
      KeptRecords.withRecordChoice(mergedSoFar, KeptRecords.asReviewed(planned)),
      { position, value: planned },
    ]
  }
  const [, planned] = Arr.mapAccum(inMergeOrder, KeptRecords.empty, suggestNext)
  return ImportPlan.make({
    records: Arr.map(Arr.sort(planned, byPosition), ({ value }) => value),
    recordReferences,
    comparableReferences,
    matchedExternalReferences: matchedRecords.externalReferences,
    freshIds,
  })
}

export { suggestPlan }
