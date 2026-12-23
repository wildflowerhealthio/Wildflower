/**
 * Suggest a record: the rules that choose the suggestion one record of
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
import {
  type FhirResourceWithId,
  isMissingPatient,
  literalReferenceOf,
} from '@wildflowerhealthio/fhir-r4/resources'
import { groupInOrder, onlyElement } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Either, Option } from 'effect'

import {
  type ContributionsMemo,
  type Difference,
  DifferencesMemo,
  type RecordKey,
  RecordWithCandidates,
  RecordChoice,
  Suggestion,
  IncomingResource,
} from '../../domain/index.ts'
import { isSourceFile } from '../../formats/index.ts'
import { MergeSequencesByRecordMergedInto } from '../../merging/index.ts'
import { isAboutAnotherPerson, isUnderAnotherName } from './is-about-another-person.ts'

/** A record another could merge into: its resource, and its key when this import saves it as new. */
interface MergeTarget {
  readonly into: FhirResourceWithId
  readonly incomingKey: Option.Option<RecordKey.Type>
}

/** An incoming match (`IncomingMatch.Type`) as the walk finds it when the record's turn comes. */
interface MatchedIncoming {
  readonly grade: MatchGrade.Type
  /** The record the other one goes into: its new record, or its server record; `None` while nothing is chosen for it. */
  readonly goesInto: Option.Option<MergeTarget>
  /** Whether the reviewer is asked about the other one, so where it goes is not settled. */
  readonly isAsked: boolean
}

/** The facts a record's suggestion is read from. */
interface SuggestionFacts {
  /** The record beside what the server holds of it. */
  readonly recordWithCandidates: RecordWithCandidates.Type
  /** The Patient of the import its resource names as its patient; `None` when the import holds none. */
  readonly patient: Option.Option<RecordWithCandidates.Type>
  /** The other people of the import it matches; none for a record that is no person's. */
  readonly matchedIncoming: readonly MatchedIncoming[]
  /** What tells it apart from the people of the import it shares an identifier with (`IncomingPeople.Matches`). */
  readonly toldApartFromSharersBy: Option.Option<Suggestion.ToldApartBy>
  /** What has accumulated into records when this record's turn comes. */
  readonly accumulatedIntoRecords: MergeSequencesByRecordMergedInto.Type
  /** How the references of the import and the server records compare, and the differences found with references compared that way. */
  readonly differencesMemo: DifferencesMemo.Type
  /** The memo what has accumulated into records is applied through. */
  readonly contributionsMemo: ContributionsMemo.Type
}

