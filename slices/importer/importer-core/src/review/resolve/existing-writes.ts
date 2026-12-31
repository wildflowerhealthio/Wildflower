/**
 * Existing writes: what is written for the existing records an import
 * contributes to, each with its contributions applied and its links landed
 * by the plan's reference table.
 *
 * @packageDocumentation
 */
import { IdentifierAndReference, type ReferenceType } from '@wildflowerhealthio/fhir-r4/data-types'
import { type FhirResourceWithId, ResourceReferences } from '@wildflowerhealthio/fhir-r4/resources'
import { TextKeyedMap } from '@wildflowerhealthio/kitchen-sink'
import { Option, pipe, Schema } from 'effect'

import { MergeSequence } from '../../domain/index.ts'
import { type MergeSequencesByExistingRecord } from '../../merging/index.ts'
import * as ReferenceTable from './reference-table.ts'

/** What is written for one existing record, beside the references it holds. */
interface Write {
  readonly written: FhirResourceWithId
  readonly references: readonly ResourceReferences.ReferenceAt[]
}

/**
 * What is written for each existing record that is written. An existing
 * record nothing is written for is absent.
 *
 * @remarks
 * A `TextKeyedMap` keyed by the existing record as
 * `MergeSequencesByExistingRecord.Type` is, from which it is made
 * ({@link fromMergeSequences}).
 */
type Type = TextKeyedMap.Type<FhirResourceWithId, Write>

/**
 * The link `heldReference` gains: the literal `table` lands it on. Only an
 * unlinked reference gains one. It names its target by a type and a
 * qualified identifier alone, with no literal
 * (`LogicalReference.tryFromReference`). `None` for any other reference,
 * and for an unlinked one the table lands on a stub or nowhere. A server
 * record is in no file set, so nothing but the import says what it names.
 */
const linkFor = (table: ReferenceTable.Type, heldReference: ReferenceType): Option.Option<string> =>
  ReferenceTable.literalReferenceFor(table, Option.none(), heldReference)

/** Whether `table` links a reference of `resource`: one of its unlinked references gains a link ({@link linkFor}). */
const gainsLink = (table: ReferenceTable.Type, resource: FhirResourceWithId): boolean =>
  ResourceReferences.collect(resource).some(({ reference: heldReference }) =>
    Option.isSome(linkFor(table, heldReference))
  )

const isSameReference = Schema.equivalence(IdentifierAndReference.ReferenceSchema)

/**
 * `resource`, the existing record with its contributions applied, with each
 * unlinked reference `existing`, the record as the server holds it, holds
 * itself given its link ({@link linkFor}). Each keeps its `type`,
 * `identifier` and `display`, and every other reference stays as it is. So
 * the links are completed, and nothing the server record says is replaced.
 *
 * @remarks
 * A reference a contribution brings is landed already, as the record that
 * holds it means it, and is left as that landed it: one left unlinked is on
 * nobody, whoever's its identifier is besides. One equal to a reference the
 * server record holds is that statement, and is linked as the server
 * record's is.
 */
const withLinksLanded = (
  table: ReferenceTable.Type,
  existing: FhirResourceWithId,
  resource: FhirResourceWithId
): FhirResourceWithId => {
  const heldByExisting = ResourceReferences.collect(existing).map(({ reference }) => reference)
  return ResourceReferences.mapReferences(resource, (heldReference) =>
    pipe(
      heldByExisting.some((own) => isSameReference(own, heldReference))
        ? linkFor(table, heldReference)
        : Option.none(),
      Option.map((link) => ({ ...heldReference, reference: link })),
      Option.getOrElse(() => heldReference)
    )
  )
}

/**
 * What is written for the existing record `mergeSequence` goes to, beside
 * the references it holds. When its contributions change that record, it is
 * the record rebuilt with them applied (`MergeSequence.rebuiltIfChanged`).
 * Otherwise it is the existing record itself, when one of its references
 * gains its link ({@link gainsLink}). Either way its links are landed by
 * `table` ({@link withLinksLanded}). `None` when the contributions do not
 * change it and no reference gains its link.
 *
 * @param table - Where each reference lands
 * @param mergeSequence - The contributions to one existing record, in
 *   merge order
 *
 * @remarks
 * Links are always added, as identifiers are. Whatever fields its
 * contributions take, an existing record is linked to the records and
 * server records its unlinked references land on. A display alone writes
 * nothing.
 */
const writeOfOneExisting = (
  table: ReferenceTable.Type,
  mergeSequence: MergeSequence.Type
): Option.Option<Write> =>
  pipe(
    MergeSequence.rebuiltIfChanged(mergeSequence),
    Option.orElse(() =>
      Option.liftPredicate(MergeSequence.existingOf(mergeSequence), (existing) =>
        gainsLink(table, existing)
      )
    ),
    Option.map((toWrite) =>
      withLinksLanded(table, MergeSequence.existingOf(mergeSequence), toWrite)
    ),
    Option.map((written) => ({ written, references: ResourceReferences.collect(written) }))
  )

/**
 * The writes of `mergeSequencesByExistingRecord`: under each existing
 * record, what `writeOf` gives of its merge sequence. An existing record
 * `writeOf` gives `None` for is absent.
 */
const fromMergeSequences = (
  mergeSequencesByExistingRecord: MergeSequencesByExistingRecord.Type,
  writeOf: (mergeSequence: MergeSequence.Type) => Option.Option<Write>
): Type => TextKeyedMap.filterMap(mergeSequencesByExistingRecord, writeOf)

/** What is written for each existing record `writes` hold a write for. */
const toValues = (writes: Type): readonly Write[] => TextKeyedMap.toValues(writes)

/** The resource `writes` holds as written for `existing`; `None` when nothing is written for it. */
const writtenResourceFor = (
  writes: Type,
  existing: FhirResourceWithId
): Option.Option<FhirResourceWithId> =>
  Option.map(TextKeyedMap.get(writes, existing), ({ written }) => written)

export { fromMergeSequences, toValues, writeOfOneExisting, writtenResourceFor }
export type { Type, Write }
