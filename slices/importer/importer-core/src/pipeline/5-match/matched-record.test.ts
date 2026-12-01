import { DetachedResource } from '@wildflowerhealthio/fhir-r4-adoption'
import { LogicalReference, literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { groupPlacedResources } from '../4-group/group-placed-resources.ts'
import {
  candidate,
  detached,
  storedBrown,
  storedTyra,
  storedTyraUnder,
  tyraA,
  tyraWire,
} from '../plan/import-plan.test-helpers.ts'
import * as MatchedExternalReference from './matched-external-reference.ts'
import * as MatchedRecord from './matched-record.ts'
import * as MatchedRecords from './matched-records.ts'

/**
 * Covers a matched record and a matched external reference: nothing found
 * for either, a record's server copies, the look-alikes a suggestion counts,
 * and an external reference's server copies.
 */

const [tyraRecord] = groupPlacedResources([tyraA]).records
if (tyraRecord === undefined) throw new Error('Tyra makes a record')

const TYRA_REFERENCE = LogicalReference.make(
  'Patient',
  Option.getOrThrow(DetachedResource.keyIdentifierOf(detached(tyraWire('tyra'))))
)

describe('MatchedRecords.unmatched', () => {
  it('should give every record and every external reference nothing found, one each in their order', () => {
    // Arrange
    const records = groupPlacedResources([tyraA]).records

    // Act
    const matched = MatchedRecords.unmatched(records, [TYRA_REFERENCE])

    // Assert
    expect(matched).toEqual({
      records: [{ record: tyraRecord, candidates: [], serverRecordUnderDerivedId: Option.none() }],
      externalReferences: [{ externalReference: TYRA_REFERENCE, candidates: [] }],
    })
  })
})

describe('MatchedRecord.serverCopiesOf', () => {
  it('should give the server records found by identifier and the one under the derived id, each once, and no look-alike', () => {
    // Arrange
    const otherTyra = { ...storedTyra, id: 'p-2' }
    const matched = MatchedRecord.make({
      record: tyraRecord,
      candidates: [
        candidate(storedTyra, 'certain', 'identifier'),
        candidate(storedBrown, 'probable', 'name'),
      ],
      serverRecordUnderDerivedId: Option.some(storedTyra),
    })
    const withAnother = MatchedRecord.make({
      record: tyraRecord,
      candidates: [candidate(storedTyra, 'certain', 'identifier')],
      serverRecordUnderDerivedId: Option.some(otherTyra),
    })

    // Act / Assert
    expect({
      sameRecordTwice: MatchedRecord.serverCopiesOf(matched).map(literalReferenceOf),
      anotherUnderDerivedId: MatchedRecord.serverCopiesOf(withAnother).map(literalReferenceOf),
    }).toEqual({
      sameRecordTwice: ['Patient/p-1'],
      anotherUnderDerivedId: ['Patient/p-1', 'Patient/p-2'],
    })
  })
})

describe('MatchedExternalReference.serverCopiesOf', () => {
  it('should give the server records found by identifier for an external reference, and no look-alike', () => {
    // Arrange
    const matched: MatchedExternalReference.Type = {
      externalReference: TYRA_REFERENCE,
      candidates: [
        candidate(storedTyra, 'certain', 'identifier'),
        candidate(storedBrown, 'probable', 'name'),
      ],
    }

    // Act
    const serverCopies = MatchedExternalReference.serverCopiesOf(matched)

    // Assert
    expect(serverCopies.map(literalReferenceOf)).toEqual(['Patient/p-1'])
  })
})

describe('MatchedRecord.probableLookAlikesOf', () => {
  it('should give the server records found by name graded certain or probable, best first, and neither one found by identifier nor a possible one', () => {
    // Arrange
    const matched = MatchedRecord.make({
      record: tyraRecord,
      candidates: [
        candidate(storedTyra, 'certain', 'identifier'),
        candidate(storedTyraUnder('p-2'), 'certain', 'name'),
        candidate(storedTyraUnder('p-3'), 'probable', 'name'),
        candidate(storedTyraUnder('p-4'), 'possible', 'name'),
      ],
      serverRecordUnderDerivedId: Option.none(),
    })

    // Act
    const lookAlikes = MatchedRecord.probableLookAlikesOf(matched)

    // Assert
    expect(lookAlikes.map(literalReferenceOf)).toEqual(['Patient/p-2', 'Patient/p-3'])
  })
})
