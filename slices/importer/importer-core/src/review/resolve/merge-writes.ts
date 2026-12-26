/**
 * Merge writes: what is written for the records an import's records merge
 * into, each with its contributions applied and its links landed by the
 * plan's reference table.
 *
 * @packageDocumentation
 */
import type { ReferenceType } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  type FhirResourceWithId,
  LogicalReference,
  ResourceReferences,
} from '@wildflowerhealthio/fhir-r4/resources'
import { TextKeyedMap } from '@wildflowerhealthio/kitchen-sink'
import { Option, pipe } from 'effect'

import { MergeSequence } from '../../domain/index.ts'
import { type MergeSequencesByRecordMergedInto } from '../../merging/index.ts'
import * as ReferenceTable from './reference-table.ts'

/** What is written for one record merged into, beside the references it holds. */
interface Write {
  readonly written: FhirResourceWithId
  readonly references: readonly ResourceReferences.ReferenceAt[]
}

/**
 * What is written for each record merged into that is written. One nothing
 * is written for is absent.
 *
 * @remarks
 * A `TextKeyedMap` keyed by the record merged into as
 * `MergeSequencesByRecordMergedInto.Type` is, from which it is made
 * ({@link fromMergeSequences}).
 */
type Type = TextKeyedMap.Type<FhirResourceWithId, Write>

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
    pipe(
      linkFor(table, heldReference),
      Option.map((link) => ({ ...heldReference, reference: link })),
      Option.getOrElse(() => heldReference)
    )
  )

/**
 * What is written for the record `mergeSequence` goes to, beside the
 * references it holds. When its contributions change that record, it is the
 * record rebuilt with them applied (`MergeSequence.rebuiltIfChanged`).
 * Otherwise it is the record itself, when one of its references
 * gains its link ({@link gainsLink}). Either way its links are landed by
 * `table` ({@link withLinksLanded}). `None` when the contributions do not
 * change it and no reference gains its link.
 *
 * @param table - Where each reference lands
 * @param mergeSequence - The contributions to one record, in merge order
 *
 * @remarks
 * Links are always added, as identifiers are. Whatever fields its
 * contributions take, the record is linked to the records and
 * server records its unlinked references land on. A display alone writes
 * nothing.
 */
const writeOfRecordMergedInto = (
  table: ReferenceTable.Type,
  mergeSequence: MergeSequence.Type
): Option.Option<Write> =>
  pipe(
    MergeSequence.rebuiltIfChanged(mergeSequence),
    Option.orElse(() =>
      Option.liftPredicate(MergeSequence.intoOf(mergeSequence), (into) => gainsLink(table, into))
    ),
    Option.map((toWrite) => withLinksLanded(table, toWrite)),
    Option.map((written) => ({ written, references: ResourceReferences.collect(written) }))
  )

/**
 * The writes of `mergeSequencesByRecordMergedInto`: under each record
 * merged into, what `writeOf` gives of its merge sequence. One `writeOf`
 * gives `None` for is absent.
 */
const fromMergeSequences = (
  mergeSequencesByRecordMergedInto: MergeSequencesByRecordMergedInto.Type,
  writeOf: (mergeSequence: MergeSequence.Type) => Option.Option<Write>
): Type => TextKeyedMap.filterMap(mergeSequencesByRecordMergedInto, writeOf)

/** What is written for each record `writes` hold a write for. */
const toValues = (writes: Type): readonly Write[] => TextKeyedMap.toValues(writes)

/** The resource `writes` holds as written for `into`; `None` when nothing is written for it. */
const writtenResourceFor = (
  writes: Type,
  into: FhirResourceWithId
): Option.Option<FhirResourceWithId> =>
  Option.map(TextKeyedMap.get(writes, into), ({ written }) => written)

export { fromMergeSequences, toValues, writeOfRecordMergedInto, writtenResourceFor }
export type { Type, Write }
