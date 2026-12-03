/**
 * Contributions: what the incoming records of an import bring to the
 * existing records they merge into. They are held by existing record, and
 * each list is in merge order (`IncomingRecord.mergeOrder`).
 *
 * @packageDocumentation
 */
import {
  type FhirResource,
  type FhirResourceWithId,
  literalReferenceOf,
} from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, HashMap, Option, pipe } from 'effect'

import * as PlanEntry from '../domain/plan/plan-entry.ts'
import * as RecordChoice from '../domain/plan/record-choice.ts'
import { appliedToOneExisting } from './apply-to-one-existing.ts'
import type * as Contribution from './contribution.ts'

/**
 * The contributions to each existing record, by its stored literal (the
 * `Type/id` it is stored under), each list in merge order. An existing
 * record nothing contributes to is absent.
 */
type Type = HashMap.HashMap<string, Arr.NonEmptyReadonlyArray<Contribution.Type>>

/** Nothing contributed yet. */
const empty: Type = HashMap.empty()

/**
 * What `entry`'s record contributes, bringing `incomingResource`. It
 * contributes only when the entry's effective choice
 * (`PlanEntry.effectiveChoice`) merges it into an existing record. The
 * contribution takes the fields the choice takes. When `entry` is edited,
 * the edit replaces the existing record's content whole. `None` when the
 * choice is not a merge, or there is no choice.
 */
const contributionOf = (
  entry: PlanEntry.Type,
  incomingResource: FhirResource
): Option.Option<Contribution.Type> =>
  pipe(
    PlanEntry.effectiveChoice(entry),
    Option.filter(RecordChoice.is('MergeIntoExistingRecord')),
    Option.map(({ existing, fieldsTaken }) => ({
      existing,
      incomingResource,
      fieldsTaken,
      isEdit: Option.isSome(entry.edit),
    }))
  )

/**
 * `contributions` with what `entry`'s record contributes, bringing
 * `incomingResource` ({@link contributionOf}). It is added after the
 * contributions already there. `contributions` itself when it contributes
 * nothing.
 *
 * @param contributions - The contributions of the records ahead of
 *   `entry`'s record in merge order
 * @param entry - The plan's entry for the record
 * @param incomingResource - The resource the record brings: the entry's
 *   resource as reviewed (`PlanEntry.reviewedResourceOf`), or that resource
 *   with its references resolved
 */
const withContributionOf = (
  contributions: Type,
  entry: PlanEntry.Type,
  incomingResource: FhirResource
): Type =>
  Option.match(contributionOf(entry, incomingResource), {
    onNone: () => contributions,
    onSome: (contribution) =>
      HashMap.modifyAt(
        contributions,
        literalReferenceOf(contribution.existing),
        (contributionsToOne) =>
          Option.some(
            Option.match(contributionsToOne, {
              onNone: () => Arr.of(contribution),
              onSome: (ahead) => Arr.append(ahead, contribution),
            })
          )
      ),
  })

/**
 * `existing` with the contributions to it applied (`appliedToOneExisting`);
 * `existing` itself when there are none.
 *
 * @remarks
 * The contributions are found by `existing`'s stored literal. When they
 * name it through another copy of its resource, the result is built from
 * the first contribution's `existing`, not from this one.
 */
const withContributionsApplied = (
  contributions: Type,
  existing: FhirResourceWithId
): FhirResourceWithId =>
  Option.match(HashMap.get(contributions, literalReferenceOf(existing)), {
    onNone: () => existing,
    onSome: appliedToOneExisting,
  })

/**
 * The contributions to each existing record `contributions` go to, one
 * non-empty list per existing record, each in merge order.
 */
const toEachExisting = (
  contributions: Type
): readonly Arr.NonEmptyReadonlyArray<Contribution.Type>[] =>
  Arr.fromIterable(HashMap.values(contributions))

/**
 * `contributions`, each list put after the contributions `ahead` to the
 * same existing record. An existing record only `ahead` contributes to is
 * absent.
 *
 * @param ahead - Contributions of records before those of `contributions`
 *   in merge order
 * @param contributions - The contributions to put after them
 */
const afterContributionsAhead = (ahead: Type, contributions: Type): Type =>
  HashMap.map(contributions, (contributionsToOne, storedLiteral) =>
    Option.match(HashMap.get(ahead, storedLiteral), {
      onNone: () => contributionsToOne,
      onSome: (aheadToOne) => Arr.appendAll(aheadToOne, contributionsToOne),
    })
  )

export {
  afterContributionsAhead,
  empty,
  toEachExisting,
  withContributionOf,
  withContributionsApplied,
}
export type { Type }
