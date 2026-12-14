/**
 * An incoming record: what an import says of one record, however many of its
 * file sets brought it.
 *
 * @packageDocumentation
 */
import { DetachedResource } from '@wildflowerhealthio/fhir-r4-adoption'
import { IdentifierUnion } from '@wildflowerhealthio/fhir-r4/clients'
import type { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import type { ResourceType } from '@wildflowerhealthio/fhir-r4/resources'
import type { FormatDecode, ProvisionalId } from '@wildflowerhealthio/importer-fundamentals'
import { Array as Arr, Data, Option, Order } from 'effect'

import type { FormatKind } from '../../formats/index.ts'
import * as PlacedResource from './placed-resource.ts'
import type * as RecordKey from './record-key.ts'
import * as RecordKeyed from './record-keyed.ts'

/**
 * One record of an import, as Group settles it from the placed resources
 * that are that record ({@link fromPlacedResources}).
 *
 * @remarks
 * What the record is comes from the one of them that prevails
 * ({@link lastDecodedElseLast}): `resource` but for its identifiers,
 * `isPlaceholder`, `provisionalId`, `title`, `sourceUrl` and `listedUnder`.
 * The last three fields have one entry per placed resource, or per file set.
 * Nothing after Group reads a placed resource of the record.
 *
 * A class, so that it is keyed (`RecordKeyed.Type`) and only
 * {@link fromPlacedResources} makes one.
 */
class IncomingRecord
  extends Data.Class<{
    /** What makes two placed resources this one record. */
    readonly key: RecordKey.Type
    /**
     * What the import says of the record: the resource of the placed resource
     * that prevails, carrying as well every qualified identifier another
     * decoded one carries and it lacks, after its own.
     */
    readonly resource: DetachedResource.Type
    /** Whether no file brought the record: every placed resource of it is a placeholder, built from a reference to it. */
    readonly isPlaceholder: boolean
    /** The id Place gave the record: that of the placed resource that prevails. */
    readonly provisionalId: ProvisionalId.Type
    /** The title the plan shows the record under. */
    readonly title: string
    /** The URL a source served the record at. */
    readonly sourceUrl: Option.Option<URL>
    /** The id of the file set the plan lists the record under: that of the placed resource that prevails. */
    readonly listedUnder: FormatDecode.Id<FormatKind>
    /** The id of every file set that brought the record, each once, in plan order. */
    readonly broughtBy: readonly FormatDecode.Id<FormatKind>[]
    /**
     * The literal reference each placed resource of the record has under its
     * provisional id, `<Type>/<id>`, in plan order: how the other resources of
     * that file set, a format's hooks and `meta.source` name the record.
     */
    readonly provisionalLiterals: Arr.NonEmptyReadonlyArray<string>
    /** The key the importer assigned each placed resource of the record, in plan order. */
    readonly importerAssignedKeys: Arr.NonEmptyReadonlyArray<string>
  }>
  implements RecordKeyed.Type
{
  /** The record's own key: the one every later step answers with. */
  [RecordKeyed.symbol](): RecordKey.Type {
    return this.key
  }
}

/** An incoming record ({@link IncomingRecord}). */
type Type = IncomingRecord

/**
 * The placed resource that prevails among those that are one record: the
 * last decoded one, in plan order, else, when every one is a placeholder,
 * the last one. A decoded one is one a file brought (`isPlaceholder` false).
 *
 * @remarks
 * A decoded resource says more than a placeholder does. Among decoded ones
 * the last wins, as a transaction bundle keeps the last entry under one id.
 * Their content is never compared, and what the others say is dropped but
 * for their identifiers ({@link withIdentifiersAdded}).
 */
const lastDecodedElseLast = (
  placedResources: Arr.NonEmptyReadonlyArray<PlacedResource.Type>
): PlacedResource.Type =>
  Option.getOrElse(
    Arr.findLast(placedResources, ({ isPlaceholder }) => !isPlaceholder),
    () => Arr.lastNonEmpty(placedResources)
  )

/**
 * The resource `to` with identifiers added from the placed resources `from`:
 * its own first, then each qualified identifier a decoded one of them
 * carries and it lacks (`IdentifierUnion.union`); `to` itself for a type with
 * no `identifier` element.
 *
 * @remarks
 * Each file that brings a record may know it by other identifiers. Only one
 * file's resource becomes the record ({@link lastDecodedElseLast}), so
 * without this the identifiers only the other files know would be lost, and
 * with them the references that name the record by one and the server
 * search that finds it by one.
 */
const withIdentifiersAdded = ({
  to,
  from,
}: {
  /** The resource that gains the identifiers, keeping its own first. */
  readonly to: DetachedResource.Type
  /** The placed resources that are the same record; a placeholder among them gives none. */
  readonly from: Arr.NonEmptyReadonlyArray<PlacedResource.Type>
}): DetachedResource.Type =>
  DetachedResource.hasIdentifier(to)
    ? {
        ...to,
        identifier: IdentifierUnion.union(
          to.identifier,
          from.filter(({ isPlaceholder }) => !isPlaceholder).map(({ resource }) => resource)
        ),
      }
    : to

/**
 * The record under `key` that `placedResources` are, in plan order: what the
 * one that prevails says of it ({@link lastDecodedElseLast}), with every
 * identifier, file set, provisional literal and importer-assigned key of
 * them all.
 */
const fromPlacedResources = (
  key: RecordKey.Type,
  placedResources: Arr.NonEmptyReadonlyArray<PlacedResource.Type>
): Type => {
  const prevailing = lastDecodedElseLast(placedResources)
  return new IncomingRecord({
    key,
    resource: withIdentifiersAdded({ to: prevailing.resource, from: placedResources }),
    isPlaceholder: prevailing.isPlaceholder,
    provisionalId: prevailing.provisionalId,
    title: prevailing.title,
    sourceUrl: prevailing.sourceUrl,
    listedUnder: prevailing.fileSetId,
    broughtBy: Arr.dedupe(placedResources.map(({ fileSetId }) => fileSetId)),
    provisionalLiterals: Arr.map(placedResources, PlacedResource.provisionalLiteralOf),
    importerAssignedKeys: Arr.map(
      placedResources,
      ({ importerAssignedKey }) => importerAssignedKey
    ),
  })
}

/** The id Place gave the record. */
const provisionalIdOf = (record: Type): ProvisionalId.Type => record.provisionalId

/** Whether no file brought the record: a reference only named it. */
const isPlaceholder = (record: Type): boolean => record.isPlaceholder

/**
 * The order records merge into one existing record in: decoded records
 * ({@link isPlaceholder} false) before placeholders, so a sort keeping equal
 * records in place (`Array.sort` is stable) leaves each group in plan order.
 *
 * @remarks
 * A decoded record says more than a placeholder does, and a placeholder is
 * written only when something written names it, so no merge a decoded
 * record makes may wait on one. Plan order itself does
 * not change: only the order in which the records merging into one
 * existing record are merged.
 */
const mergeOrder: Order.Order<Type> = Order.mapInput(Order.boolean, isPlaceholder)

/**
 * `values` in merge order ({@link mergeOrder}), each read as its record by
 * `recordOf`: decoded records first, placeholders after, each group
 * in the order `values` came in, which for values in plan order is plan order.
 */
const inMergeOrder = <A>(values: readonly A[], recordOf: (value: A) => Type): readonly A[] =>
  Arr.sort(values, Order.mapInput(mergeOrder, recordOf))

/** The title the plan shows the record under. */
const titleOf = (record: Type): string => record.title

/** The URL a source served the record at. */
const sourceUrlOf = (record: Type): Option.Option<URL> => record.sourceUrl

/** The record's resource type. */
const resourceTypeOf = (record: Type): ResourceType.Type => record.resource.resourceType

/** The literal reference to the record under `id`: `<Type>/<id>`. */
const literalReferenceUnder = (record: Type, id: string): string =>
  `${resourceTypeOf(record)}/${id}`

/**
 * The literal reference Place gives the record, `<Type>/<id>` under its
 * provisional id ({@link provisionalIdOf}).
 *
 * @remarks
 * A record keyed by its source URL has an id minted in each file set that
 * brought it (`provisionalLiterals` lists them all); the record is under
 * the id of the placed resource that prevails.
 */
const provisionalLiteralOf = (record: Type): string =>
  literalReferenceUnder(record, record.provisionalId.id)

/**
 * The literal reference a server copy of the record from an earlier import
 * sits under ({@link provisionalLiteralOf}), when its provisional id is
 * `Derived`.
 */
const literalReferenceIfDerived = (record: Type): Option.Option<string> =>
  Option.liftPredicate(provisionalLiteralOf(record), () => record.provisionalId._tag === 'Derived')

/**
 * The record's key identifier (`DetachedResource.keyIdentifierOf`); `None`
 * when it has none.
 */
const keyIdentifierOf = (
  record: Type
): Option.Option<IdentifierAndReference.QualifiedIdentifierType> =>
  DetachedResource.keyIdentifierOf(record.resource)

/** What the import says of the record: `resource`. */
const resourceOf = (record: Type): DetachedResource.Type => record.resource

export {
  fromPlacedResources,
  inMergeOrder,
  isPlaceholder,
  literalReferenceIfDerived,
  literalReferenceUnder,
  keyIdentifierOf,
  mergeOrder,
  resourceOf,
  resourceTypeOf,
  sourceUrlOf,
  provisionalIdOf,
  provisionalLiteralOf,
  titleOf,
}
export type { Type }
