import {
  MatchedRecord,
  PlanEntry,
  RecordChoice,
  Suggestion,
} from '@wildflowerhealthio/importer-core/domain'
import { possibleMergesOfRecord } from '@wildflowerhealthio/importer-core/review'
import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  manualInspectionRecordCardDomId,
  recordKeyText,
} from '../manual-inspection-record-card-ids.ts'
import {
  incomingRecordOf,
  needingDecision,
  planOfEntries,
  probableMatch,
  reviewedPlanOf,
  storedOf,
  tyraWire,
} from '../plan.test-helpers.ts'
import * as ManualInspectionRecordsContent from './manual-inspection-records-content.ts'

/**
 * Covers the cards Needs a decision lists: one per record that needs a
 * decision, in plan order, each with its key, possible merges and the DOM
 * id of its entry's index in the plan.
 */

describe('ManualInspectionRecordsContent.of', () => {
  it('gives a card to each record that needs a decision, its DOM id its index in the plan', () => {
    const newObservation = PlanEntry.make(
      MatchedRecord.unmatched(
        incomingRecordOf(
          { resourceType: 'Observation', status: 'final', code: { text: 'Weight' } },
          'Weight'
        )
      ),
      Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch())
    )
    const tyra = needingDecision(incomingRecordOf(tyraWire(), 'Tyra'), [
      probableMatch(storedOf({ ...tyraWire(), id: 's-1' })),
    ])
    const review = reviewedPlanOf(planOfEntries([newObservation, tyra]))

    expect(ManualInspectionRecordsContent.of(review)).toEqual([
      {
        reactKey: recordKeyText(tyra.record.key),
        entry: tyra,
        referrers: 0,
        possibleMerges: possibleMergesOfRecord(review.possibleMerges, tyra.record.key),
        domId: manualInspectionRecordCardDomId(1),
      },
    ])
  })
})
