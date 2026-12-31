import type { ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import { MatchBasis } from '@wildflowerhealthio/fhir-r4/clients'
import { type FhirResourceWithId, literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { groupFileSetRecords } from '../../planning/plan-batch/group-file-set-records.ts'
import {
  fuzzyMatches,
  storedBrown,
  storedTyra,
  storedTyraUnder,
  tyraA,
  recordWithMatches,
} from '../../testing/import-plan.test-helpers.ts'
import * as RecordWithMatches from './record-with-matches.ts'

/** Covers a record with matches: a record with none, and its certain match. */

const [tyraRecord] = groupFileSetRecords([tyraA]).records
if (tyraRecord === undefined) throw new Error('Tyra makes a record')

describe('RecordWithMatches.unmatched', () => {
  it('should hold the record beside no match', () => {
    // Arrange / Act
    const unmatched = RecordWithMatches.unmatched(tyraRecord)

    // Assert
    expect({
      record: unmatched.record,
      matches: unmatched.matches,
      matchesWithIncomingRecords: unmatched.matchesWithIncomingRecords,
    }).toEqual({ record: tyraRecord, matches: [], matchesWithIncomingRecords: [] })
  })
})

/** Tyra's record with `searchResult` and nothing under her derived id. */
const tyraFound = (searchResult: ResourceMatch.SearchResult): RecordWithMatches.Type =>
  recordWithMatches({
    record: tyraRecord,
    searchResult,
    serverRecordUnderDerivedId: Option.none(),
  })

describe('RecordWithMatches.certainMatchOf', () => {
  /** `resource` as the only stored resource that answers to a query's identifiers, which the matcher grades `certain`. */
  const certainMatch = (resource: FhirResourceWithId): ResourceMatch.Type => ({
    resource,
    basis: MatchBasis.ByIdentifier({
      recordsWithIdentifier: 1,
      nameAgreement: Option.none(),
      evidenceOfDifferentEntities: Option.none(),
      gradeOfPatientMatch: Option.none(),
    }),
  })
  const certainMatchLiteralOf = (matches: readonly ResourceMatch.Type[]): Option.Option<string> =>
    Option.map(
      RecordWithMatches.certainMatchOf(
        RecordWithMatches.make({ record: tyraRecord, matches, matchesWithIncomingRecords: [] })
      ),
      literalReferenceOf
    )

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
