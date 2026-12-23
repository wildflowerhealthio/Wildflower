/**
 * Merge differences: the page's reading of what merging each record of an
 * import plan into each record it could merge into would change,
 * off the review's possible merges (`Review.possibleMerges`).
 *
 * @packageDocumentation
 */
import { IdentifierUnion, MatchQuery } from '@wildflowerhealthio/fhir-r4/clients'
import type { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import type { FhirResource } from '@wildflowerhealthio/fhir-r4/resources'
import {
  type Difference,
  type PlanEntry,
  RecordChoice,
  RecordReviewed,
} from '@wildflowerhealthio/importer-core/domain'
import {
  isMergeInto,
  mergeTaking,
  type PossibleMerge,
} from '@wildflowerhealthio/importer-core/review'
import { Array as Arr, HashSet, Match, Option } from 'effect'

/** Whether `possibleMerge` is into another record of the import, one this import saves as new. */
const isIntoImported = ({ knownBy }: PossibleMerge): boolean =>
  knownBy._tag === 'SavedAsNewByThisImport'

/** Whether `possibleMerge` is into a record the incoming one matches, not one the reviewer alone picked. */
const isMatched = ({ knownBy }: PossibleMerge): boolean =>
  Match.value(knownBy).pipe(
    Match.tagsExhaustive({
      FoundBySearch: () => true,
      FoundThroughIncomingRecord: () => true,
      SavedAsNewByThisImport: ({ grade }) => Option.isSome(grade),
      FoundUnderDerivedId: () => false,
      ChosenByReviewer: () => false,
    })
  )

/**
 * The entry of the record of the import `possibleMerge` is into, while the
 * reviewer's edit of it decides its content, so the merge brings its
 * identifiers alone (core's `Contribution.mergeAsCounted`); `None` otherwise.
 */
const editedRecordMergedInto = ({ knownBy }: PossibleMerge): Option.Option<PlanEntry.Type> =>
  knownBy._tag === 'SavedAsNewByThisImport' && RecordReviewed.isEdited(knownBy.savedAsNew)
    ? Option.some(knownBy.savedAsNew)
    : Option.none()

/** Whether `field` is one of `possibleMerge`'s differences. */
const differsOn = (possibleMerge: PossibleMerge, field: string): boolean =>
  possibleMerge.differences.some((difference) => difference.field === field)

/** Every field any of `possibleMerges` differs on, each once, in the order they first come. */
const differingFieldsOf = (possibleMerges: readonly PossibleMerge[]): readonly string[] =>
  Arr.dedupe(possibleMerges.flatMap(({ differences }) => differences.map(({ field }) => field)))

/**
 * How many of `differences` a merge taking `fieldsTaken` takes. A field
 * taken that is not one of `differences` counts for nothing: a merge before
 * it in merge order can make that field agree.
 */
const takenAmong = (
  differences: readonly Difference.Type[],
  fieldsTaken: HashSet.HashSet<string>
): number => Arr.filter(differences, ({ field }) => HashSet.has(fieldsTaken, field)).length

/** How much of a possible merge's differences a merge into it takes ({@link takenShareOf}). */
interface TakenShare {
  readonly share: 'Every' | 'Some' | 'None'
  readonly taken: number
  readonly differing: number
}

/**
 * How much of `differences` a merge taking `fieldsTaken` takes, decided over
 * `differences` alone ({@link takenAmong}): `Every` one, `Some` of them or
 * `None`, with how many are taken of how many differ.
 */
const takenShareOf = (
  differences: readonly Difference.Type[],
  fieldsTaken: HashSet.HashSet<string>
): TakenShare => {
  const taken = takenAmong(differences, fieldsTaken)
  const differing = differences.length
  const share = Match.value(taken).pipe(
    Match.when(0, (): TakenShare['share'] => 'None'),
    Match.when(differing, (): TakenShare['share'] => 'Every'),
    Match.orElse((): TakenShare['share'] => 'Some')
  )
  return { share, taken, differing }
}

/**
 * The fields `choice` takes into `possibleMerge`'s record, when it merges
 * into it (`isMergeInto`); `None` for any other choice, or none.
 */
const fieldsTakenInto = (
  choice: Option.Option<RecordChoice.Type>,
  possibleMerge: PossibleMerge
): Option.Option<HashSet.HashSet<string>> =>
  choice.pipe(
    Option.filter(RecordChoice.isMerge),
    Option.filter((merge) => isMergeInto(merge, possibleMerge)),
    Option.map(({ fieldsTaken }) => fieldsTaken)
  )

/**
 * The one of `possibleMerges` that `choice` merges into; `None` when it
 * merges into none of them, or is no merge.
 */
const possibleMergeChosenBy = (
  possibleMerges: readonly PossibleMerge[],
  choice: Option.Option<RecordChoice.Type>
): Option.Option<PossibleMerge> =>
  Arr.findFirst(possibleMerges, (possibleMerge) =>
    Option.isSome(fieldsTakenInto(choice, possibleMerge))
  )

/** A merge a record's choice makes into one of its possible merges, the fields it takes, and what that possible merge differs on: at least one field. */
interface ChosenMerge {
  readonly possibleMerge: PossibleMerge
  readonly fieldsTaken: HashSet.HashSet<string>
  readonly differences: Arr.NonEmptyReadonlyArray<Difference.Type>
}

/**
 * The merge `choice` makes into the one of `possibleMerges` it chose
 * ({@link possibleMergeChosenBy}), when that one differs from the record
 * on at least one field; `None` when it is no merge, merges into none of
 * them, or into one that differs on nothing.
 */
const chosenMergeWithDifferencesOf = (
  possibleMerges: readonly PossibleMerge[],
  choice: Option.Option<RecordChoice.Type>
): Option.Option<ChosenMerge> =>
  Option.flatMap(possibleMergeChosenBy(possibleMerges, choice), (possibleMerge) =>
    Option.all({
      fieldsTaken: fieldsTakenInto(choice, possibleMerge),
      differences: Option.liftPredicate(possibleMerge.differences, Arr.isNonEmptyReadonlyArray),
    }).pipe(Option.map((chosen): ChosenMerge => ({ possibleMerge, ...chosen })))
  )

/**
 * The merge into `possibleMerge`'s record that reverses whether it
 * takes `field`: it takes `fieldsTaken` with `field` taken when it was not,
 * and left when it was. Every other field stays as it is.
 */
const mergeReversingTake = (
  possibleMerge: PossibleMerge,
  fieldsTaken: HashSet.HashSet<string>,
  field: string
): RecordChoice.Type => mergeTaking(possibleMerge, HashSet.toggle(fieldsTaken, field))

/**
 * The qualified identifiers merging `incoming`, the incoming record's
 * resource as reviewed, into `possibleMerge` adds to it: those `incoming`
 * carries that the existing record lacks (`IdentifierUnion.missingFrom`).
 */
const identifiersAddedBy = (
  incoming: FhirResource,
  possibleMerge: PossibleMerge
): readonly IdentifierAndReference.QualifiedIdentifierType[] =>
  IdentifierUnion.missingFrom(
    MatchQuery.qualifiedIdentifiersOf(possibleMerge.intoWithContributionsApplied),
    incoming
  )

/**
 * Those of `statedIdentityFields`, the identity fields the incoming record
 * states, that none of `possibleMerges` differs on; none when there are no
 * possible merges to agree with.
 */
const sameIdentityFieldsOf = (
  statedIdentityFields: readonly string[],
  possibleMerges: readonly PossibleMerge[]
): readonly string[] => {
  if (possibleMerges.length === 0) return []
  const differing = differingFieldsOf(possibleMerges)
  return statedIdentityFields.filter((field) => !differing.includes(field))
}

export {
  chosenMergeWithDifferencesOf,
  differingFieldsOf,
  differsOn,
  editedRecordMergedInto,
  fieldsTakenInto,
  identifiersAddedBy,
  isIntoImported,
  isMatched,
  mergeReversingTake,
  possibleMergeChosenBy,
  sameIdentityFieldsOf,
  takenAmong,
  takenShareOf,
}
export type { ChosenMerge, TakenShare }
