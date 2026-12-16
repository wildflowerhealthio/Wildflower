import { ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import { literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { Option, Record } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as RecordsWithCandidates from '../../planning/plan-batch/find-on-server/records-with-candidates.ts'
import { groupFileSetRecords } from '../../planning/plan-batch/group-file-set-records.ts'
import {
  exactMatches,
  fuzzyMatches,
  countingMinter,
  storedBrown,
  storedTyra,
  storedTyraUnder,
  tyraA,
} from '../../testing/import-plan.test-helpers.ts'
import * as IncomingRecord from '../records/incoming-record.ts'
import * as RecordWithCandidates from './record-with-candidates.ts'

/**
 * Covers a record with candidates and external reference exact matches: nothing found
 * for either, a record's id if saved as new, a record's identity matches, the
 * resources found exactly by identifier, and the fuzzy matches a suggestion counts.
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

const [tyraRecord] = groupFileSetRecords([tyraA]).records
if (tyraRecord === undefined) throw new Error('Tyra makes a record')

describe('RecordsWithCandidates.nothingFound', () => {
  it('should give every record nothing found, one each in its order', () => {
    // Arrange
    const records = groupFileSetRecords([tyraA]).records

    // Act
    const withCandidates = RecordsWithCandidates.nothingFound(records)

    // Assert
    expect(withCandidates).toEqual([
      {
        record: tyraRecord,
        searchResult: ResourceMatch.NothingFound(),
        serverRecordUnderDerivedId: Option.none(),
        idIfSavedAsNew: IncomingRecord.provisionalIdOf(tyraRecord).id,
      },
    ])
  })
})

describe('RecordWithCandidates.make, the id if saved as new', () => {
  it('should give the provisional id, and draw no id, when nothing sits under the provisional id', () => {
    // Arrange
    const { mintId, calls } = spyingMinter()

    // Act
    const withCandidates = RecordWithCandidates.make(mintId, {
      record: tyraRecord,
      searchResult: exactMatches(storedTyra),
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
      searchResult: ResourceMatch.NothingFound(),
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

/** Tyra's record with `searchResult` and nothing under her derived id. */
const tyraFound = (searchResult: ResourceMatch.SearchResult): RecordWithCandidates.Type =>
  RecordWithCandidates.make(countingMinter(), {
    record: tyraRecord,
    searchResult,
    serverRecordUnderDerivedId: Option.none(),
  })

describe('RecordWithCandidates.identityMatchesOf', () => {
  it('should give the server records found exactly and the one under the derived id, each once, and no fuzzy match', () => {
    // Arrange
    const otherTyra = { ...storedTyra, id: 'p-2' }
    const sameRecordTwice = RecordWithCandidates.make(countingMinter(), {
      record: tyraRecord,
      searchResult: exactMatches(storedTyra),
      serverRecordUnderDerivedId: Option.some(storedTyra),
    })
    const anotherUnderDerivedId = RecordWithCandidates.make(countingMinter(), {
      record: tyraRecord,
      searchResult: exactMatches(storedTyra),
      serverRecordUnderDerivedId: Option.some(otherTyra),
    })
    const fuzzyMatchOnly = tyraFound(fuzzyMatches([storedBrown, 'probable']))

    // Act / Assert
    expect({
      sameRecordTwice:
        RecordWithCandidates.identityMatchesOf(sameRecordTwice).map(literalReferenceOf),
      anotherUnderDerivedId:
        RecordWithCandidates.identityMatchesOf(anotherUnderDerivedId).map(literalReferenceOf),
      fuzzyMatchOnly:
        RecordWithCandidates.identityMatchesOf(fuzzyMatchOnly).map(literalReferenceOf),
    }).toEqual({
      sameRecordTwice: ['Patient/p-1'],
      anotherUnderDerivedId: ['Patient/p-1', 'Patient/p-2'],
      fuzzyMatchOnly: [],
    })
  })
})

describe('RecordWithCandidates.resourcesFoundExactlyByIdentifier', () => {
  it('should give the server records found exactly, in order, and none for fuzzy matches or nothing found', () => {
    // Arrange
    const found = {
      exactly: tyraFound(exactMatches(storedTyra, storedTyraUnder('p-2'))),
      fuzzy: tyraFound(fuzzyMatches([storedBrown, 'probable'])),
      nothing: tyraFound(ResourceMatch.NothingFound()),
    }

    // Act
    const resourcesFound = Record.map(found, (withCandidates) =>
      RecordWithCandidates.resourcesFoundExactlyByIdentifier(withCandidates).map(literalReferenceOf)
    )

    // Assert
    expect(resourcesFound).toEqual({
      exactly: ['Patient/p-1', 'Patient/p-2'],
      fuzzy: [],
      nothing: [],
    })
  })
})

describe('RecordWithCandidates.probableFuzzyMatchesOf', () => {
  it('should give the fuzzy matches graded certain or probable, best first, and no possible one', () => {
    // Arrange
    const withCandidates = tyraFound(
      fuzzyMatches(
        [storedTyraUnder('p-2'), 'certain'],
        [storedTyraUnder('p-3'), 'probable'],
        [storedTyraUnder('p-4'), 'possible']
      )
    )

    // Act
    const probableFuzzyMatches = RecordWithCandidates.probableFuzzyMatchesOf(withCandidates)

    // Assert
    expect(probableFuzzyMatches.map(literalReferenceOf)).toEqual(['Patient/p-2', 'Patient/p-3'])
  })

  it('should give none for exact matches', () => {
    // Arrange
    const withCandidates = tyraFound(exactMatches(storedTyra))

    // Act
    const probableFuzzyMatches = RecordWithCandidates.probableFuzzyMatchesOf(withCandidates)

    // Assert
    expect(probableFuzzyMatches).toEqual([])
  })
})
