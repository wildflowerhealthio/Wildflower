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

import * as IncomingRecord from '../4-group/incoming-record.ts'
import type * as ReferenceTable from '../7-resolve/reference-table.ts'
import * as PlanEntry from '../plan/plan-entry.ts'
import * as RecordChoice from '../plan/record-choice.ts'
import * as Contribution from './contribution.ts'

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
 * the edit replaces the existing record's content whole. `None` for any other choice, or none.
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
 *   resource as reviewed (`PlanEntry.reviewedResourceOf`), or that resource with its
 *   references resolved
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
 * What `values` contribute, each holding an entry of a plan
 * ({@link withContributionOf}). Each brings the resource
 * `incomingResourceOf` reads off it. Their contributions are added in merge
 * order.
 *
 * @remarks
 * This function puts the values in merge order
 * (`IncomingRecord.inMergeOrder`): decoded records before placeholders, each
 * group in the order given. The order they come in does not matter.
 */
const fromRecordChoices = <A extends { readonly entry: PlanEntry.Type }>(
  values: readonly A[],
  incomingResourceOf: (value: A) => FhirResource
): Type => {
  /** `contributions` with what the record of `value.entry` contributes added. */
  const withContributionOfValue = (contributions: Type, value: A): Type =>
    withContributionOf(contributions, value.entry, incomingResourceOf(value))
  return Arr.reduce(
    IncomingRecord.inMergeOrder(values, ({ entry }) => entry.record),
    empty,
    withContributionOfValue
  )
}

/**
 * `existing` with the contributions to it applied
 * (`Contribution.existingWithContributionsApplied`); `existing` itself when
 * there are none.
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
    onSome: Contribution.existingWithContributionsApplied,
  })

/** What is written for each existing record that is written, by its stored literal. */
type Writes = HashMap.HashMap<string, FhirResourceWithId>

/**
 * What is written for each existing record `contributions` go to, its
 * links landed by `table` (`Contribution.writtenOf`). An existing record
 * nothing is written for has no entry.
 */
const writesOf = (table: ReferenceTable.Type, contributions: Type): Writes =>
  HashMap.filterMap(contributions, (contributionsToOne) =>
    Contribution.writtenOf(table, contributionsToOne)
  )

/**
 * What is written for each existing record once the contributions of
 * `later` are applied after those of `earlier`. `earlierWrites` is what is
 * written for `earlier` ({@link writesOf}). An existing record `later`
 * contributes nothing to keeps its write from `earlierWrites`. Every other
 * one is written with the contributions of both, `earlier`'s first.
 *
 * @remarks
 * For a caller that has read what `earlier` writes and needs what it writes
 * with `later`'s contributions after. Resolving a plan does this with its
 * decoded records and then its placeholders. The write of an existing
 * record `later` contributes nothing to is the same object as in
 * `earlierWrites`.
 */
const writesWithContributionsAfter = (
  table: ReferenceTable.Type,
  earlier: Type,
  earlierWrites: Writes,
  later: Type
): Writes => {
  const contributedToByLater = HashMap.map(later, (laterToOne, storedLiteral) =>
    Option.match(HashMap.get(earlier, storedLiteral), {
      onNone: () => laterToOne,
      onSome: (earlierToOne) => Arr.appendAll(earlierToOne, laterToOne),
    })
  )
  return HashMap.union(
    HashMap.filter(earlierWrites, (_, storedLiteral) => !HashMap.has(later, storedLiteral)),
    writesOf(table, contributedToByLater)
  )
}

/** What `writes` holds for `existing`; `None` when nothing is written for it. */
const writeFor = (
  writes: Writes,
  existing: FhirResourceWithId
): Option.Option<FhirResourceWithId> => HashMap.get(writes, literalReferenceOf(existing))

export {
  empty,
  fromRecordChoices,
  withContributionOf,
  withContributionsApplied,
  writeFor,
  writesOf,
  writesWithContributionsAfter,
}
export type { Type, Writes }
