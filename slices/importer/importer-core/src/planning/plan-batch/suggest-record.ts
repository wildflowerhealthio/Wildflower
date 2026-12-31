/**
 * Suggest a record: the five rules that choose the suggestion one record of
 * an import plan defaults to.
 *
 * @packageDocumentation
 */
import { IdentifierUnion, MatchQuery } from '@wildflowerhealthio/fhir-r4/clients'
import type { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import { type FhirResourceWithId, PatientSubject } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Match, Option } from 'effect'

import {
  type ContributionsMemo,
  type Difference,
  DifferencesMemo,
  RecordWithMatches,
  RecordChoice,
  Suggestion,
  IncomingResource,
} from '../../domain/index.ts'
import { MergeSequencesByExistingRecord } from '../../merging/index.ts'
import { patientSubjectOfRecord } from './patient-subject-of-record.ts'

/** The facts a record's suggestion is read from. */
interface SuggestionFacts {
  /** The record beside what the server holds of it. */
  readonly recordWithMatches: RecordWithMatches.Type
  /** What has accumulated into existing when this record's turn comes. */
  readonly accumulatedIntoExisting: MergeSequencesByExistingRecord.Type
  /** How the references of the import and the server records compare, and the differences found with references compared that way. */
  readonly differencesMemo: DifferencesMemo.Type
  /** The memo what has accumulated into existing is applied through. */
  readonly contributionsMemo: ContributionsMemo.Type
}

/**
 * The differences of the record's resource (`IncomingResource.resourceOf`)
 * from `existing` with what has accumulated into it applied
 * (`MergeSequencesByExistingRecord.applyTo`).
 */
const differencesFor = (
  facts: SuggestionFacts,
  existing: FhirResourceWithId
): readonly Difference.Type[] =>
  DifferencesMemo.differencesOf(
    facts.differencesMemo,
    IncomingResource.resourceOf(facts.recordWithMatches.record),
    MergeSequencesByExistingRecord.applyTo(
      facts.contributionsMemo,
      facts.accumulatedIntoExisting,
      existing
    )
  )

/**
 * The identifiers the record's resource carries that `existing` with what
 * has accumulated into it applied lacks (`IdentifierUnion.missingFrom`).
 */
const identifiersAddedTo = (
  facts: SuggestionFacts,
  existing: FhirResourceWithId
): readonly IdentifierAndReference.QualifiedIdentifierType[] =>
  IdentifierUnion.missingFrom(
    MatchQuery.qualifiedIdentifiersOf(
      MergeSequencesByExistingRecord.applyTo(
        facts.contributionsMemo,
        facts.accumulatedIntoExisting,
        existing
      )
    ),
    IncomingResource.resourceOf(facts.recordWithMatches.record)
  )

/**
 * The choice suggested for a record with matches, for `reason`:
 *
 * - `MatchCertain`: merge into its certain match
 *   (`RecordWithMatches.certainMatchOf`), taking only the fields that fill
 *   a gap among the differences the reason holds.
 * - `MatchNotCertain`: none, whatever its matches' grades. Picking one is
 *   how the reviewer confirms it, so the import waits until they do.
 */
const choiceSuggestedFor = (
  { recordWithMatches }: SuggestionFacts,
  reason: Suggestion.MatchCertain | Suggestion.MatchNotCertain
): Option.Option<RecordChoice.Type> =>
  Match.value(reason).pipe(
    Match.tagsExhaustive({
      MatchCertain: ({ differences }) =>
        Option.map(RecordWithMatches.certainMatchOf(recordWithMatches), (certainMatch) =>
          RecordChoice.mergeFillingGaps(certainMatch, differences)
        ),
      MatchNotCertain: () => Option.none(),
    })
  )

/**
 * The suggestion for one record, by what its matches say
 * (`Suggestion.Reason`):
 *
 * - The server holds matches of it. Is exactly one of them certain
 *   (`RecordWithMatches.certainMatchOf`)?
 *   1. Yes: merge into it, taking the fields that fill a gap (none when no
 *      difference fills one), the reason holding what the merge changes.
 *   2. No: Needs a decision, nothing pre-selected. Why none is
 *      certain is each match's basis to say.
 * - The server holds none. Do other records of the import match it
 *   (`RecordWithMatches.Parts.matchesWithIncomingRecords`)?
 *   3. Yes: Needs a decision, nothing pre-selected, whatever the grades: it
 *      is asked about with those it matches (`SamePersonQuestion`), and no
 *      record is combined with another unless a reviewer says so.
 * - It has no match at all. Is it missing its patient (`patientSubjectOfRecord`)?
 *   4. Yes: Needs a decision, Don't add pre-selected, so a record no
 *      patient's view would show is written only when the reviewer says so,
 *      and a capture full of them does not hold up the import. A type that
 *      is never one patient's record is never missing one, and neither is
 *      a source file.
 *   5. No: save as new.
 *
 * @remarks
 * A record with a server match follows rules 1 and 2 whatever it matches in
 * the import: the question of a record it matches lists it. The third rule
 * reads the record's own matches and nothing of the records ahead of it, so
 * no order of the files changes which records are asked about.
 */
const suggestRecord = (facts: SuggestionFacts): Suggestion.Type => {
  const { recordWithMatches } = facts
  const { matches, matchesWithIncomingRecords } = recordWithMatches
  if (Arr.isNonEmptyReadonlyArray(matches)) {
    const reason = Suggestion.reasonForMatches(matches, (certainMatch) => ({
      differences: differencesFor(facts, certainMatch),
      identifiersAdded: identifiersAddedTo(facts, certainMatch),
    }))
    return Suggestion.make(choiceSuggestedFor(facts, reason), reason)
  }
  if (Arr.isNonEmptyReadonlyArray(matchesWithIncomingRecords)) {
    return Suggestion.make(
      Option.none(),
      Suggestion.MatchesIncomingRecords({ matchesWithIncomingRecords })
    )
  }

  return PatientSubject.isMissing(patientSubjectOfRecord(recordWithMatches.record))
    ? Suggestion.make(Option.some(RecordChoice.DontAdd()), Suggestion.NamesNoPatient())
    : Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch())
}

export { suggestRecord }
export type { SuggestionFacts }
