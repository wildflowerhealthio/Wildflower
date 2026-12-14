import {
  IncomingResource,
  RecordWithCandidates,
  PlanEntry,
  RecordChoice,
  Suggestion,
} from '@wildflowerhealthio/importer-core/domain'
import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  automaticChoiceRowsOf,
  incomingRecordOf,
  newObservationOf,
  planOfEntries,
  reviewedPlanOf,
  tyraWire,
} from '../../plan.test-helpers.ts'
import * as AutomaticChoiceRecordRows from './automatic-choice-record-rows.ts'

describe('AutomaticChoiceRecordRows.rowFromResolved', () => {
  it('gives a person’s row a reason line that names its file, and another record’s row one that does not', () => {
    const newTyra = PlanEntry.make(
      RecordWithCandidates.nothingFound(incomingRecordOf(tyraWire(), 'Tyra')),
      Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch())
    )

    const rows = automaticChoiceRowsOf(
      reviewedPlanOf(planOfEntries([newTyra, newObservationOf(0)]))
    )

    expect(
      rows.map((row) => [
        IncomingResource.resourceTypeOf(row),
        AutomaticChoiceRecordRows.isPerson(row),
        row.reasonLine.startsWith('a.har · '),
      ])
    ).toEqual([
      ['Patient', true, true],
      ['Observation', false, false],
    ])
  })
})
