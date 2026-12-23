/**
 * Suggest a record: the eight rules that choose the suggestion one record of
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
  /** Its identity matches that are filed under another patient (`identityMatchesOfAnotherPatient`). */
  readonly identityMatchesOfAnotherPatient: readonly FhirResourceWithId[]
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
    Suggestion.OneIdentityMatch({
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

/** Needs a decision for `reason`, with nothing pre-selected. */
const leaveUndecided = (reason: Suggestion.Reason): Suggestion.Type =>
  Suggestion.make(Option.none(), reason)

/** Save the record as a new one, for `reason`. */
const saveAsNew = (reason: Suggestion.Reason): Suggestion.Type =>
  Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), reason)

/**
 * The suggestion for one record, from its identity matches
 * (`RecordWithCandidates.identityMatchesOf`):
 *
 * 1. Several identity matches: Needs a decision, undecided, whether or not
 *    anything references it. That is several server records found by
 *    identifier, or one found by identifier and another under the id Place
 *    derived for it.
 * 2. One identity match, filed under another patient: Needs a decision,
 *    undecided.
 * 3. One identity match the matcher grades `certain`
 *    (`RecordWithCandidates.certainIdentityMatchOf`): merge into it, taking
 *    the fields that fill a gap (none when no difference fills one), the
 *    reason holding what the merge changes.
 * 4. Any other identity match, a Patient's born another day, the one thing
 *    the matcher grades a lone exact match lower for: Needs a decision,
 *    undecided.
 * 5. A record missing its patient (`isMissingPatient`): Needs a decision,
 *    Don't add pre-selected. A type that is never one patient's record
 *    is never missing one, and a source file (`isSourceFile`) is not asked
 *    about.
 * 6. No fuzzy match that may not need more review: save as new (no match).
 *    Only `possible` matches count as none.
 * 7. Fuzzy matches, and another incoming record references it: Needs a
 *    decision, the one match pre-selected, undecided when there are several.
 * 8. Fuzzy matches, and nothing references it: save as new (fuzzy match not
 *    referenced).
 */
const suggestRecord = (facts: SuggestionFacts): Suggestion.Type => {
  const { recordWithCandidates, identityMatchesOfAnotherPatient } = facts
  const identityMatches = RecordWithCandidates.identityMatchesOf(recordWithCandidates)
  if (identityMatches.length > 1) {
    return leaveUndecided(
      Suggestion.SeveralIdentityMatches({ ofAnotherPatient: identityMatchesOfAnotherPatient })
    )
  }
  const [matchOfAnotherPatient] = identityMatchesOfAnotherPatient
  if (matchOfAnotherPatient !== undefined) {
    return leaveUndecided(
      Suggestion.IdentityMatchOfAnotherPatient({ identityMatch: matchOfAnotherPatient })
    )
  }
  const certainIdentityMatch = RecordWithCandidates.certainIdentityMatchOf(recordWithCandidates)
  if (Option.isSome(certainIdentityMatch)) {
    return suggestIdentityMatch(facts, certainIdentityMatch.value)
  }
  if (identityMatches.length > 0) return leaveUndecided(Suggestion.IdentityMatchBornAnotherDay())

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
