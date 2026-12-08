/**
 * Needs a decision cards: one card per record of the plan that needs a
 * decision, in plan order, with what each card is given.
 *
 * @packageDocumentation
 */
import { PlanEntry, RecordReferences } from '@wildflowerhealthio/importer-core/domain'
import {
  type PossibleMerge,
  possibleMergesOfRecord,
  type Review,
} from '@wildflowerhealthio/importer-core/review'

import {
  manualInspectionRecordCardDomId,
  recordKeyText,
} from '../manual-inspection-record-card-ids.ts'

/** One card of the list: its React key, its record's entry, how many records reference it, its possible merges and its DOM id. */
interface Card {
  /** Its record's key as text (`recordKeyText`), which no other card shares. */
  readonly reactKey: string
  readonly entry: PlanEntry.Type
  /** How many records of the import reference it (`RecordReferences.referrersOf`). */
  readonly referrers: number
  readonly possibleMerges: readonly PossibleMerge[]
  /** Its entry's index in the plan, which a choice never changes, as a DOM id (`manualInspectionRecordCardDomId`), which the import bar finds it by. */
  readonly domId: string
}

/**
 * A card for each record of `review`'s plan that needs a decision
 * (`PlanEntry.needsDecision`, read off its suggestion, so a decided record
 * stays listed), in plan order.
 */
const of = (review: Review): readonly Card[] =>
  review.plan.entries.flatMap((entry, index): readonly Card[] => {
    const { key } = entry.record
    return PlanEntry.needsDecision(entry)
      ? [
          {
            reactKey: recordKeyText(key),
            entry,
            referrers: RecordReferences.referrersOf(review.plan.recordReferences, key).length,
            possibleMerges: possibleMergesOfRecord(review.possibleMerges, key),
            domId: manualInspectionRecordCardDomId(index),
          },
        ]
      : []
  })

export { of }
