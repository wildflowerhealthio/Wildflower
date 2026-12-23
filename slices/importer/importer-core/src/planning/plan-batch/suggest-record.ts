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
import { isFiledUnderAnotherPatient } from './is-filed-under-another-patient.ts'

/** The facts a record's suggestion is read from. */
interface SuggestionFacts {
  /** The record beside what the server holds of it. */
  readonly recordWithCandidates: RecordWithCandidates.Type
  /** The Patient of the import the record names as its patient, beside what the server holds of it; `None` when the import holds none. */
  readonly patientNamedByIncoming: Option.Option<RecordWithCandidates.Type>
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
 * `existing` as it stands when the record's turn comes: with what has
 * accumulated into it applied (`MergeSequencesByExistingRecord.applyTo`).
 */
const existingWithAccumulatedApplied = ({
  existing,
  accumulatedIntoExisting,
  contributionsMemo,
}: Pick<SuggestionFacts, 'accumulatedIntoExisting' | 'contributionsMemo'> & {
  readonly existing: FhirResourceWithId
}): FhirResourceWithId =>
  MergeSequencesByExistingRecord.applyTo(contributionsMemo, accumulatedIntoExisting, existing)

/**
 * The differences of the record's resource (`IncomingResource.resourceOf`)
 * from `existing` with what has accumulated into it applied
 * ({@link existingWithAccumulatedApplied}).
 */
const differencesFor = (
  facts: SuggestionFacts,
  existing: FhirResourceWithId
): readonly Difference.Type[] =>
  DifferencesMemo.differencesOf(
    facts.differencesMemo,
    IncomingResource.resourceOf(facts.recordWithCandidates.record),
    existingWithAccumulatedApplied({ ...facts, existing })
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
    MatchQuery.qualifiedIdentifiersOf(existingWithAccumulatedApplied({ ...facts, existing })),
    IncomingResource.resourceOf(facts.recordWithCandidates.record)
  )

/**
 * The identity match the record merges into without the reviewer being
 * asked: the one graded `certain`
 * (`RecordWithCandidates.certainIdentityMatchOf`), unless it is filed under
 * another patient than the record (`isFiledUnderAnotherPatient`). `None`
 * when the record has no such match.
 *
 * @remarks
 * A source file's is never filed under another patient: its type can be a
 * patient's record, but it is no one's.
 */
const identityMatchToMergeIntoOf = (facts: SuggestionFacts): Option.Option<FhirResourceWithId> => {
  const incomingResource = IncomingResource.resourceOf(facts.recordWithCandidates)
  return RecordWithCandidates.certainIdentityMatchOf(facts.recordWithCandidates).pipe(
    Option.filter(
      (identityMatch) =>
        isSourceFile(incomingResource) ||
        !isFiledUnderAnotherPatient({
          incomingResource,
          patientNamedByIncoming: facts.patientNamedByIncoming,
          existing: existingWithAccumulatedApplied({ ...facts, existing: identityMatch }),
          differencesFromExisting: differencesFor(facts, identityMatch),
        })
    )
  )
}

/**
 * Merge into `existing`, the record's identity match to merge into, taking only the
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

/** Save the record as a new one, for `reason`. */
const saveAsNew = (reason: Suggestion.Reason): Suggestion.Type =>
  Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), reason)

/**
 * The suggestion for one record, from its identity matches
 * (`RecordWithCandidates.identityMatchesOf`):
 *
 * 1. An identity match to merge into ({@link identityMatchToMergeIntoOf}):
 *    merge into it, taking the fields that fill a gap (none when no
 *    difference fills one), the reason holding what the merge changes. It is
 *    graded `certain`, so it is the record's only identity match and no
 *    Patient born another day, and it is not filed under another patient.
 * 2. Any other identity match: Needs a decision, undecided, whether or not
 *    anything references it.
 * 3. A record missing its patient (`isMissingPatient`): Needs a decision,
 *    Don't add pre-selected. A type that is never one patient's record
 *    is never missing one, and a source file (`isSourceFile`) is not asked
 *    about.
 * 4. No fuzzy match that may not need more review: save as new (no match).
 *    Only `possible` matches count as none.
 * 5. Fuzzy matches, and another incoming record references it: Needs a
 *    decision, the one match pre-selected, undecided when there are several.
 * 6. Fuzzy matches, and nothing references it: save as new (fuzzy match not
 *    referenced).
 */
const suggestRecord = (facts: SuggestionFacts): Suggestion.Type => {
  const identityMatchToMergeInto = identityMatchToMergeIntoOf(facts)
  if (Option.isSome(identityMatchToMergeInto)) {
    return suggestIdentityMatch(facts, identityMatchToMergeInto.value)
  }
  const identityMatches = RecordWithCandidates.identityMatchesOf(facts.recordWithCandidates)
  if (identityMatches.length > 0) {
    return Suggestion.make(Option.none(), Suggestion.IdentityMatchNotCertain())
  }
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
