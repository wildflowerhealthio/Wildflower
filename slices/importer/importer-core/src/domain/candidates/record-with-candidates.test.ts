import { MatchBasis, ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import { literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { Option, Record } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { groupFileSetRecords } from '../../planning/plan-batch/group-file-set-records.ts'
import {
  exactMatches,
  fuzzyMatches,
  countingMinter,
  stored,
  storedBrown,
  storedTyra,
  storedTyraUnder,
  tyraA,
  tyraWire,
  SOURCE,
  incomingRecordOfFileSetRecords,
  fileSetRecordOf,
  detached,
  PATIENT_MATCHED_TO_NONE,
} from '../../testing/import-plan.test-helpers.ts'
import * as IncomingRecord from '../records/incoming-record.ts'
import * as RecordWithCandidates from './record-with-candidates.ts'

/**
 * Covers a record with candidates: a record's id if saved as new, its identity
 * matches, the resources found exactly by identifier, and the fuzzy matches a
 * suggestion counts.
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
  it('should give the fuzzy matches graded probable, in the order found, and no possible one', () => {
    // Arrange
    const withCandidates = tyraFound(
      fuzzyMatches(
        [storedTyraUnder('p-2'), 'probable'],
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

describe('RecordWithCandidates, its matches graded', () => {
  /** Tyra's record with `parts` found for it, as the literal and grade of each graded identity match, its certain one, and every graded match. */
  const gradedFor = (
    parts: Pick<RecordWithCandidates.Parts, 'searchResult' | 'serverRecordUnderDerivedId'>
  ): unknown => {
    const withCandidates = RecordWithCandidates.make(countingMinter(), {
      record: tyraRecord,
      ...parts,
    })
    const literalAndGradeOf = (gradedMatch: ResourceMatch.GradedMatch): string =>
      `${literalReferenceOf(gradedMatch.resource)} ${ResourceMatch.gradeOf(gradedMatch)}`
    return {
      identityMatches: withCandidates.gradedIdentityMatches.map(literalAndGradeOf),
      certain: Option.map(
        RecordWithCandidates.certainIdentityMatchOf(withCandidates),
        literalReferenceOf
      ),
      all: RecordWithCandidates.gradedMatchesOf(withCandidates).map(literalAndGradeOf),
    }
  }
  const bornAnotherDay = stored({ ...tyraWire('tyra', { birthDate: '1950-06-07' }), id: 'p-1' })

  it('should grade the one identity match certain, found by identifier or under the derived id', () => {
    // Act
    const graded = [
      gradedFor({
        searchResult: exactMatches(storedTyraUnder('p-1')),
        serverRecordUnderDerivedId: Option.none(),
      }),
      gradedFor({
        searchResult: ResourceMatch.NothingFound(),
        serverRecordUnderDerivedId: Option.some(storedTyraUnder('p-1')),
      }),
    ]

    // Assert
    const oneCertain = {
      identityMatches: ['Patient/p-1 certain'],
      certain: Option.some('Patient/p-1'),
      all: ['Patient/p-1 certain'],
    }
    expect(graded).toEqual([oneCertain, oneCertain])
  })

  it('should grade each of several identity matches probable, one found by identifier and one under the derived id among them, and give no certain one', () => {
    // Act
    const graded = gradedFor({
      searchResult: exactMatches(storedTyraUnder('p-1')),
      serverRecordUnderDerivedId: Option.some(storedTyraUnder('p-2')),
    })

    // Assert
    expect(graded).toEqual({
      identityMatches: ['Patient/p-1 probable', 'Patient/p-2 probable'],
      certain: Option.none(),
      all: ['Patient/p-1 probable', 'Patient/p-2 probable'],
    })
  })

  it('should grade an identity match born another day possible, found by identifier or under the derived id, and give no certain one', () => {
    // Act
    const graded = [
      gradedFor({
        searchResult: exactMatches(bornAnotherDay),
        serverRecordUnderDerivedId: Option.none(),
      }),
      gradedFor({
        searchResult: ResourceMatch.NothingFound(),
        serverRecordUnderDerivedId: Option.some(bornAnotherDay),
      }),
    ]

    // Assert
    const onePossible = {
      identityMatches: ['Patient/p-1 possible'],
      certain: Option.none(),
      all: ['Patient/p-1 possible'],
    }
    expect(graded).toEqual([onePossible, onePossible])
  })

  it('should grade its identity matches again knowing its patient, and give no certain one for a record of another patient', () => {
    // Arrange
    const weightWire = {
      resourceType: 'Observation',
      identifier: [{ system: SOURCE, value: 'weight' }],
      status: 'final',
      code: { text: 'Weight' },
    }
    const found = RecordWithCandidates.make(countingMinter(), {
      record: incomingRecordOfFileSetRecords([
        fileSetRecordOf(
          detached({ ...weightWire, subject: { reference: 'Patient/tyra' } }),
          'weight'
        ),
      ]),
      searchResult: exactMatches(
        stored({ ...weightWire, id: 'o-1', subject: { reference: 'Patient/stranger' } })
      ),
      serverRecordUnderDerivedId: Option.none(),
    })

    // Act
    const knowingPatient = RecordWithCandidates.withIdentityMatchesGraded(
      found,
      Option.some(PATIENT_MATCHED_TO_NONE)
    )

    // Assert
    const toldApartByOf = (
      withCandidates: RecordWithCandidates.Type
    ): readonly Option.Option<MatchBasis.ToldApartBy>[] =>
      withCandidates.gradedIdentityMatches.map(({ basis }) => MatchBasis.toldApartByOf(basis))
    expect({
      knowingNothing: toldApartByOf(found),
      knowingPatient: toldApartByOf(knowingPatient),
      certain: RecordWithCandidates.certainIdentityMatchOf(knowingPatient),
    }).toEqual({
      knowingNothing: [Option.none()],
      knowingPatient: [Option.some('patient')],
      certain: Option.none(),
    })
  })

  it('should give fuzzy matches at the grade the search gave them, and no identity match', () => {
    // Act
    const graded = gradedFor({
      searchResult: fuzzyMatches([storedTyraUnder('p-1'), 'probable'], [storedBrown, 'possible']),
      serverRecordUnderDerivedId: Option.none(),
    })

    // Assert
    expect(graded).toEqual({
      identityMatches: [],
      certain: Option.none(),
      all: ['Patient/p-1 probable', `${literalReferenceOf(storedBrown)} possible`],
    })
  })
})