/** `existing` with what has accumulated into it applied (`MergeSequencesByRecordMergedInto.applyTo`). */
const withAccumulated = (
  facts: SuggestionFacts,
  existing: FhirResourceWithId
): FhirResourceWithId =>
  MergeSequencesByRecordMergedInto.applyTo(
    facts.contributionsMemo,
    facts.accumulatedIntoRecords,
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

/** Needs a decision, undecided: it shares an identifier with another person, told apart by `toldApartBy`. */
const suggestIdentityMatchOfAnotherPerson = (
  toldApartBy: Suggestion.ToldApartBy
): Suggestion.Type =>
  Suggestion.make(Option.none(), Suggestion.IdentityMatchOfAnotherPerson({ toldApartBy }))

/**
 * What tells the record apart from `existing`, its one identity match:
 * birth dates that differ, no name in common (`isUnderAnotherName`), or
 * another patient (`isAboutAnotherPerson`). `None` when nothing does, and for
 * a source file: its type can be a patient's record, but it is no one's.
 */
const toldApartFromIdentityMatchBy = (
  facts: SuggestionFacts,
  existing: FhirResourceWithId,
  differences: readonly Difference.Type[]
): Option.Option<Suggestion.ToldApartBy> => {
  const incoming = IncomingResource.resourceOf(facts.recordWithCandidates.record)
  if (isSourceFile(incoming)) return Option.none()
  if (MatchGrade.areBornOnDifferentDays(incoming, existing)) return Option.some('birth date')
  if (isUnderAnotherName(incoming, existing)) return Option.some('name')
  return isAboutAnotherPerson({ incoming, patient: facts.patient, existing, differences })
    ? Option.some('patient')
    : Option.none()
}

/**
 * Merge into `existing`, the record's one identity match, taking only the
 * fields that fill a gap, for a reason that holds what the merge changes:
 * its differences ({@link differencesFor}) and the identifiers it adds
 * ({@link identifiersAddedTo}). Needs a decision, undecided, when the two
 * are about different people ({@link toldApartFromIdentityMatchBy}).
 */
const suggestIdentityMatch = (
  facts: SuggestionFacts,
  existing: FhirResourceWithId
): Suggestion.Type => {
  const differences = differencesFor(facts, existing)
  return Option.match(
    toldApartFromIdentityMatchBy(facts, withAccumulated(facts, existing), differences),
    {
      onSome: suggestIdentityMatchOfAnotherPerson,
      onNone: () =>
        Suggestion.make(
          Option.some(RecordChoice.mergeFillingGaps(existing, differences)),
          Suggestion.OneIdentityMatch({
            differences,
            identifiersAdded: identifiersAddedTo(facts, existing),
          })
        ),
    }
  )
}

/**
 * Needs a decision: Don't add pre-selected, so a record no patient's view
 * would show is written only when the reviewer says so, and a capture full
 * of them does not hold up the import.
 */
const suggestNamesNoPatient = (): Suggestion.Type =>
  Suggestion.make(Option.some(RecordChoice.DontAdd()), Suggestion.NamesNoPatient())

/** The merge into `target`'s record that takes the fields that fill a gap in it. */
const mergeFillingGapsOf = (
  facts: SuggestionFacts,
  { into, incomingKey }: MergeTarget
): RecordChoice.Type => {
  const differences = differencesFor(facts, into)
  return Option.match(incomingKey, {
    onNone: () => RecordChoice.mergeFillingGaps(into, differences),
    onSome: (key) =>
      RecordChoice.MergeIntoIncomingRecord({
        into: key,
        fieldsTaken: RecordChoice.fieldsFillingGapsOf(differences),
      }),
  })
}

/** A record's matches that go into one record, or one that goes nowhere yet, at the best grade of them. */
interface MatchedRecord {
  readonly target: Option.Option<MergeTarget>
  readonly grade: MatchGrade.Type
}

/**
 * The records the record's matches go into, each once: the server records
 * its search matched by name, and what each of its {@link MatchedIncoming}
 * goes into. One that goes nowhere yet is a record of its own.
 */
const matchedRecordsOf = ({
  recordWithCandidates,
  matchedIncoming,
}: SuggestionFacts): readonly MatchedRecord[] => {
  const onServer = ResourceMatch.fuzzyMatchesOf(recordWithCandidates.searchResult).map(
    ({ resource, grade }): MatchedRecord => ({
      target: Option.some({ into: resource, incomingKey: Option.none() }),
      grade,
    })
  )
  const inImport = matchedIncoming.map(({ goesInto, grade }): MatchedRecord => ({
    target: goesInto,
    grade,
  }))
  const [goingNowhere, goingSomewhere] = Arr.partitionMap([...onServer, ...inImport], (matched) =>
    Option.match(matched.target, {
      onNone: () => Either.left(matched),
      onSome: ({ into }) => Either.right({ literalReference: literalReferenceOf(into), matched }),
    })
  )
  const eachRecordOnce = groupInOrder(
    goingSomewhere,
    ({ literalReference }) => literalReference
  ).map(({ items }): MatchedRecord => ({
    target: Arr.headNonEmpty(items).matched.target,
    grade: Arr.min(
      Arr.map(items, ({ matched }) => matched.grade),
      MatchGrade.bestFirst
    ),
  }))
  return [...eachRecordOnce, ...goingNowhere]
}

/**
 * The one record everyone the record shares an identifier with goes into,
 * when that is settled and nothing else matches it; `None` otherwise.
 */
const onlyRecordSharingIdentifier = (
  { matchedIncoming }: SuggestionFacts,
  matchedRecords: readonly MatchedRecord[]
): Option.Option<MergeTarget> => {
  const isSettled = matchedIncoming
    .filter(({ grade }) => grade === 'certain')
    .every(({ isAsked }) => !isAsked)
  return Option.liftPredicate(matchedRecords, () => isSettled).pipe(
    Option.map((matched) => matched.filter(({ target }) => Option.isSome(target))),
    Option.flatMap(onlyElement),
    Option.filter(({ grade }) => grade === 'certain'),
    Option.flatMap(({ target }) => target)
  )
}

/**
 * Merge into `target`'s record, the one everyone the record shares an
 * identifier with goes into. Needs a decision, undecided, when that record,
 * with what has accumulated into it applied, is born on another day or has
 * no name in common with it.
 */
const suggestSharedIdentifier = (facts: SuggestionFacts, target: MergeTarget): Suggestion.Type => {
  const incoming = IncomingResource.resourceOf(facts.recordWithCandidates.record)
  const into = withAccumulated(facts, target.into)
  if (MatchGrade.areBornOnDifferentDays(incoming, into)) {
    return suggestIdentityMatchOfAnotherPerson('birth date')
  }
  return MatchGrade.namesAgree(incoming, into)
    ? Suggestion.make(
        Option.some(mergeFillingGapsOf(facts, target)),
        Suggestion.SharesIdentifierWithIncomingRecord()
      )
    : suggestIdentityMatchOfAnotherPerson('name')
}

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
 * 2. One identity match, about another person (`isAboutAnotherPerson`,
 *    `isUnderAnotherName`): Needs a decision, undecided. A source file (`isSourceFile`) is not asked
 *    about.
 * 3. Any other one identity match: merge into it, taking the fields that fill
 *    a gap (none when no difference fills one), the reason holding what the
 *    merge changes.
 * 4. A record missing its patient (`isMissingPatient`): Needs a decision,
 *    Don't add pre-selected. A type that is never one patient's record
 *    is never missing one, and a source file (`isSourceFile`) is not asked
 *    about.
 * 5. It shares an identifier with other people of the import, and the birth
 *    dates known of them, or of the record they go into, differ, or one of
 *    those has no name in common with it: Needs a decision, undecided.
 * 6. It shares an identifier with other people of the import, they all go
 *    into one record, and nothing else matches it: merge into that one, taking
 *    the fields that fill a gap.
 * 7. Any other match, on the server or in the import, whether or not
 *    anything references it: Needs a decision, undecided. A name is not
 *    enough to choose by, so the reviewer picks, and the import waits.
 * 8. No match: save as new.
 *
 * Rules 5 to 7 apply to the types with a name rule alone.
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
  if (Option.isSome(facts.toldApartFromSharersBy)) {
    return suggestIdentityMatchOfAnotherPerson(facts.toldApartFromSharersBy.value)
  }
  const matchedRecords = matchedRecordsOf(facts)
  const onlyShared = onlyRecordSharingIdentifier(facts, matchedRecords)
  if (Option.isSome(onlyShared)) return suggestSharedIdentifier(facts, onlyShared.value)
  return matchedRecords.length === 0
    ? saveAsNew(Suggestion.NoMatch())
    : Suggestion.make(Option.none(), Suggestion.NameMatch())
}

export { suggestRecord }
export type { MatchedIncoming, SuggestionFacts }
