/**
 * Suggest a record: the four rules that choose the suggestion one record of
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
import { MergeSequencesByRecordMergedInto } from '../../merging/index.ts'
import { patientSubjectOfRecord } from './patient-subject-of-record.ts'

/** The facts a record's suggestion is read from. */
interface SuggestionFacts {
  /** The record beside what the server holds of it. */
  readonly recordWithMatches: RecordWithMatches.Type
  /** What has accumulated into records when this record's turn comes. */
  readonly accumulatedIntoRecords: MergeSequencesByRecordMergedInto.Type
  /** How the references of the import and the server records compare, and the differences found with references compared that way. */
  readonly differencesMemo: DifferencesMemo.Type
  /** The memo what has accumulated into records is applied through. */
  readonly contributionsMemo: ContributionsMemo.Type
}

/**
 * The differences of the record's resource (`IncomingResource.resourceOf`)
 * from `existing` with what has accumulated into it applied
 * (`MergeSequencesByRecordMergedInto.applyTo`).
 */
const differencesFor = (
  facts: SuggestionFacts,
  existing: FhirResourceWithId
): readonly Difference.Type[] =>
  DifferencesMemo.differencesOf(
    facts.differencesMemo,
    IncomingResource.resourceOf(facts.recordWithMatches.record),
    MergeSequencesByRecordMergedInto.applyTo(
      facts.contributionsMemo,
      facts.accumulatedIntoRecords,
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
      MergeSequencesByRecordMergedInto.applyTo(
        facts.contributionsMemo,
        facts.accumulatedIntoRecords,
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
 * The suggestion for one record, by what its matches' grades say and
 * nothing else of them (`Suggestion.Reason`):
 *
 * - It has matches. Is exactly one of them certain
 *   (`RecordWithMatches.certainMatchOf`)?
 *   1. Yes: merge into it, taking the fields that fill a gap (none when no
 *      difference fills one), the reason holding what the merge changes.
 *   2. No: Needs a decision, nothing pre-selected. Why none is
 *      certain is each match's basis to say.
 * - It has no match. Is it missing its patient (`patientSubjectOfRecord`)?
 *   3. Yes: Needs a decision, Don't add pre-selected, so a record no
 *      patient's view would show is written only when the reviewer says so,
 *      and a capture full of them does not hold up the import. A type that
 *      is never one patient's record is never missing one, and neither is
 *      a source file.
 *   4. No: save as new.
 *
 * SKETCH (#1470). Between 1 and 2, for a record with no certain match on the
 * server that has incoming matches:
 *
 * - One graded `certain` has a certain match on the server
 *   (`IncomingMatch.certainMatchOfOther`), wherever it is in the import:
 *   Needs a decision, that server record offered (decision 1).
 * - Else one graded `certain` is ahead of it and saved as new: merge into
 *   it, taking the fields that fill a gap (`SameAsIncomingRecord`).
 * - Else any is ahead of it, at any grade: Needs a decision.
 * - Else every one is behind it: as if it had none. Each of those is
 *   suggested, or asked about, when its own turn comes.
 */
const suggestRecord = (facts: SuggestionFacts): Suggestion.Type => {
  const { recordWithMatches } = facts
  const { matches } = recordWithMatches
  if (Arr.isNonEmptyReadonlyArray(matches)) {
    const reason = Suggestion.reasonForMatches(matches, (certainMatch) => ({
      differences: differencesFor(facts, certainMatch),
      identifiersAdded: identifiersAddedTo(facts, certainMatch),
    }))
    return Suggestion.make(choiceSuggestedFor(facts, reason), reason)
  }

  return PatientSubject.isMissing(patientSubjectOfRecord(recordWithMatches.record))
    ? Suggestion.make(Option.some(RecordChoice.DontAdd()), Suggestion.NamesNoPatient())
    : Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch())
}

export { suggestRecord }
export type { SuggestionFacts }
