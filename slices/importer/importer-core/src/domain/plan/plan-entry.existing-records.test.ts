import { MatchBasis, MatchGrade, ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import { type FhirResourceWithId, literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array as Arr, FastCheck as fc, Match, Option, Order } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  exactMatches,
  fuzzyMatches,
  matchNotCertainOn,
  storedTyraUnder,
  tyraWithCandidatesArbitrary,
  tyraRecord,
  recordWithMatches,
} from '../../testing/import-plan.test-helpers.ts'
import * as ExistingRecord from '../candidates/existing-record.ts'
import type * as RecordWithMatches from '../candidates/record-with-matches.ts'
import * as PlanEntry from './plan-entry.ts'
import * as RecordChoice from './record-choice.ts'
import * as Suggestion from './suggestion.ts'

/**
 * Covers the existing records an entry's record could merge into: its
 * matches, best grade first, and the reviewer's choice, each stored resource
 * once.
 */

/** Tyra's record with `searchResult` and `serverRecordUnderDerivedId`. */
const tyraWithMatches = (
  searchResult: ResourceMatch.SearchResult,
  serverRecordUnderDerivedId: Option.Option<FhirResourceWithId>
): RecordWithMatches.Type =>
  recordWithMatches({
    record: tyraRecord,
    searchResult,
    serverRecordUnderDerivedId,
  })

/**
 * The entry of `withMatches`, saved as new by its suggestion, and the
 * reviewer's `chosen` choice if any. Its reason holds the record's matches,
 * none certain, when it has any, and is no match when it has none.
 */
const tyraEntry = (
  withMatches: RecordWithMatches.Type,
  chosen: Option.Option<RecordChoice.Type> = Option.none()
): PlanEntry.Type => {
  const entry = PlanEntry.make(
    withMatches.record,
    Suggestion.make(
      Option.some(RecordChoice.SaveAsNewRecord()),
      Arr.isNonEmptyReadonlyArray(withMatches.matches)
        ? matchNotCertainOn(withMatches)
        : Suggestion.NoMatch()
    )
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
      Matched: ({ basis }) => `${MatchBasis.gradeOf(basis)} match`,
      ChosenByReviewer: () => 'chosen',
    })
  ),
})

/** Merge into `existing`, taking no field. */
const mergeInto = (existing: FhirResourceWithId): Option.Option<RecordChoice.Type> =>
  Option.some(RecordChoice.mergeTakingNoField(existing))

