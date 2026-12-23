/**
 * Suggest a record: the seven rules that choose the suggestion one record of
 * an import plan defaults to.
 *
 * @packageDocumentation
 */
import { IdentifierUnion, MatchQuery } from '@wildflowerhealthio/fhir-r4/clients'
import type { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  type FhirResource,
  type FhirResourceWithId,
  isMissingPatient,
  namesPatient,
  patientFieldOf,
} from '@wildflowerhealthio/fhir-r4/resources'
import { onlyElement } from '@wildflowerhealthio/kitchen-sink'
import { Option } from 'effect'

import {
  type ContributionsMemo,
  Difference,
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

/** `existing` with what has accumulated into it applied (`MergeSequencesByExistingRecord.applyTo`). */
const withAccumulated = (
  facts: SuggestionFacts,
  existing: FhirResourceWithId
): FhirResourceWithId =>
  MergeSequencesByExistingRecord.applyTo(
    facts.contributionsMemo,
    facts.accumulatedIntoExisting,
    existing
  )

/**
 * The differences of the record's resource (`IncomingResource.resourceOf`)
 * from `existing` with what has accumulated into it applied
 * ({@link withAccumulated}).
 */
const differencesFor = (
  facts: SuggestionFacts,
  existing: FhirResourceWithId
): readonly Difference.Type[] =>
  DifferencesMemo.differencesOf(
    facts.differencesMemo,
    IncomingResource.resourceOf(facts.recordWithCandidates.record),
    withAccumulated(facts, existing)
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
    MatchQuery.qualifiedIdentifiersOf(withAccumulated(facts, existing)),
    IncomingResource.resourceOf(facts.recordWithCandidates.record)
  )

/**
 * The field a resource of `resource`'s type says which person it is about
 * in: a Patient's birth date, or the field its type names its patient in
 * (`patientFieldOf`); `None` for a type that names none.
 */
const personFieldOf = (resource: FhirResource): Option.Option<string> =>
  resource.resourceType === 'Patient' ? Option.some('birthDate') : patientFieldOf(resource)

/** Whether one of `differences`, those of `incoming` from an existing record, overwrites which person that record is about ({@link personFieldOf}). */
const overwritesPerson = (
  incoming: FhirResource,
  differences: readonly Difference.Type[]
): boolean =>
  Option.exists(personFieldOf(incoming), (personField) =>
    differences.some(
      (difference) => Difference.is('Overwrites')(difference) && difference.field === personField
    )
  )

/**
 * Whether the record and `existing` with what has accumulated into it
 * applied are about different people, by the `differences` between them:
 * one overwrites which person ({@link overwritesPerson}), and both name
 * their patient (`namesPatient`) or are Patients. `false` for a source file.
 */
const areAboutDifferentPeople = (
  facts: SuggestionFacts,
  existing: FhirResourceWithId,
  differences: readonly Difference.Type[]
): boolean => {
  const incoming = IncomingResource.resourceOf(facts.recordWithCandidates.record)
  return (
    overwritesPerson(incoming, differences) &&
    !isSourceFile(incoming) &&
    (incoming.resourceType === 'Patient' ||
      [incoming, withAccumulated(facts, existing)].every(namesPatient))
  )
}

/**
 * Merge into `existing`, the record's one identity match, taking only the
 * fields that fill a gap, for a reason that holds what the merge changes:
 * its differences ({@link differencesFor}) and the identifiers it adds
 * ({@link identifiersAddedTo}). Needs a decision, undecided, when the two
 * are about different people ({@link areAboutDifferentPeople}).
 */
const suggestIdentityMatch = (
  facts: SuggestionFacts,
  existing: FhirResourceWithId
): Suggestion.Type => {
  const differences = differencesFor(facts, existing)
  return areAboutDifferentPeople(facts, existing, differences)
    ? Suggestion.make(Option.none(), Suggestion.IdentityMatchOfAnotherPerson())
    : Suggestion.make(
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

/** Save the record as a new one, for `reason`. */
const saveAsNew = (reason: Suggestion.Reason): Suggestion.Type =>
  Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), reason)

/**
 * The suggestion for one record, from its identity matches
 * (`RecordWithCandidates.identityMatchesOf`):
 *
 * 1. Several identity matches: Needs a decision, undecided, whether or not
 *    anything references it. That is several server records found by
 *    identifier, or one found by identifier and another under the id Place derived for it.
 * 2. One identity match, about another person ({@link areAboutDifferentPeople}):
 *    Needs a decision, undecided. A source file (`isSourceFile`) is not asked
 *    about.
 * 3. Any other one identity match: merge into it, taking the fields that fill
 *    a gap (none when no difference fills one), the reason holding what the
 *    merge changes.
 * 4. A record missing its patient (`isMissingPatient`): Needs a decision,
 *    Don't add pre-selected. A type that is never one patient's record
 *    is never missing one, and a source file (`isSourceFile`) is not asked
 *    about.
 * 5. No fuzzy match that may not need more review: save as new (no match).
 *    Only `possible` matches count as none.
 * 6. Fuzzy matches, and another incoming record references it: Needs a
 *    decision, the one match pre-selected, undecided when there are several.
 * 7. Fuzzy matches, and nothing references it: save as new (fuzzy match not
 *    referenced).
 */
const suggestRecord = (facts: SuggestionFacts): Suggestion.Type => {
  const identityMatches = RecordWithCandidates.identityMatchesOf(facts.recordWithCandidates)
  if (identityMatches.length > 1) {
    return Suggestion.make(Option.none(), Suggestion.SeveralIdentityMatches())
  }
  const identityMatch = onlyElement(identityMatches)
  if (Option.isSome(identityMatch)) return suggestIdentityMatch(facts, identityMatch.value)
  const resource = IncomingResource.resourceOf(facts.recordWithCandidates.record)
  // A source file is a DocumentReference holding the import's own copy of a
  // picked file: its type can be a patient's record, but it is no one's.
  if (isMissingPatient(resource) && !isSourceFile(resource)) return suggestNamesNoPatient()
  const probableFuzzyMatches = RecordWithCandidates.probableFuzzyMatchesOf(
    facts.recordWithCandidates
  )
  if (probableFuzzyMatches.length === 0) return saveAsNew(Suggestion.NoMatch())
  return facts.isReferenced
    ? suggestNameMatchReferenced(facts, probableFuzzyMatches)
    : saveAsNew(Suggestion.NameMatchNotReferenced())
}

export { suggestRecord }
export type { SuggestionFacts }
