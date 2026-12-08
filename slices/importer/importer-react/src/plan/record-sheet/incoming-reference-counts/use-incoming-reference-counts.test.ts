import { RecordChoice } from '@wildflowerhealthio/importer-core/domain'
import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { tyraWire } from '../../plan.test-helpers.ts'
import {
  asRead,
  referrerOf,
  referrersIn,
  reviewOfReferenced,
} from '../record-sheet.test-helpers.ts'
import { incomingReferenceCountsOf } from './use-incoming-reference-counts.ts'

/**
 * Covers what **Referenced by** reads of a record's referrers: how many
 * reference it by their type and each field they do so in, in the order
 * each first comes, and none while nothing references it.
 */

describe('incomingReferenceCountsOf', () => {
  it('counts the referrers by their type and each field they reference in, in the order each first comes', () => {
    const review = asRead()

    expect(
      Option.getOrNull(
        incomingReferenceCountsOf([
          referrerOf(review, 'Rx 1', 'subject'),
          referrerOf(review, 'Weight 0', 'subject'),
          referrerOf(review, 'Rx 2', 'subject', 'requester'),
        ])
      )
    ).toEqual([
      { resourceType: 'MedicationRequest', field: 'subject', records: 2 },
      { resourceType: 'Observation', field: 'subject', records: 1 },
      { resourceType: 'MedicationRequest', field: 'requester', records: 1 },
    ])
  })

  it('reads the records that reference a record, whatever its choice, and is none for a record nothing references', () => {
    const review = reviewOfReferenced(
      'Patient',
      tyraWire(),
      'Tyra',
      RecordChoice.SaveAsNewRecord(),
      2
    )

    expect({
      referenced: Option.getOrNull(incomingReferenceCountsOf(referrersIn(review, 'Tyra'))),
      unreferenced: incomingReferenceCountsOf(referrersIn(review, 'Weight 0')),
    }).toEqual({
      referenced: [{ resourceType: 'Observation', field: 'subject', records: 2 }],
      unreferenced: Option.none(),
    })
  })
})
