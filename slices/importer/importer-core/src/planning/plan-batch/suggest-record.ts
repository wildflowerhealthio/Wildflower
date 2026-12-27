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
import { Array as Arr, Option } from 'effect'

import {
  type ContributionsMemo,
  type Difference,
  DifferencesMemo,
  RecordWithMatches,
  RecordChoice,
  Suggestion,
  IncomingResource,
} from '../../domain/index.ts'
import { isSourceFile } from '../../formats/index.ts'
import { MergeSequencesByExistingRecord } from '../../merging/index.ts'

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
 * Merge into `certainMatch`, the record's certain match, taking only the
 * fields that fill a gap, for a reason that holds what the merge changes:
 * its differences ({@link differencesFor}) and the identifiers it adds
 * ({@link identifiersAddedTo}).
 */
const suggestMergeIntoCertainMatch = (
  facts: SuggestionFacts,
  matches: Arr.NonEmptyReadonlyArray<ResourceMatch.Type>,
  certainMatch: FhirResourceWithId
): Suggestion.Type => {
  const differences = differencesFor(facts, certainMatch)
  return Suggestion.make(
    Option.some(RecordChoice.mergeFillingGaps(certainMatch, differences)),
    Suggestion.MatchCertain({
      matches,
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
const suggestAskingWhichMatch = (
  facts: SuggestionFacts,
  matches: Arr.NonEmptyReadonlyArray<ResourceMatch.Type>
): Suggestion.Type =>
  Suggestion.make(
    onlyElement(
      matches.filter((match) => MatchGrade.isPresumedMatch(ResourceMatch.gradeOf(match)))
    ).pipe(
      Option.map(({ resource: presumedMatch }) =>
        RecordChoice.mergeFillingGaps(presumedMatch, differencesFor(facts, presumedMatch))
      )
    ),
    Suggestion.MatchNotCertain({ matches })
  )

/**
 * The suggestion for one record, by what its matches' grades say and
 * nothing else of them (`Suggestion.Reason`):
 *
 * - It has matches (`RecordWithMatches.Parts`' `matches`). Is exactly
 *   one of them certain (`RecordWithMatches.certainMatchOf`)?
 *   1. Yes: merge into it, taking the fields that fill a gap (none when no
 *      difference fills one), the reason holding what the merge changes.
 *   2. No: Needs a decision ({@link suggestAskingWhichMatch}). Why none is
 *      certain is each match's basis to say.
 * - It has no match. Is it missing its patient (`isMissingPatient`)?
 *   3. Yes: Needs a decision, Don't add pre-selected, so a record no
 *      patient's view would show is written only when the reviewer says so,
 *      and a capture full of them does not hold up the import. A type that
 *      is never one patient's record is never missing one. A source file
 *      (`isSourceFile`) is not asked about: the import made it, to hold a
 *      file the reviewer picked, and most formats name no subject on it.
 *   4. No: save as new.
 */
const suggestRecord = (facts: SuggestionFacts): Suggestion.Type => {
  const { recordWithMatches } = facts
  const { matches } = recordWithMatches
  if (Arr.isNonEmptyReadonlyArray(matches)) {
    return RecordWithMatches.certainMatchOf(recordWithMatches).pipe(
      Option.match({
        onSome: (certainMatch) => suggestMergeIntoCertainMatch(facts, matches, certainMatch),
        onNone: () => suggestAskingWhichMatch(facts, matches),
      })
    )
  }

  const resource = IncomingResource.resourceOf(recordWithMatches.record)
  // A source file is the document the import makes to hold a picked file.
  // Most formats name no subject on it, and it is kept all the same, so it
  // is not asked about as a record that lost its patient.
  return isMissingPatient(resource) && !isSourceFile(resource)
    ? Suggestion.make(Option.some(RecordChoice.DontAdd()), Suggestion.NamesNoPatient())
    : Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch())
}

export { suggestRecord }
export type { SuggestionFacts }