describe('PlanEntry.existingRecordsToMergeInto', () => {
  it.each([
    {
      found:
        'exact matches, the record under the derived id one more that answers to the identifier',
      searchResult: exactMatches(storedTyraUnder('p-1'), storedTyraUnder('p-2')),
      expectedMatches: [
        { resource: 'Patient/p-1', knownBy: 'probable match' },
        { resource: 'Patient/p-2', knownBy: 'probable match' },
        { resource: 'Patient/p-3', knownBy: 'probable match' },
      ],
    },
    {
      found:
        'fuzzy matches, after the record under the derived id, the only one that answers to the identifier',
      searchResult: fuzzyMatches(
        [storedTyraUnder('p-1'), 'probable'],
        [storedTyraUnder('p-2'), 'possible']
      ),
      expectedMatches: [
        { resource: 'Patient/p-3', knownBy: 'certain match' },
        { resource: 'Patient/p-1', knownBy: 'probable match' },
        { resource: 'Patient/p-2', knownBy: 'possible match' },
      ],
    },
  ])(
    'should list the matches best grade first, then the reviewer’s choice nothing else lists: $found',
    ({ searchResult, expectedMatches }) => {
      // Arrange
      const withMatches = tyraWithMatches(searchResult, Option.some(storedTyraUnder('p-3')))

      // Act
      const existingRecords = PlanEntry.existingRecordsToMergeInto(
        tyraEntry(withMatches, mergeInto(storedTyraUnder('p-4')))
      )

      // Assert
      expect(existingRecords.map(summaryOf)).toEqual([
        ...expectedMatches,
        { resource: 'Patient/p-4', knownBy: 'chosen' },
      ])
    }
  )

  it('should grade a lone exact match certain', () => {
    // Arrange
    const withMatches = tyraWithMatches(exactMatches(storedTyraUnder('p-1')), Option.none())

    // Act
    const existingRecords = PlanEntry.existingRecordsToMergeInto(tyraEntry(withMatches))

    // Assert
    expect(existingRecords.map(summaryOf)).toEqual([
      { resource: 'Patient/p-1', knownBy: 'certain match' },
    ])
  })

  it('should list a resource the search found by name that is also the record under the derived id once, graded as the only one that answers to the identifier, and one that is also the reviewer’s choice once, as found', () => {
    // Arrange
    const withMatches = tyraWithMatches(
      fuzzyMatches([storedTyraUnder('p-1'), 'probable'], [storedTyraUnder('p-2'), 'possible']),
      Option.some(storedTyraUnder('p-1'))
    )

    // Act
    const existingRecords = PlanEntry.existingRecordsToMergeInto(
      tyraEntry(withMatches, mergeInto(storedTyraUnder('p-2')))
    )

    // Assert
    expect(existingRecords.map(summaryOf)).toEqual([
      { resource: 'Patient/p-1', knownBy: 'certain match' },
      { resource: 'Patient/p-2', knownBy: 'possible match' },
    ])
  })

  it('should list every stored resource found for the record once, those that match it best grade first, then the reviewer’s choice when no match is it', () => {
    fc.assert(
      fc.property(
        tyraWithCandidatesArbitrary,
        fc.option(fc.constantFrom('p-1', 'p-3', 'p-4', 'p-9').map(storedTyraUnder), {
          nil: undefined,
        }),
        (withCandidates, chosenExisting) => {
          // Arrange
          const { searchResult, serverRecordUnderDerivedId } = withCandidates
          const foundLiterals = Arr.dedupe(
            [
              ...ResourceMatch.resourcesFoundExactlyByIdentifierOf(searchResult),
              ...ResourceMatch.fuzzyMatchesOf(searchResult).map(({ resource }) => resource),
              ...Option.toArray(serverRecordUnderDerivedId),
            ].map(literalReferenceOf)
          )
          const chosenLiteralNoMatchIs = Option.toArray(Option.fromNullable(chosenExisting))
            .map(literalReferenceOf)
            .filter((literal) => !foundLiterals.includes(literal))

          // Act
          const existingRecords = PlanEntry.existingRecordsToMergeInto(
            tyraEntry(
              recordWithMatches(withCandidates),
              Option.flatMap(Option.fromNullable(chosenExisting), mergeInto)
            )
          )

          // Assert
          const [matched, chosen] = Arr.partition(
            existingRecords,
            ({ knownBy }) => knownBy._tag === 'ChosenByReviewer'
          )
          const gradesOfMatched = Arr.filterMap(matched, ({ knownBy }) =>
            ExistingRecord.gradeIfMatched(knownBy)
          )
          expect({
            matched: Arr.sort(
              matched.map(({ resource }) => literalReferenceOf(resource)),
              Order.string
            ),
            gradesOfMatched,
            listedInOrder: existingRecords.map(({ resource }) => literalReferenceOf(resource)),
          }).toEqual({
            matched: Arr.sort(foundLiterals, Order.string),
            gradesOfMatched: Arr.sort(gradesOfMatched, MatchGrade.bestFirst),
            listedInOrder: [
              ...matched.map(({ resource }) => literalReferenceOf(resource)),
              ...chosenLiteralNoMatchIs,
            ],
          })
          expect(chosen.map(({ resource }) => literalReferenceOf(resource))).toEqual(
            chosenLiteralNoMatchIs
          )
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})
