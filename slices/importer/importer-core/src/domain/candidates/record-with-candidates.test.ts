import { DetachedResource } from '@wildflowerhealthio/fhir-r4-adoption'
import { LogicalReference, literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { groupPlacedResources, RecordsWithCandidates } from '../../planning/index.ts'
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
import * as ExternalReferenceCandidates from './external-reference-candidates.ts'
import * as RecordWithCandidates from './record-with-candidates.ts'

/**
 * Covers a record with candidates and external reference candidates: nothing found
 * for either, a record's id if saved as new, a record's server copies, the
 * look-alikes a suggestion counts, and each external reference's server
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

describe('RecordsWithCandidates.nothingFound', () => {
  it('should give every record and every external reference nothing found, one each in their order', () => {
    // Arrange
    const records = groupPlacedResources([tyraA]).records

    // Act
    const withCandidates = RecordsWithCandidates.nothingFound(records, [TYRA_REFERENCE])

    // Assert
    expect(withCandidates).toEqual({
      records: [
        {
          record: tyraRecord,
          candidates: [],
          serverRecordUnderDerivedId: Option.none(),
          idIfSavedAsNew: IncomingRecord.provisionalIdOf(tyraRecord).id,
        },
      ],
      externalReferences: ExternalReferenceCandidates.fromEntries([[TYRA_REFERENCE, []]]),
    })
  })
})

describe('RecordWithCandidates.make, the id if saved as new', () => {
  it('should give the provisional id, and draw no id, when nothing sits under the provisional id', () => {
    // Arrange
    const { mintId, calls } = spyingMinter()

    // Act
    const withCandidates = RecordWithCandidates.make(mintId, {
      record: tyraRecord,
      candidates: [candidate(storedTyra, 'certain', 'identifier')],
      serverRecordUnderDerivedId: Option.none(),
    })

    // Assert
    expect({ idIfSavedAsNew: withCandidates.idIfSavedAsNew, calls: calls() }).toEqual({
      idIfSavedAsNew: IncomingRecord.provisionalIdOf(tyraRecord).id,
      calls: 0,
    })
  })

  it('should give one drawn id when a server record sits under the provisional id', () => {
    // Arrange
    const { mintId, calls } = spyingMinter()

    // Act
    const withCandidates = RecordWithCandidates.make(mintId, {
      record: tyraRecord,
      candidates: [],
      serverRecordUnderDerivedId: Option.some(storedTyra),
    })

    // Assert
    expect({ idIfSavedAsNew: withCandidates.idIfSavedAsNew, calls: calls() }).toEqual({
      idIfSavedAsNew: 'drawn-1',
      calls: 1,
    })
  })

  it('should give a record with nothing found its provisional id', () => {
    // Arrange / Act
    const withCandidates = RecordWithCandidates.nothingFound(tyraRecord)

    // Assert
    expect(withCandidates.idIfSavedAsNew).toBe(IncomingRecord.provisionalIdOf(tyraRecord).id)
  })
})

describe('RecordWithCandidates.serverCopiesOf', () => {
  it('should give the server records found by identifier and the one under the derived id, each once, and no look-alike', () => {
    // Arrange
    const otherTyra = { ...storedTyra, id: 'p-2' }
    const withCandidates = RecordWithCandidates.make(countingMinter(), {
      record: tyraRecord,
      candidates: [
        candidate(storedTyra, 'certain', 'identifier'),
        candidate(storedBrown, 'probable', 'name'),
      ],
      serverRecordUnderDerivedId: Option.some(storedTyra),
    })
    const withAnother = RecordWithCandidates.make(countingMinter(), {
      record: tyraRecord,
      candidates: [candidate(storedTyra, 'certain', 'identifier')],
      serverRecordUnderDerivedId: Option.some(otherTyra),
    })

    // Act / Assert
    expect({
      sameRecordTwice: RecordWithCandidates.serverCopiesOf(withCandidates).map(literalReferenceOf),
      anotherUnderDerivedId:
        RecordWithCandidates.serverCopiesOf(withAnother).map(literalReferenceOf),
    }).toEqual({
      sameRecordTwice: ['Patient/p-1'],
      anotherUnderDerivedId: ['Patient/p-1', 'Patient/p-2'],
    })
  })
})

describe('ExternalReferenceCandidates.serverCopiesOfEach', () => {
  it('should give each external reference beside the server records found for it by identifier, and no look-alike', () => {
    // Arrange
    const externalReferenceCandidates = ExternalReferenceCandidates.fromEntries([
      [
        TYRA_REFERENCE,
        [
          candidate(storedTyra, 'certain', 'identifier'),
          candidate(storedBrown, 'probable', 'name'),
        ],
      ],
    ])

    // Act
    const serverCopiesOfEach = ExternalReferenceCandidates.serverCopiesOfEach(
      externalReferenceCandidates
    )

    // Assert
    expect(
      serverCopiesOfEach.map(([externalReference, serverCopies]) => [
        externalReference,
        serverCopies.map(literalReferenceOf),
      ])
    ).toEqual([[TYRA_REFERENCE, ['Patient/p-1']]])
  })
})

describe('RecordWithCandidates.probableLookAlikesOf', () => {
  it('should give the server records found by name graded certain or probable, best first, and neither one found by identifier nor a possible one', () => {
    // Arrange
    const withCandidates = RecordWithCandidates.make(countingMinter(), {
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
    const lookAlikes = RecordWithCandidates.probableLookAlikesOf(withCandidates)

    // Assert
    expect(lookAlikes.map(literalReferenceOf)).toEqual(['Patient/p-2', 'Patient/p-3'])
  })
})
