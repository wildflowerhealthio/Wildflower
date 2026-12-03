import { DetachedResource } from '@wildflowerhealthio/fhir-r4-adoption'
import { LogicalReference, literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { groupPlacedResources } from '../../planning/plan-batch/group-placed-resources.ts'
import * as MatchedRecords from '../../planning/plan-batch/match/matched-records.ts'
import {
  candidate,
  countingMinter,
  detached,
  storedBrown,
  storedTyra,
  storedTyraUnder,
  tyraA,
  tyraWire,
} from '../../testing/import-plan.test-helpers.ts'
import * as IncomingRecord from '../records/incoming-record.ts'
import * as MatchedExternalReference from './matched-external-reference.ts'
import * as MatchedRecord from './matched-record.ts'

/**
 * Covers a matched record and a matched external reference: nothing found
 * for either, a record's id if saved as new, a record's server copies, the
 * look-alikes a suggestion counts, and an external reference's server
 * copies.
 */

/** A minter that draws `drawn-1`, `drawn-2`, … and counts its calls in `calls`. */
const spyingMinter = (): { readonly mintId: () => string; readonly calls: () => number } => {
  let calls = 0
  return {
    mintId: () => {
      calls += 1
      return `drawn-${calls}`
    },
    calls: () => calls,
  }
}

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
      records: [
        {
          record: tyraRecord,
          candidates: [],
          serverRecordUnderDerivedId: Option.none(),
          idIfSavedAsNew: IncomingRecord.provisionalIdOf(tyraRecord).id,
        },
      ],
      externalReferences: [{ externalReference: TYRA_REFERENCE, candidates: [] }],
    })
  })
})

describe('MatchedRecord.make, the id if saved as new', () => {
  it('should give the provisional id, and draw no id, when nothing sits under the provisional id', () => {
    // Arrange
    const { mintId, calls } = spyingMinter()

    // Act
    const matched = MatchedRecord.make(mintId, {
      record: tyraRecord,
      candidates: [candidate(storedTyra, 'certain', 'identifier')],
      serverRecordUnderDerivedId: Option.none(),
    })

    // Assert
    expect({ idIfSavedAsNew: matched.idIfSavedAsNew, calls: calls() }).toEqual({
      idIfSavedAsNew: IncomingRecord.provisionalIdOf(tyraRecord).id,
      calls: 0,
    })
  })

  it('should give one drawn id when a server record sits under the provisional id', () => {
    // Arrange
    const { mintId, calls } = spyingMinter()

    // Act
    const matched = MatchedRecord.make(mintId, {
      record: tyraRecord,
      candidates: [],
      serverRecordUnderDerivedId: Option.some(storedTyra),
    })

    // Assert
    expect({ idIfSavedAsNew: matched.idIfSavedAsNew, calls: calls() }).toEqual({
      idIfSavedAsNew: 'drawn-1',
      calls: 1,
    })
  })

  it('should give a record with nothing found its provisional id', () => {
    // Arrange / Act
    const matched = MatchedRecord.unmatched(tyraRecord)

    // Assert
    expect(matched.idIfSavedAsNew).toBe(IncomingRecord.provisionalIdOf(tyraRecord).id)
  })
})

describe('MatchedRecord.serverCopiesOf', () => {
  it('should give the server records found by identifier and the one under the derived id, each once, and no look-alike', () => {
    // Arrange
    const otherTyra = { ...storedTyra, id: 'p-2' }
    const matched = MatchedRecord.make(countingMinter(), {
      record: tyraRecord,
      candidates: [
        candidate(storedTyra, 'certain', 'identifier'),
        candidate(storedBrown, 'probable', 'name'),
      ],
      serverRecordUnderDerivedId: Option.some(storedTyra),
    })
    const withAnother = MatchedRecord.make(countingMinter(), {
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
    const matched = MatchedRecord.make(countingMinter(), {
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
