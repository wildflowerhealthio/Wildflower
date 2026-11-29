/**
 * An incoming record: one record of an import, under its key, beside every
 * copy of it the import's file sets brought.
 *
 * @packageDocumentation
 */
import { DetachedResource } from '@wildflowerhealthio/fhir-r4-adoption'
import { IdentifierUnion } from '@wildflowerhealthio/fhir-r4/clients'
import type { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import type { ResourceType } from '@wildflowerhealthio/fhir-r4/resources'
import { groupInOrder } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Option, Order } from 'effect'

import type * as FileSetOrigin from '../3-place/file-set-origin.ts'
import * as PlacedResource from '../3-place/placed-resource.ts'
import type * as RecordKey from './record-key.ts'

/**
 * One record's key beside every copy of it, in plan order, the copy that is
 * the record ({@link recordCopyOf}) and the record's resource
 * ({@link resourceOf}), each decided once when the record is built
 * ({@link fromCopies}).
 */
interface Type {
  readonly key: RecordKey.Type
  readonly copies: Arr.NonEmptyReadonlyArray<PlacedResource.Type>
  readonly recordCopy: PlacedResource.Type
  readonly resource: DetachedResource.Type
}

/**
 * The copy that is the record among `copies`: the last decoded copy in plan
 * order, else, when every copy is a placeholder, the last one.
 *
 * @remarks
 * A decoded copy says more than a placeholder does. Among decoded copies
 * the last wins, as a transaction bundle keeps the last entry under one id.
 */
const recordCopyAmong = (
  copies: Arr.NonEmptyReadonlyArray<PlacedResource.Type>
): PlacedResource.Type =>
  Option.getOrElse(
    Arr.findLast(copies, (copy) => !copy.isPlaceholder),
    () => Arr.lastNonEmpty(copies)
  )

/**
 * The record's resource among `copies`: `recordCopy`'s, carrying as well
 * every qualified identifier another decoded copy carries and it lacks,
 * after its own (`IdentifierUnion.union`).
 */
const resourceAmong = (
  copies: Arr.NonEmptyReadonlyArray<PlacedResource.Type>,
  recordCopy: PlacedResource.Type
): DetachedResource.Type => {
  const { resource } = recordCopy
  return DetachedResource.hasIdentifier(resource)
    ? {
        ...resource,
        identifier: IdentifierUnion.union(
          resource.identifier,
          copies.filter((copy) => !copy.isPlaceholder).map((copy) => copy.resource)
        ),
      }
    : resource
}

/** The record under `key` of `copies`, its record copy and its resource decided. */
const ofCopies = (
  key: RecordKey.Type,
  copies: Arr.NonEmptyReadonlyArray<PlacedResource.Type>
): Type => {
  const recordCopy = recordCopyAmong(copies)
  return { key, copies, recordCopy, resource: resourceAmong(copies, recordCopy) }
}

/**
 * The records `copies` are copies of, each where its first copy is, each
 * record's copies in the order of `copies`.
 */
const fromCopies = (copies: readonly PlacedResource.Type[]): readonly Type[] =>
  groupInOrder(copies, PlacedResource.recordKeyOf).map(({ key, items }) => ofCopies(key, items))

/**
 * The copy that is the record: the last decoded copy in plan order, else,
 * when every copy is a placeholder, the last one ({@link recordCopyAmong}).
 */
const recordCopyOf = (record: Type): PlacedResource.Type => record.recordCopy

/** The id Place gave the record: its record copy's ({@link recordCopyOf}). */
const provisionalIdOf = (record: Type): PlacedResource.ProvisionalId =>
  recordCopyOf(record).provisionalId

/** Whether every copy of the record is a placeholder: no file decoded it, a reference only named it. */
const isPlaceholder = (record: Type): boolean => recordCopyOf(record).isPlaceholder

/**
 * The order records merge into one kept record in: decoded records
 * ({@link isPlaceholder} false) before placeholders, so a sort keeping equal
 * records in place (`Array.sort` is stable) leaves each group in plan order.
 *
 * @remarks
 * A decoded record says more than a placeholder does, as a decoded
 * copy does ({@link recordCopyOf}), and a placeholder is written only
 * when something written names it, so no merge a decoded record makes may
 * wait on one. Plan order itself does not change: only the order in which
 * the records merging into one kept record are merged.
 */
const mergeOrder: Order.Order<Type> = Order.mapInput(Order.boolean, isPlaceholder)

/**
 * `values` in merge order ({@link mergeOrder}), each read as its record by
 * `recordOf`: decoded records first, placeholders after, each group in the
 * order `values` came in, which for values in plan order is plan order.
 */
const inMergeOrder = <A>(values: readonly A[], recordOf: (value: A) => Type): readonly A[] =>
  Arr.sort(values, Order.mapInput(mergeOrder, recordOf))

/** The title the plan shows the record under: its record copy's. */
const titleOf = (record: Type): string => recordCopyOf(record).title

/** The URL a source served the record at: its record copy's (`PlacedResource.Type`'s `sourceUrl`). */
const sourceUrlOf = (record: Type): Option.Option<URL> => recordCopyOf(record).sourceUrl

/** The file set the record is listed under: its record copy's origin. */
const originOf = (record: Type): FileSetOrigin.Type => recordCopyOf(record).origin

/** The record's resource type: its record copy's. */
const resourceTypeOf = (record: Type): ResourceType.Type =>
  recordCopyOf(record).resource.resourceType

/** The literal reference to the record under `id`: `<Type>/<id>`. */
const literalReferenceUnder = (record: Type, id: string): string =>
  `${resourceTypeOf(record)}/${id}`

/**
 * The literal reference Place gives the record, `<Type>/<id>`
 * under its record copy's provisional id ({@link provisionalIdOf}): how a format's hooks
 * and `meta.source` name it.
 *
 * @remarks
 * The copies of a record keyed by its source URL each have the id minted in
 * their own file set; the record is under its record copy's.
 */
const provisionalLiteralOf = (record: Type): string =>
  PlacedResource.provisionalLiteralOf(recordCopyOf(record))

/**
 * The literal reference a stored copy of the record from an earlier import
 * sits under ({@link provisionalLiteralOf}), when its record copy's provisional id is
 * `Derived`.
 */
const literalReferenceIfDerived = (record: Type): Option.Option<string> =>
  Option.liftPredicate(provisionalLiteralOf(record), () =>
    PlacedResource.hasDerivedProvisionalId(recordCopyOf(record))
  )

/**
 * The record's key identifier: its record copy's
 * (`DetachedResource.keyIdentifierOf`); `None` when it has none.
 */
const keyIdentifierOf = (
  record: Type
): Option.Option<IdentifierAndReference.QualifiedIdentifierType> =>
  DetachedResource.keyIdentifierOf(recordCopyOf(record).resource)

/**
 * The record's resource: its record copy's ({@link recordCopyOf}), carrying
 * as well every qualified identifier another decoded copy carries and it
 * lacks, after its own ({@link resourceAmong}).
 */
const resourceOf = (record: Type): DetachedResource.Type => record.resource

export {
  fromCopies,
  inMergeOrder,
  isPlaceholder,
  literalReferenceIfDerived,
  literalReferenceUnder,
  keyIdentifierOf,
  mergeOrder,
  originOf,
  resourceOf,
  resourceTypeOf,
  sourceUrlOf,
  provisionalIdOf,
  provisionalLiteralOf,
  titleOf,
}
export type { Type }
