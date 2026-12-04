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
import { TextKeyedMap } from '@wildflowerhealthio/kitchen-sink'
import { type Array as Arr, Option, pipe } from 'effect'

import { PlanEntry, RecordChoice } from '../domain/index.ts'
import { appliedToOneExisting } from './apply-to-one-existing.ts'
import type * as Contribution from './contribution.ts'

/**
 * The contributions to each existing record, each list in merge order. An
 * existing record nothing contributes to is absent.
 *
 * @remarks
 * A `TextKeyedMap` keyed by the existing record, told from another by its
 * stored literal (`literalReferenceOf`, the `Type/id` it is stored under).
 * So two copies of one stored resource are one existing record.
 */
type Type = TextKeyedMap.Type<FhirResourceWithId, Arr.NonEmptyReadonlyArray<Contribution.Type>>

/** Nothing contributed yet. */
const empty: Type = TextKeyedMap.empty(literalReferenceOf)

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
 * `contributions` with `contribution` added after the contributions already
 * there to the same existing record.
 */
const withContribution = (contributions: Type, contribution: Contribution.Type): Type =>
  TextKeyedMap.appendAt(contributions, contribution.existing, contribution)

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
  pipe(
    TextKeyedMap.get(contributions, existing),
    Option.map(appliedToOneExisting),
    Option.getOrElse(() => existing)
  )

/**
 * The contributions to each existing record `contributions` go to, one
 * non-empty list per existing record, each in merge order.
 */
const toEachExisting = (
  contributions: Type
): readonly Arr.NonEmptyReadonlyArray<Contribution.Type>[] => TextKeyedMap.toValues(contributions)

export { contributionOf, empty, toEachExisting, withContribution, withContributionsApplied }
export type { Type }
