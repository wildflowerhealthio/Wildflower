/**
 * A kept record as merged: the record once its merges are made, beside
 * whether they change it.
 *
 * @packageDocumentation
 */
import { DetachedResource } from '@wildflowerhealthio/fhir-r4-adoption'
import { encodedFieldsOf, IdentifierUnion } from '@wildflowerhealthio/fhir-r4/clients'
import { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  type FhirResource,
  type FhirResourceWithId,
  StoredResourceSchema,
} from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, HashSet, Option, Order, Record, Schema } from 'effect'

import * as Memo from '../../memo.ts'
import type * as KeptRecord from './kept-record.ts'

/**
 * `resource`'s every top-level field as its schema encodes it.
 *
 * @throws When `resource` does not encode through its own schema. Every
 *   resource here was decoded by that schema, so that is a defect.
 */
const fieldsOf = (resource: FhirResource): Record.ReadonlyRecord<string, unknown> =>
  Option.getOrThrowWith(
    encodedFieldsOf(resource),
    () => new Error(`A decoded ${resource.resourceType} does not encode through its schema`)
  )

/**
 * The resource the kept record's fields start from, and the merges that take
 * fields over it: the last edit and the merges after it, else the kept
 * record itself and every merge.
 */
const baseOf = (
  keptRecord: KeptRecord.Type
): { readonly base: FhirResource; readonly fieldMerges: readonly KeptRecord.Merge[] } =>
  Option.match(
    Arr.findLastIndex(keptRecord.merges, ({ isEdit }) => isEdit),
    {
      onNone: () => ({ base: keptRecord.kept, fieldMerges: keptRecord.merges }),
      onSome: (lastEdit) => ({
        base: Arr.unsafeGet(keptRecord.merges, lastEdit).resourceMergedIn,
        fieldMerges: keptRecord.merges.slice(lastEdit + 1),
      }),
    }
  )

/** The kept record's own identifiers; none for a type with no `identifier` element. */
const ownIdentifiersOf = (
  keptRecord: KeptRecord.Type
): readonly IdentifierAndReference.IdentifierType[] =>
  DetachedResource.hasIdentifier(keptRecord.kept) ? keptRecord.kept.identifier : []

/**
 * The kept record's identifiers once its merges are made: its own, then each
 * qualified identifier a resource merged in carries that they lack
 * (`IdentifierUnion.union`).
 */
const identifiersOf = (
  keptRecord: KeptRecord.Type
): readonly IdentifierAndReference.IdentifierType[] =>
  IdentifierUnion.union(
    ownIdentifiersOf(keptRecord),
    keptRecord.merges.map(({ resourceMergedIn }) => resourceMergedIn)
  )

const encodeIdentifier = Schema.encodeSync(IdentifierAndReference.IdentifierSchema)
const decodeStored = Schema.decodeUnknownSync(StoredResourceSchema)

/** The fields `merge` takes from the resource it merges in, as that resource's schema encodes them. */
const takenFieldsOf = ({
  resourceMergedIn,
  fieldsTaken,
}: KeptRecord.Merge): Record.ReadonlyRecord<string, unknown> =>
  Record.filter(fieldsOf(resourceMergedIn), (_, field) => HashSet.has(fieldsTaken, field))

/**
 * `fields` with the fields `merge` takes laid over them
 * ({@link takenFieldsOf}); `fields` itself, the same object, when it takes
 * none.
 */
const withTakenFields = (
  fields: Record.ReadonlyRecord<string, unknown>,
  merge: KeptRecord.Merge
): Record.ReadonlyRecord<string, unknown> =>
  HashSet.size(merge.fieldsTaken) === 0 ? fields : { ...fields, ...takenFieldsOf(merge) }

/**
 * Whether the kept record's merges change it: one is an edit, one takes a
 * field, or `identifiers`, its identifiers once merged, hold one it lacks.
 */
const isChangedByMerges = (
  keptRecord: KeptRecord.Type,
  identifiers: readonly IdentifierAndReference.IdentifierType[]
): boolean =>
  keptRecord.merges.some(({ isEdit, fieldsTaken }) => isEdit || HashSet.size(fieldsTaken) > 0) ||
  identifiers.length > ownIdentifiersOf(keptRecord).length

/**
 * The kept record rebuilt with its merges made, under its own id, carrying
 * `identifiers`: the last edit's fields, else its own, with the taken fields
 * of each merge after that laid over them in order, later ones winning
 * ({@link withTakenFields}).
 *
 * @throws When the result does not decode as a stored resource. It is built
 *   from decoded resources of one type, so that is a defect.
 */
const rebuiltWithMerges = (
  keptRecord: KeptRecord.Type,
  identifiers: readonly IdentifierAndReference.IdentifierType[]
): FhirResourceWithId => {
  const { base, fieldMerges } = baseOf(keptRecord)
  return decodeStored({
    ...Arr.reduce(fieldMerges, fieldsOf(base), withTakenFields),
    ...(DetachedResource.hasIdentifier(keptRecord.kept)
      ? { identifier: identifiers.map((identifier) => encodeIdentifier(identifier)) }
      : {}),
    id: keptRecord.kept.id,
  })
}

/** A kept record once its merges are made, beside whether they change it. */
interface Merged {
  /** The kept record as merged; the kept record itself, the same object, when its merges do not change it. */
  readonly resource: FhirResourceWithId
  /** Whether a merge is an edit, takes a field, or brings an identifier the kept record lacks. */
  readonly isChanged: boolean
}

/**
 * What a kept record as merged is worked out from, as a memo's key: the kept
 * record, then each merge's resource and, as one string, whether it is an
 * edit and the fields it takes.
 */
const mergedKeyOf = (keptRecord: KeptRecord.Type): Memo.Key => [
  keptRecord.kept,
  ...keptRecord.merges.flatMap(({ resourceMergedIn, fieldsTaken, isEdit }) => [
    resourceMergedIn,
    JSON.stringify([isEdit, Arr.sort(HashSet.toValues(fieldsTaken), Order.string)]),
  ]),
]

/**
 * Each kept record as merged, by what it is worked out from
 * ({@link mergedKeyOf}).
 *
 * @remarks
 * The one mutable value of the module, private to it and written only by
 * {@link mergedOf}.
 */
const mergedRecords = Memo.make<Merged>()

/**
 * The kept record once its merges are made, under its own id, and whether
 * they change it: the last edit's fields, else its own, with the taken
 * fields of each merge after that laid over them in order, later ones
 * winning ({@link withTakenFields}), and its identifiers joined with every
 * qualified identifier a resource merged in carries that it lacks
 * ({@link identifiersOf}).
 *
 * @remarks
 * A kept record no merge changes is not rebuilt: its `resource` is the kept
 * record itself. The identifiers once merged are worked out once, for both
 * answers. The same kept resource with merges of the same resources, taking
 * the same fields and edits alike, gives the same object each time.
 *
 * @throws When the result does not decode as a stored resource. It is built
 *   from decoded resources of one type, so that is a defect.
 */
const mergedOf = (keptRecord: KeptRecord.Type): Merged =>
  Memo.getOrWorkOut(mergedRecords, mergedKeyOf(keptRecord), () => {
    const identifiers = identifiersOf(keptRecord)
    const isChanged = isChangedByMerges(keptRecord, identifiers)
    return {
      resource: isChanged ? rebuiltWithMerges(keptRecord, identifiers) : keptRecord.kept,
      isChanged,
    }
  })

export { mergedOf }
export type { Merged }
