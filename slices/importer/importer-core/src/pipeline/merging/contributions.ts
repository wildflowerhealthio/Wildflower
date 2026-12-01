/**
 * Contributions: what the incoming records of an import bring to the
 * existing records they merge into, by existing record, each list in merge
 * order (`IncomingRecord.mergeOrder`).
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
import * as PlannedRecord from '../plan/planned-record.ts'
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
 * What `planned` contributes, bringing `incomingResource`: by its effective
 * choice (`PlannedRecord.effectiveChoice`), when that merges it into an
 * existing record, `incomingResource` with the fields the choice takes,
 * replacing the existing record's content whole when `planned` is edited.
 * `None` for any other choice, or none.
 */
const contributionOf = (
  planned: PlannedRecord.Type,
  incomingResource: FhirResource
): Option.Option<Contribution.Type> =>
  pipe(
    PlannedRecord.effectiveChoice(planned),
    Option.filter(RecordChoice.is('MergeIntoExistingRecord')),
    Option.map(({ existing, fieldsTaken }) => ({
      existing,
      incomingResource,
      fieldsTaken,
      isEdit: Option.isSome(planned.edit),
    }))
  )

/**
 * `contributions` with what `planned` contributes, bringing
 * `incomingResource` ({@link contributionOf}), added after the
 * contributions already in them; `contributions` itself when it contributes
 * nothing.
 *
 * @param contributions - The contributions of the records ahead of
 *   `planned` in merge order
 * @param planned - The record of the plan
 * @param incomingResource - The resource it brings: its resource as
 *   reviewed (`PlannedRecord.reviewedResourceOf`), or that resource with its
 *   references resolved
 */
const withContributionOf = (
  contributions: Type,
  planned: PlannedRecord.Type,
  incomingResource: FhirResource
): Type =>
  Option.match(contributionOf(planned, incomingResource), {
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
 * What `values`, each holding a record of a plan, contribute
 * ({@link withContributionOf}), each bringing the resource
 * `incomingResourceOf` reads off it, added in merge order.
 *
 * @remarks
 * The values are put in merge order here (`IncomingRecord.inMergeOrder`:
 * decoded records before placeholders, each group in the order given),
 * whatever order they come in.
 */
const fromRecordChoices = <A extends { readonly planned: PlannedRecord.Type }>(
  values: readonly A[],
  incomingResourceOf: (value: A) => FhirResource
): Type => {
  /** `contributions` with what `value`'s record contributes added. */
  const withContributionOfValue = (contributions: Type, value: A): Type =>
    withContributionOf(contributions, value.planned, incomingResourceOf(value))
  return Arr.reduce(
    IncomingRecord.inMergeOrder(values, ({ planned }) => planned.record),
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
 * links landed by `table` (`Contribution.writtenOf`); an existing record
 * nothing is written for has no entry.
 */
const writesOf = (table: ReferenceTable.Type, contributions: Type): Writes =>
  HashMap.filterMap(contributions, (contributionsToOne) =>
    Contribution.writtenOf(table, contributionsToOne)
  )

/**
 * What is written for each existing record once the contributions of
 * `later` are applied after those of `earlier`: `earlierWrites`, what is
 * written for `earlier` ({@link writesOf}), for each existing record `later`
 * contributes nothing to, and for each one it does, what is written for it
 * with the contributions of both, `earlier`'s first.
 *
 * @remarks
 * For a caller that has read what `earlier` writes and needs what it writes
 * with `later`'s contributions after, as resolving a plan does with its
 * decoded records and then its placeholders. The write of an existing
 * record `later` contributes nothing to is `earlierWrites`' own, the same
 * object.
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
