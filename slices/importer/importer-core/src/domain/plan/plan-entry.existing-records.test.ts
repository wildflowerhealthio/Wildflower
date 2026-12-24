import { MatchBasis, MatchGrade, ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import { type FhirResourceWithId, literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array as Arr, FastCheck as fc, Match, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  exactMatches,
  fuzzyMatches,
  storedTyraUnder,
  countingMinter,
  tyraWithCandidatesArbitrary,
  tyraRecord,
} from '../../testing/import-plan.test-helpers.ts'
import type * as ExistingRecord from '../candidates/existing-record.ts'
import * as RecordWithCandidates from '../candidates/record-with-candidates.ts'
import * as PlanEntry from './plan-entry.ts'
import * as RecordChoice from './record-choice.ts'
import * as Suggestion from './suggestion.ts'

/**
 * Covers the existing records an entry's record could merge into: what its
 * search found, the record under its derived id and the reviewer's choice,
 * each stored resource once.
 */

/** Tyra's record with `searchResult` and `serverRecordUnderDerivedId`. */
const tyraWithCandidates = (
  searchResult: ResourceMatch.SearchResult,
  serverRecordUnderDerivedId: Option.Option<FhirResourceWithId>
): RecordWithCandidates.Type =>
  RecordWithCandidates.make(countingMinter(), {
    record: tyraRecord,
    searchResult,
    serverRecordUnderDerivedId,
  })

/** The entry of `withCandidates`, saved as new by its suggestion, and the reviewer's `chosen` choice if any. */
const tyraEntry = (
  withCandidates: RecordWithCandidates.Type,
  chosen: Option.Option<RecordChoice.Type> = Option.none()
): PlanEntry.Type => {
  const entry = PlanEntry.make(
    withCandidates,
    Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch())
  )
  return Option.match(chosen, {
    onNone: () => entry,
    onSome: (choice) => PlanEntry.withChoice(entry, choice),
  })
}

/** An existing record as its stored resource's literal and how the plan knows of it, for a whole-value assertion. */
const summaryOf = ({ resource, knownBy }: ExistingRecord.Type): unknown => ({
  resource: literalReferenceOf(resource),
  knownBy: Match.value(knownBy).pipe(
    Match.tagsExhaustive({
      Matched: ({ basis }) =>
        basis._tag === 'ByIdentifier' && basis.held === 'under derived id'
          ? 'under derived id'
          : `${MatchBasis.gradeOf(basis)} match`,
      ChosenByReviewer: () => 'chosen',
    })
  ),
})

/** Merge into `existing`, taking no field. */
const mergeInto = (existing: FhirResourceWithId): Option.Option<RecordChoice.Type> =>
  Option.some(RecordChoice.mergeTakingNoField(existing))

