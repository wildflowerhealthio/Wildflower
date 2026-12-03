/**
 * Existing writes: what is written for the existing records an import
 * contributes to, each with its contributions applied and its links landed
 * by the plan's reference table.
 *
 * @packageDocumentation
 */
import type { ReferenceType } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  type FhirResourceWithId,
  literalReferenceOf,
  LogicalReference,
  ResourceReferences,
} from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, HashMap, Option, pipe } from 'effect'

import { existingOf, rebuiltIfChanged } from '../../merging/apply-to-one-existing.ts'
import type * as Contribution from '../../merging/contribution.ts'
import * as Contributions from '../../merging/contributions.ts'
import * as ReferenceTable from './reference-table.ts'

/** What is written for each existing record that is written, by its stored literal. */
type Type = HashMap.HashMap<string, FhirResourceWithId>

/**
 * The link `heldReference` gains: the literal `table` lands it on. Only an
 * unlinked reference gains one. It names its target by a type and a
 * qualified identifier alone, with no literal
 * (`LogicalReference.tryFromReference`). `None` for any other reference,
 * and for an unlinked one the table lands on a stub or nowhere.
 */
const linkFor = (table: ReferenceTable.Type, heldReference: ReferenceType): Option.Option<string> =>
  Option.flatMap(LogicalReference.tryFromReference(heldReference), (unlinkedReference) =>
    ReferenceTable.literalReferenceFor(table, unlinkedReference)
  )

/** Whether `table` links a reference of `resource`: one of its unlinked references gains a link ({@link linkFor}). */
const gainsLink = (table: ReferenceTable.Type, resource: FhirResourceWithId): boolean =>
  ResourceReferences.collect(resource).some(({ reference: heldReference }) =>
    Option.isSome(linkFor(table, heldReference))
  )

/**
 * `resource` with each of its unlinked references given its link
 * ({@link linkFor}). Each keeps its `type`, `identifier` and `display`, and
 * every other reference stays as it is. So the links are completed, and
 * nothing the server record says is replaced.
 */
const withLinksLanded = (
  table: ReferenceTable.Type,
  resource: FhirResourceWithId
): FhirResourceWithId =>
  ResourceReferences.mapReferences(resource, (heldReference) =>
    Option.match(linkFor(table, heldReference), {
      onNone: () => heldReference,
      onSome: (link) => ({ ...heldReference, reference: link }),
    })
  )

/**
 * What is written for the existing record `contributionsToOne` go to. When
 * they change it, that is the record rebuilt with them applied
 * (`rebuiltIfChanged`). Otherwise it is the existing record itself, when
 * one of its references gains its link ({@link gainsLink}). Either way its
 * links are landed by `table` ({@link withLinksLanded}). `None` when they
 * do not change it and no reference gains its link.
 *
 * @param table - Where each reference lands
 * @param contributionsToOne - The contributions to one existing record, in
 *   merge order
 *
 * @remarks
 * Links are always added, as identifiers are. Whatever fields its
 * contributions take, an existing record is linked to the records and
 * server records its unlinked references land on. A display alone writes
 * nothing.
 */
const writtenForOneExisting = (
  table: ReferenceTable.Type,
  contributionsToOne: Arr.NonEmptyReadonlyArray<Contribution.Type>
): Option.Option<FhirResourceWithId> =>
  pipe(
    rebuiltIfChanged(contributionsToOne),
    Option.orElse(() =>
      Option.liftPredicate(existingOf(contributionsToOne), (existing) => gainsLink(table, existing))
    ),
    Option.map((written) => withLinksLanded(table, written))
  )

/** The stored literal of the existing record `contributionsToOne` go to (`existingOf`). */
const storedLiteralOf = (
  contributionsToOne: Arr.NonEmptyReadonlyArray<Contribution.Type>
): string => literalReferenceOf(existingOf(contributionsToOne))

/**
 * What is written for each existing record `contributions` go to, its
 * links landed by `table` ({@link writtenForOneExisting}). An existing
 * record nothing is written for is absent.
 */
const writesOf = (table: ReferenceTable.Type, contributions: Contributions.Type): Type =>
  HashMap.fromIterable(
    Arr.filterMap(Contributions.toEachExisting(contributions), (contributionsToOne) =>
      Option.map(
        writtenForOneExisting(table, contributionsToOne),
        (written) => [storedLiteralOf(contributionsToOne), written] as const
      )
    )
  )

/**
 * What is written for each existing record once the contributions of
 * `later` are applied after those of `earlier`. `earlierWrites` is what is
 * written for `earlier` ({@link writesOf}). An existing record `later`
 * contributes nothing to keeps its write from `earlierWrites`. Every other
 * one is written with the contributions of both, `earlier`'s first
 * (`Contributions.afterContributionsAhead`).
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
  earlier: Contributions.Type,
  earlierWrites: Type,
  later: Contributions.Type
): Type =>
  HashMap.union(
    HashMap.removeMany(earlierWrites, Contributions.toEachExisting(later).map(storedLiteralOf)),
    writesOf(table, Contributions.afterContributionsAhead(earlier, later))
  )

/** What `writes` holds for `existing`; `None` when nothing is written for it. */
const writeFor = (writes: Type, existing: FhirResourceWithId): Option.Option<FhirResourceWithId> =>
  HashMap.get(writes, literalReferenceOf(existing))

export { writeFor, writesOf, writesWithContributionsAfter, writtenForOneExisting }
export type { Type }
