import { MatchBasis, ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import { type FhirResourceWithId, literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { groupFileSetRecords } from '../../planning/plan-batch/group-file-set-records.ts'
import {
  exactMatches,
  fuzzyMatches,
  countingMinter,
  storedBrown,
  storedTyra,
  storedTyraUnder,
  tyraA,
  recordWithCandidatesGraded,
} from '../../testing/import-plan.test-helpers.ts'
import * as IncomingRecord from '../records/incoming-record.ts'
import * as RecordWithCandidates from './record-with-candidates.ts'

/**
 * Covers a record with candidates: a record's id if saved as new, and its
 * certain match.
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
    const withCandidates = recordWithCandidatesGraded(mintId, {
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
    const withCandidates = recordWithCandidatesGraded(mintId, {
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
  recordWithCandidatesGraded(countingMinter(), {
    record: tyraRecord,
    searchResult,
    serverRecordUnderDerivedId: Option.none(),
  })

describe('RecordWithCandidates.certainMatchOf', () => {
  /** `resource` as the only stored resource that answers to a query's identifiers, which the matcher grades `certain`. */
  const certainMatch = (resource: FhirResourceWithId): ResourceMatch.GradedMatch => ({
    resource,
    basis: MatchBasis.ByIdentifier({
      held: 'carried',
      recordsWithIdentifier: 1,
      nameAgreement: Option.none(),
      toldApartBy: Option.none(),
    }),
  })
  const certainMatchLiteralOf = (
    matches: readonly ResourceMatch.GradedMatch[]
  ): Option.Option<string> =>
    Option.map(RecordWithCandidates.certainMatchOf({ matches }), literalReferenceOf)

  it('should give the one match graded certain, whatever else matches', () => {
    // Arrange
    const matches = [
      certainMatch(storedTyra),
      ...tyraFound(fuzzyMatches([storedBrown, 'probable'])).matches,
    ]

    // Act
    const certain = certainMatchLiteralOf(matches)

    // Assert
    expect(certain).toEqual(Option.some('Patient/p-1'))
  })

  it('should give none when no match is graded certain', () => {
    // Arrange
    const { matches } = tyraFound(fuzzyMatches([storedBrown, 'probable']))

    // Act
    const certain = certainMatchLiteralOf(matches)

    // Assert
    expect(certain).toEqual(Option.none())
  })

  it('should give none when two matches are graded certain, so neither is merged into unasked', () => {
    // Arrange
    const matches = [certainMatch(storedTyra), certainMatch(storedTyraUnder('p-2'))]

    // Act
    const certain = certainMatchLiteralOf(matches)

    // Assert
    expect(certain).toEqual(Option.none())
  })
})
