/**
 * A plan entry: the import plan's entry for one incoming record. It holds
 * every copy of the record, what the server holds of it, what is suggested
 * for it, and what the reviewer chose.
 *
 * @packageDocumentation
 */
import { ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import { type FhirResource, sameStoredResource } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Match, Option } from 'effect'

import * as ExistingRecord from '../candidates/existing-record.ts'
import type * as RecordWithCandidates from '../candidates/record-with-candidates.ts'
import * as IncomingRecord from '../records/incoming-record.ts'
import * as RecordChoice from './record-choice.ts'
import * as Suggestion from './suggestion.ts'

/**
 * The plan's entry for one incoming record: the record with candidates, its
 * suggestion, and what the reviewer made of it.
 *
 * @remarks
 * `record` is the incoming record whole, every copy of it, given candidates, suggested
 * and written by its resource (`IncomingRecord.resourceOf`).
 * `idIfSavedAsNew` is the id the record is written under if it is saved as
 * new. Find candidates decides it (`RecordWithCandidates.make`). `chosen` is the reviewer's
 * choice, over the suggestion's. `edit` is the reviewer's edit of the
 * record's resource, which replaces that resource as it stands.
 */
interface Type extends RecordWithCandidates.Type {
  readonly suggestion: Suggestion.Type
  readonly chosen: Option.Option<RecordChoice.Type>
  readonly edit: Option.Option<FhirResource>
}

/** The entry of `recordWithCandidates` as suggested `suggestion`: nothing chosen and nothing edited. */
const make = (
  { record, searchResult, serverRecordUnderDerivedId, idIfSavedAsNew }: RecordWithCandidates.Type,
  suggestion: Suggestion.Type
): Type => ({
  record,
  searchResult,
  serverRecordUnderDerivedId,
  idIfSavedAsNew,
  suggestion,
  chosen: Option.none(),
  edit: Option.none(),
})

/**
 * Whether an edit made under `before`'s effective choice still stands under
 * `after`'s, one entry under two choices: it does when both merge into the
 * same existing record (`sameStoredResource`), whatever fields each takes,
 * or neither merges.
 */
const keepsEdit = (before: Type, after: Type): boolean =>
  Option.getEquivalence(sameStoredResource)(
    Option.flatMap(effectiveChoice(before), RecordChoice.existingIfMerge),
    Option.flatMap(effectiveChoice(after), RecordChoice.existingIfMerge)
  )

/**
 * `entry` with the reviewer's `choice`.
 *
 * @remarks
 * An edit only means something over the resource it was made from, so a
 * choice it does not stand under ({@link keepsEdit} false) removes the
 * edit.
 */
const withChoice = (entry: Type, choice: RecordChoice.Type): Type => {
  const chosen: Type = { ...entry, chosen: Option.some(choice) }
  return keepsEdit(entry, chosen) ? chosen : withEdit(chosen, Option.none())
}

/**
 * `entry` with the reviewer's choice cleared, back to its suggestion.
 *
 * @remarks
 * As for {@link withChoice}: a reset the edit does not stand under
 * ({@link keepsEdit} false) removes the edit.
 */
const withChoiceCleared = (entry: Type): Type => {
  const cleared: Type = { ...entry, chosen: Option.none() }
  return keepsEdit(entry, cleared) ? cleared : withEdit(cleared, Option.none())
}

/** `entry` edited to `edit`, or with its edit cleared by `None`. */
const withEdit = (entry: Type, edit: Option.Option<FhirResource>): Type => ({ ...entry, edit })

/** `entry`'s resource as reviewed: the reviewer's edit, else its record's resource (`IncomingRecord.resourceOf`). */
const reviewedResourceOf = (entry: Type): FhirResource =>
  Option.getOrElse(entry.edit, () => IncomingRecord.resourceOf(entry.record))

/**
 * `entry`'s resource as reviewed once `choice` is made
 * ({@link reviewedResourceOf} of {@link withChoice}): the resource a choice
 * on offer brings. That is its edit when `choice` keeps it, else its
 * record's resource, since `choice` removes the edit. A choice offered
 * beside an edit reads its values and differences off it.
 */
