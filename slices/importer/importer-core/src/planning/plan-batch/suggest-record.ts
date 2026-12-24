/**
 * Suggest a record: the six rules that choose the suggestion one record of
 * an import plan defaults to.
 *
 * @packageDocumentation
 */
import { IdentifierUnion, MatchQuery } from '@wildflowerhealthio/fhir-r4/clients'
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
  /** Whether another incoming record references it. */
  readonly isReferenced: boolean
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
 * Merge into `existing`, the record's one identity match, taking only the
 * fields that fill a gap, for a reason that holds what the merge changes:
 * its differences ({@link differencesFor}) and the identifiers it adds
 * ({@link identifiersAddedTo}).
 */
const suggestIdentityMatch = (
  facts: SuggestionFacts,
  existing: FhirResourceWithId
): Suggestion.Type => {
  const differences = differencesFor(facts, existing)
  return Suggestion.make(
    Option.some(RecordChoice.mergeFillingGaps(existing, differences)),
    Suggestion.IdentityMatchCertain({
      differences,
      identifiersAdded: identifiersAddedTo(facts, existing),
    })
  )
}

/**
 * Needs a decision: Don't add pre-selected, so a record no patient's view
 * would show is written only when the reviewer says so, and a capture full
 * of them does not hold up the import.
 */
const suggestNamesNoPatient = (): Suggestion.Type =>
  Suggestion.make(Option.some(RecordChoice.DontAdd()), Suggestion.NamesNoPatient())

/** Needs a decision: the one fuzzy match pre-selected, taking only gap-filling fields; several leave it undecided. */
const suggestNameMatchReferenced = (
  facts: SuggestionFacts,
  probableFuzzyMatches: readonly FhirResourceWithId[]
): Suggestion.Type =>
  Suggestion.make(
    Option.map(onlyElement(probableFuzzyMatches), (existing) =>
      RecordChoice.mergeFillingGaps(existing, differencesFor(facts, existing))
    ),
    Suggestion.NameMatchReferenced()
  )

/** Save the record as a new one, for `reason`. */
const saveAsNew = (reason: Suggestion.Reason): Suggestion.Type =>
  Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), reason)

/**
 * The suggestion for one record, by the strongest kind of match it has and
 * one question within each kind (`Suggestion.Reason`):
 *
 * - It has identity matches (`RecordWithCandidates.Parts`'
 *   `gradedIdentityMatches`). Is one of them certain
 *   (`RecordWithCandidates.certainIdentityMatchOf`)?
 *   1. Yes: merge into it, taking the fields that fill a gap (none when no
 *      difference fills one), the reason holding what the merge changes.
 *   2. No: Needs a decision, undecided, whether or not anything references
 *      it. Why none is certain is each match's basis to say.
 * - Else it has no match that counts. Is it missing its patient
 *   (`isMissingPatient`)?
 *   3. Yes: Needs a decision, Don't add pre-selected. A type that is never
 *      one patient's record is never missing one, so no record matched by
 *      name is, and a source file (`isSourceFile`) is not asked about.
 *   4. No, and it has no fuzzy match that may not need more review: save as
 *      new (no match). Only `possible` matches count as none.
 * - Else it has fuzzy matches. Does another incoming record reference it?
 *   5. Yes: Needs a decision, the one match pre-selected, undecided when
 *      there are several.
 *   6. No: save as new (fuzzy match not referenced).
 */
const suggestRecord = (facts: SuggestionFacts): Suggestion.Type => {
  const { recordWithCandidates } = facts
  if (recordWithCandidates.gradedIdentityMatches.length > 0) {
    return RecordWithCandidates.certainIdentityMatchOf(recordWithCandidates).pipe(
      Option.match({
        onSome: (certainIdentityMatch) => suggestIdentityMatch(facts, certainIdentityMatch),
        onNone: () => Suggestion.make(Option.none(), Suggestion.IdentityMatchNotCertain()),
      })
    )
  }

  const resource = IncomingResource.resourceOf(recordWithCandidates.record)
  // A source file is a DocumentReference holding the import's own copy of a
  // picked file: its type can be a patient's record, but it is no one's.
  if (isMissingPatient(resource) && !isSourceFile(resource)) return suggestNamesNoPatient()
  const probableFuzzyMatches = RecordWithCandidates.probableFuzzyMatchesOf(recordWithCandidates)
  if (probableFuzzyMatches.length === 0) return saveAsNew(Suggestion.NoMatch())
  return facts.isReferenced
    ? suggestNameMatchReferenced(facts, probableFuzzyMatches)
    : saveAsNew(Suggestion.NameMatchNotReferenced())
}

export { suggestRecord }
export type { SuggestionFacts }