describe('PlanEntry.existingRecordsOf', () => {
  it.each([
    {
      found: 'exact matches',
      searchResult: exactMatches(storedTyraUnder('p-1'), storedTyraUnder('p-2')),
      expectedFound: [
        { resource: 'Patient/p-1', knownBy: 'probable match' },
        { resource: 'Patient/p-2', knownBy: 'probable match' },
      ],
    },
    {
      found: 'fuzzy matches',
      searchResult: fuzzyMatches(
        [storedTyraUnder('p-1'), 'probable'],
        [storedTyraUnder('p-2'), 'possible']
      ),
      expectedFound: [
        { resource: 'Patient/p-1', knownBy: 'probable match' },
        { resource: 'Patient/p-2', knownBy: 'possible match' },
      ],
    },
  ])(
    'should list the $found, then the record under the derived id, then the reviewer’s choice nothing else lists',
    ({ searchResult, expectedFound }) => {
      // Arrange
      const withCandidates = tyraWithCandidates(searchResult, Option.some(storedTyraUnder('p-3')))

      // Act
      const existingRecords = PlanEntry.existingRecordsOf(
        tyraEntry(withCandidates, mergeInto(storedTyraUnder('p-4')))
      )

      // Assert
      expect(existingRecords.map(summaryOf)).toEqual([
        ...expectedFound,
        { resource: 'Patient/p-3', knownBy: 'under derived id' },
        { resource: 'Patient/p-4', knownBy: 'chosen' },
      ])
    }
  )

  it('should grade a lone exact match certain', () => {
    // Arrange
    const withCandidates = tyraWithCandidates(exactMatches(storedTyraUnder('p-1')), Option.none())

    // Act
    const existingRecords = PlanEntry.existingRecordsOf(tyraEntry(withCandidates))

    // Assert
    expect(existingRecords.map(summaryOf)).toEqual([
      { resource: 'Patient/p-1', knownBy: 'certain match' },
    ])
  })

  it('should list a resource the search found that is also the record under the derived id, or the reviewer’s choice, once, as found by search', () => {
    // Arrange
    const withCandidates = tyraWithCandidates(
      fuzzyMatches([storedTyraUnder('p-1'), 'probable'], [storedTyraUnder('p-2'), 'possible']),
      Option.some(storedTyraUnder('p-1'))
    )

    // Act
    const existingRecords = PlanEntry.existingRecordsOf(
      tyraEntry(withCandidates, mergeInto(storedTyraUnder('p-2')))
    )

    // Assert
    expect(existingRecords.map(summaryOf)).toEqual([
      { resource: 'Patient/p-1', knownBy: 'probable match' },
      { resource: 'Patient/p-2', knownBy: 'possible match' },
    ])
  })

  it('should list each stored resource once, in the order search, derived id, reviewer’s choice, a searched one with the best grade the search gave it', () => {
    fc.assert(
      fc.property(
        tyraWithCandidatesArbitrary,
        fc.option(fc.constantFrom('p-1', 'p-3', 'p-4', 'p-9').map(storedTyraUnder), {
          nil: undefined,
        }),
        (withCandidates, chosenExisting) => {
          // Arrange
          const foundExactly =
            RecordWithCandidates.resourcesFoundExactlyByIdentifier(withCandidates)
          const gradedLiterals = [
            ...withCandidates.gradedIdentityMatches.filter(({ resource }) =>
              foundExactly.includes(resource)
            ),
            ...ResourceMatch.fuzzyMatchesOf(withCandidates.searchResult),
          ].map((gradedMatch) => ({
            literal: literalReferenceOf(gradedMatch.resource),
            grade: ResourceMatch.gradeOf(gradedMatch),
          }))
          const searched = Arr.dedupe(gradedLiterals.map(({ literal }) => literal))
          const underDerivedId = Option.toArray(withCandidates.serverRecordUnderDerivedId)
            .map(literalReferenceOf)
            .filter((literal) => !searched.includes(literal))
          const chosen = Option.toArray(Option.fromNullable(chosenExisting))
            .map(literalReferenceOf)
            .filter((literal) => !searched.includes(literal) && !underDerivedId.includes(literal))
          const bestGradeOf = (literal: string): MatchGrade.Type =>
            Option.getOrThrow(
              Arr.head(
                Arr.sort(
                  gradedLiterals
                    .filter((graded) => graded.literal === literal)
                    .map(({ grade }) => grade),
                  MatchGrade.bestFirst
                )
              )
            )

          // Act
          const existingRecords = PlanEntry.existingRecordsOf(
            tyraEntry(
              withCandidates,
              Option.flatMap(Option.fromNullable(chosenExisting), mergeInto)
            )
          )

          // Assert
          expect(existingRecords.map(summaryOf)).toEqual([
            ...searched.map((literal) => ({
              resource: literal,
              knownBy: `${bestGradeOf(literal)} match`,
            })),
            ...underDerivedId.map((literal) => ({
              resource: literal,
              knownBy: 'under derived id',
            })),
            ...chosen.map((literal) => ({ resource: literal, knownBy: 'chosen' })),
          ])
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})
