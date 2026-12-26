/**
 * Suggest a record: the four rules that choose the suggestion one record of
 * an import plan defaults to.
 *
 * @packageDocumentation
 */
import {
  IdentifierUnion,
  MatchGrade,
  MatchQuery,
  ResourceMatch,
} from '@wildflowerhealthio/fhir-r4/clients'
import type { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import { type FhirResourceWithId, isMissingPatient } from '@wildflowerhealthio/fhir-r4/resources'
import { onlyElement } from '@wildflowerhealthio/kitchen-sink'
import { Option } from 'effect'

import {
  type ContributionsMemo,
  type Difference,
  DifferencesMemo,
  RecordWithCandidates,
  RecordChoice,
  Suggestion,
  IncomingResource,
} from '../../domain/index.ts'
import { isSourceFile } from '../../formats/index.ts'
import { MergeSequencesByExistingRecord } from '../../merging/index.ts'

/** The facts a record's suggestion is read from. */
interface SuggestionFacts {
  /** The record beside what the server holds of it. */
  readonly recordWithCandidates: RecordWithCandidates.Type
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
    IncomingResource.resourceOf(facts.recordWithCandidates.record),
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
    IncomingResource.resourceOf(facts.recordWithCandidates.record)
  )

/**
 * Merge into `certainMatch`, the record's certain match, taking only the
 * fields that fill a gap, for a reason that holds what the merge changes:
 * its differences ({@link differencesFor}) and the identifiers it adds
 * ({@link identifiersAddedTo}).
 */
const suggestMergeIntoCertainMatch = (
  facts: SuggestionFacts,
  certainMatch: FhirResourceWithId
): Suggestion.Type => {
  const differences = differencesFor(facts, certainMatch)
  return Suggestion.make(
    Option.some(RecordChoice.mergeFillingGaps(certainMatch, differences)),
    Suggestion.MatchCertain({
      differences,
      identifiersAdded: identifiersAddedTo(facts, certainMatch),
    })
  )
}

/**
 * Needs a decision: the record has matches and none is certain. Its only
 * match presumed to be of the same entity (`MatchGrade.isPresumedMatch`) is
 * pre-selected, taking only the fields that fill a gap; with several such
 * matches, or none, it is left undecided.
 */
const suggestAskingWhichMatch = (facts: SuggestionFacts): Suggestion.Type =>
  Suggestion.make(
    onlyElement(
      facts.recordWithCandidates.matches.filter((match) =>
        MatchGrade.isPresumedMatch(ResourceMatch.gradeOf(match))
      )
    ).pipe(
      Option.map(({ resource: presumedMatch }) =>
        RecordChoice.mergeFillingGaps(presumedMatch, differencesFor(facts, presumedMatch))
      )
    ),
    Suggestion.MatchNotCertain()
  )

/**
 * The suggestion for one record, by what its matches' grades say and
 * nothing else of them (`Suggestion.Reason`):
 *
 * - It has matches (`RecordWithCandidates.Parts`' `matches`). Is exactly
 *   one of them certain (`RecordWithCandidates.certainMatchOf`)?
 *   1. Yes: merge into it, taking the fields that fill a gap (none when no
 *      difference fills one), the reason holding what the merge changes.
 *   2. No: Needs a decision ({@link suggestAskingWhichMatch}). Why none is
 *      certain is each match's basis to say.
 * - It has no match. Is it missing its patient (`isMissingPatient`)?
 *   3. Yes: Needs a decision, Don't add pre-selected, so a record no
 *      patient's view would show is written only when the reviewer says so,
 *      and a capture full of them does not hold up the import. A type that
 *      is never one patient's record is never missing one, and a source
 *      file (`isSourceFile`) is not asked about.
 *   4. No: save as new.
 */
const suggestRecord = (facts: SuggestionFacts): Suggestion.Type => {
  const { recordWithCandidates } = facts
  if (recordWithCandidates.matches.length > 0) {
    return RecordWithCandidates.certainMatchOf(recordWithCandidates).pipe(
      Option.match({
        onSome: (certainMatch) => suggestMergeIntoCertainMatch(facts, certainMatch),
        onNone: () => suggestAskingWhichMatch(facts),
      })
    )
  }

  const resource = IncomingResource.resourceOf(recordWithCandidates.record)
  // A source file is a DocumentReference holding the import's own copy of a
  // picked file: its type can be a patient's record, but it is no one's.
  return isMissingPatient(resource) && !isSourceFile(resource)
    ? Suggestion.make(Option.some(RecordChoice.DontAdd()), Suggestion.NamesNoPatient())
    : Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch())
}

export { suggestRecord }
export type { SuggestionFacts }