const reviewedResourceIfChosen = (entry: Type, choice: RecordChoice.Type): FhirResource =>
  reviewedResourceOf(withChoice(entry, choice))

/** The choice the import makes for `entry`: the reviewer's, else the suggestion's. */
const effectiveChoice = (entry: Type): Option.Option<RecordChoice.Type> =>
  Option.orElse(entry.chosen, () => entry.suggestion.choice)

/**
 * The id `entry`'s record is written under or links to, by its effective
 * choice: the existing record's for merge into existing, its
 * `idIfSavedAsNew` for save as new. `None` for don't add, and for no
 * choice.
 *
 * @remarks
 * Read off the entry alone, so every record's id is known before any
 * record lands, and a landed record's choice writes or links under the
 * same id.
 */
const idIfAdded = (entry: Type): Option.Option<string> =>
  Option.flatMap(
    effectiveChoice(entry),
    RecordChoice.match({
      MergeIntoExistingRecord: ({ existing }) => Option.some(existing.id),
      SaveAsNewRecord: () => Option.some(entry.idIfSavedAsNew),
      DontAdd: () => Option.none(),
    })
  )

/**
 * The existing records `searchResult` found: each exact match at the grade
 * exact matches take (`ResourceMatch.exactMatchGradeOf`), in the search's
 * order, or each fuzzy match at its own grade, best grade first.
 */
const existingRecordsFoundBy = (
  searchResult: ResourceMatch.SearchResult
): readonly ExistingRecord.Type[] =>
  Match.valueTags(searchResult, {
    ExactMatches: ({ resources }) => {
      const grade = ResourceMatch.exactMatchGradeOf(resources)
      return resources.map((resource): ExistingRecord.Type => ({
        resource,
        knownBy: ExistingRecord.FoundBySearch({ grade }),
      }))
    },
    FuzzyMatches: ({ matches }) =>
      matches.map(({ resource, grade }): ExistingRecord.Type => ({
        resource,
        knownBy: ExistingRecord.FoundBySearch({ grade }),
      })),
    NothingFound: () => [],
  })

/**
 * Every existing record `entry`'s record could merge into, each stored resource once
 * (`sameStoredResource`, the first one listed): what its search found
 * ({@link existingRecordsFoundBy}), `possible` fuzzy matches included; then the record
 * stored under its derived id, when the search did not find that stored resource;
 * then the existing record the reviewer's own choice merges into, when
 * none of those is it.
 *
 * @remarks
 * A `possible` match is listed though no suggestion counts it
 * (`RecordWithCandidates.probableFuzzyMatchesOf`).
 */
const existingRecordsOf = (entry: Type): readonly ExistingRecord.Type[] =>
  Arr.dedupeWith(
    [
      ...existingRecordsFoundBy(entry.searchResult),
      ...Option.toArray(entry.serverRecordUnderDerivedId).map((resource): ExistingRecord.Type => ({
        resource,
        knownBy: ExistingRecord.FoundUnderDerivedId(),
      })),
      ...Option.toArray(
        Option.filter(entry.chosen, RecordChoice.is('MergeIntoExistingRecord'))
      ).map(({ existing }): ExistingRecord.Type => ({
        resource: existing,
        knownBy: ExistingRecord.ChosenByReviewer(),
      })),
    ],
    (left, right) => sameStoredResource(left.resource, right.resource)
  )

/** Whether `entry` is listed under Needs a decision, by its suggestion's reason. */
const needsDecision = (entry: Type): boolean => Suggestion.needsDecision(entry.suggestion.reason)

/** Whether the reviewer chose something other than the suggestion's choice. */
const isChanged = (entry: Type): boolean =>
  Option.exists(
    entry.chosen,
    (chosen) =>
      !Option.exists(entry.suggestion.choice, (suggested) =>
        RecordChoice.equivalence(suggested, chosen)
      )
  )

export {
  effectiveChoice,
  existingRecordsOf,
  idIfAdded,
  isChanged,
  keepsEdit,
  make,
  needsDecision,
  reviewedResourceIfChosen,
  reviewedResourceOf,
  withChoice,
  withChoiceCleared,
  withEdit,
}
export type { Type }
