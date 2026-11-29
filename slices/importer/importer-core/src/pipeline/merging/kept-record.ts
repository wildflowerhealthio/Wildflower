/**
 * A kept record: a server record an import merges its records into, with
 * those merges in the order they are made.
 *
 * @packageDocumentation
 */
import { DetachedResource } from '@wildflowerhealthio/fhir-r4-adoption'
import { encodedFieldsOf, IdentifierUnion } from '@wildflowerhealthio/fhir-r4/clients'
import { IdentifierAndReference, type ReferenceType } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  type FhirResource,
  type FhirResourceWithId,
  ResourceReferences,
  StoredResourceSchema,
} from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, HashMap, HashSet, Option, Order, Record, Schema } from 'effect'

import * as Memo from '../../memo.ts'
import { collectedReferencesOf } from '../7-resolve/collected-references.ts'
import { logicalReferenceOf } from '../7-resolve/logical-reference-of.ts'
import * as ReferenceTable from '../7-resolve/reference-table.ts'

/**
 * One merge into the kept record: the resource merged in, the top-level
 * fields taken from it, and whether that resource is the reviewer's edit,
 * which replaces the kept record's content whole.
 *
 * @remarks
 * A merge is an incoming record going into a record that is kept. The kept record keeps its id and gains the incoming record's
 * identifiers whatever is taken; its content changes only by the fields
 * taken, or by an edit.
 */
interface Merge {
  readonly resourceMergedIn: FhirResource
  readonly fieldsTaken: HashSet.HashSet<string>
  readonly isEdit: boolean
}

/** A kept record beside the merges into it, in the order they are made. */
interface Type {
  readonly kept: FhirResourceWithId
  readonly merges: readonly Merge[]
}

/** `kept` beside `merges`, the merges into it in the order they are made. */
const make = (kept: FhirResourceWithId, merges: readonly Merge[]): Type => ({ kept, merges })

/** `keptRecord` with `merge` made after its merges. */
const withMerge = (keptRecord: Type, merge: Merge): Type => ({
  ...keptRecord,
  merges: [...keptRecord.merges, merge],
})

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
  keptRecord: Type
): { readonly base: FhirResource; readonly fieldMerges: readonly Merge[] } =>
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
const ownIdentifiersOf = (keptRecord: Type): readonly IdentifierAndReference.IdentifierType[] =>
  DetachedResource.hasIdentifier(keptRecord.kept) ? keptRecord.kept.identifier : []

/**
 * The kept record's identifiers once its merges are made: its own, then each
 * qualified identifier a resource merged in carries that they lack
 * (`IdentifierUnion.union`).
 */
const identifiersOf = (keptRecord: Type): readonly IdentifierAndReference.IdentifierType[] =>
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
}: Merge): Record.ReadonlyRecord<string, unknown> =>
  Record.filter(fieldsOf(resourceMergedIn), (_, field) => HashSet.has(fieldsTaken, field))

/**
 * `fields` with the fields `merge` takes laid over them
 * ({@link takenFieldsOf}); `fields` itself, the same object, when it takes
 * none.
 */
const withTakenFields = (
  fields: Record.ReadonlyRecord<string, unknown>,
  merge: Merge
): Record.ReadonlyRecord<string, unknown> =>
  HashSet.size(merge.fieldsTaken) === 0 ? fields : { ...fields, ...takenFieldsOf(merge) }

/**
 * Whether the kept record's merges change it: one is an edit, one takes a
 * field, or `identifiers`, its identifiers once merged, hold one it lacks.
 */
const isChangedByMerges = (
  keptRecord: Type,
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
  keptRecord: Type,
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
const mergedKeyOf = (keptRecord: Type): Memo.Key => [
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
 * One of the module's two mutable values, its memos, private to it and
 * written only by {@link mergedOf}.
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
const mergedOf = (keptRecord: Type): Merged =>
  Memo.getOrWorkOut(mergedRecords, mergedKeyOf(keptRecord), () => {
    const identifiers = identifiersOf(keptRecord)
    const isChanged = isChangedByMerges(keptRecord, identifiers)
    return {
      resource: isChanged ? rebuiltWithMerges(keptRecord, identifiers) : keptRecord.kept,
      isChanged,
    }
  })

/** The kept record once its merges are made ({@link mergedOf}); the kept record itself when they do not change it. */
const asMerged = (keptRecord: Type): FhirResourceWithId => mergedOf(keptRecord).resource

/**
 * The link `heldReference` gains: the literal `table` lands it on, when it
 * is unlinked, naming its target by a type and a qualified identifier alone
 * with no literal (`LogicalReference.tryFromReference`). `None` for any
 * other reference, and for an unlinked one the table lands on a stub or
 * nowhere.
 */
const linkFor = (table: ReferenceTable.Type, heldReference: ReferenceType): Option.Option<string> =>
  Option.flatMap(logicalReferenceOf(heldReference), (unlinkedReference) =>
    ReferenceTable.literalReferenceFor(table, unlinkedReference)
  )

/** A link a reference of a resource gains: the reference's path, and the literal it gains ({@link linkFor}). */
interface Link {
  readonly path: string
  readonly link: string
}

/**
 * The links `table` gives `resource`'s references: one for each unlinked
 * reference it lands on a literal ({@link linkFor}), in the order
 * `resource` holds them.
 */
const linksOf = (table: ReferenceTable.Type, resource: FhirResourceWithId): readonly Link[] =>
  Arr.filterMap(collectedReferencesOf(resource), ({ path, reference: heldReference }) =>
    Option.map(linkFor(table, heldReference), (link) => ({ path, link }))
  )

/**
 * `resource` with each reference `links` names by its path given its link,
 * keeping its `type`, `identifier` and `display`; every other reference as
 * it is. So the links are completed and nothing the server record says is
 * replaced.
 */
const withLinksLanded = (
  resource: FhirResourceWithId,
  links: readonly Link[]
): FhirResourceWithId => {
  const linkByPath = HashMap.fromIterable(links.map(({ path, link }) => [path, link] as const))
  return ResourceReferences.mapReferences(resource, (heldReference, path) =>
    Option.match(HashMap.get(linkByPath, path), {
      onNone: () => heldReference,
      onSome: (link) => ({ ...heldReference, reference: link }),
    })
  )
}

/**
 * What is written for each kept record as merged, by the record as merged,
 * whether its merges change it, and its links.
 *
 * @remarks
 * One of the module's two mutable values, its memos, private to it and
 * written only by {@link writtenOf}.
 */
const writtenRecords = Memo.make<Option.Option<FhirResourceWithId>>()

/**
 * What is written for the kept record: the record as merged
 * ({@link mergedOf}) with its links landed by `table`
 * ({@link withLinksLanded}); `None` when its merges do not change it and no
 * reference gains its link.
 *
 * @remarks
 * Links are always added, as identifiers are: whatever fields its merges
 * take, a kept record is linked to the records and server records its
 * unlinked references land on. A display alone writes nothing. The record
 * as merged, the same object, with the same links gives the same write.
 */
const writtenOf = (
  table: ReferenceTable.Type,
  keptRecord: Type
): Option.Option<FhirResourceWithId> => {
  const { resource, isChanged } = mergedOf(keptRecord)
  const links = linksOf(table, resource)
  return Memo.getOrWorkOut(writtenRecords, [resource, JSON.stringify([isChanged, links])], () =>
    isChanged || Arr.isNonEmptyReadonlyArray(links)
      ? Option.some(withLinksLanded(resource, links))
      : Option.none()
  )
}

export { asMerged, make, withMerge, writtenOf }
export type { Merge, Type }
