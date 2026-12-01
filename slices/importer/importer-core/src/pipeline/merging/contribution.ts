/**
 * A contribution: what one incoming record brings to the existing record it
 * merges into. Also the existing record with every contribution to it
 * applied, and what is written for it.
 *
 * @packageDocumentation
 */
import { DetachedResource } from '@wildflowerhealthio/fhir-r4-adoption'
import { encodedFieldsOf, IdentifierUnion } from '@wildflowerhealthio/fhir-r4/clients'
import { IdentifierAndReference, type ReferenceType } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  type FhirResource,
  type FhirResourceWithId,
  LogicalReference,
  ResourceReferences,
  StoredResourceSchema,
} from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, HashSet, Option, Record, Schema } from 'effect'

import * as ReferenceTable from '../7-resolve/reference-table.ts'

/**
 * What one incoming record brings to `existing`, the existing record it
 * merges into. `incomingResource` is the resource it brings, and
 * `fieldsTaken` the top-level fields taken from it. `isEdit` says whether
 * that resource is the reviewer's edit. An edit replaces the existing
 * record's content whole.
 *
 * @remarks
 * The existing record keeps its id and gains the incoming resource's
 * identifiers whatever is taken, so a merge that takes no field still
 * contributes. Its content changes only by the fields taken, or by an edit.
 */
interface Type {
  readonly existing: FhirResourceWithId
  readonly incomingResource: FhirResource
  readonly fieldsTaken: HashSet.HashSet<string>
  readonly isEdit: boolean
}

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
 * The existing record `contributionsToOne` go to: the first one's
 * `existing`. The others name the same record, maybe through another copy
 * of its resource.
 */
const existingOf = (contributionsToOne: Arr.NonEmptyReadonlyArray<Type>): FhirResourceWithId =>
  Arr.headNonEmpty(contributionsToOne).existing

/**
 * The resource the existing record's fields start from, and the
 * contributions that take fields over it. When one of them is an edit, that
 * is the last edit and the contributions after it. Otherwise it is the
 * existing record itself and every contribution.
 */
const baseOf = (
  contributionsToOne: Arr.NonEmptyReadonlyArray<Type>
): { readonly base: FhirResource; readonly fieldContributions: readonly Type[] } =>
  Option.match(
    Arr.findLastIndex(contributionsToOne, ({ isEdit }) => isEdit),
    {
      onNone: () => ({
        base: existingOf(contributionsToOne),
        fieldContributions: contributionsToOne,
      }),
      onSome: (lastEdit) => ({
        base: Arr.unsafeGet(contributionsToOne, lastEdit).incomingResource,
        fieldContributions: contributionsToOne.slice(lastEdit + 1),
      }),
    }
  )

/** The existing record's own identifiers; none for a type with no `identifier` element. */
const ownIdentifiersOf = (
  contributionsToOne: Arr.NonEmptyReadonlyArray<Type>
): readonly IdentifierAndReference.IdentifierType[] => {
  const existing = existingOf(contributionsToOne)
  return DetachedResource.hasIdentifier(existing) ? existing.identifier : []
}

/**
 * The existing record's identifiers once its contributions are applied. They
 * are its own, then each qualified identifier an incoming resource carries
 * that they lack (`IdentifierUnion.union`).
 */
const identifiersOf = (
  contributionsToOne: Arr.NonEmptyReadonlyArray<Type>
): readonly IdentifierAndReference.IdentifierType[] =>
  IdentifierUnion.union(
    ownIdentifiersOf(contributionsToOne),
    contributionsToOne.map(({ incomingResource }) => incomingResource)
  )

const encodeIdentifier = Schema.encodeSync(IdentifierAndReference.IdentifierSchema)
const decodeStored = Schema.decodeUnknownSync(StoredResourceSchema)

/** The fields `contribution` takes from its incoming resource, as that resource's schema encodes them. */
const takenFieldsOf = ({
  incomingResource,
  fieldsTaken,
}: Type): Record.ReadonlyRecord<string, unknown> =>
  Record.filter(fieldsOf(incomingResource), (_, field) => HashSet.has(fieldsTaken, field))

/**
 * `fields` with the fields `contribution` takes laid over them
 * ({@link takenFieldsOf}); `fields` itself, the same object, when it takes
 * none.
 */
const withTakenFields = (
  fields: Record.ReadonlyRecord<string, unknown>,
  contribution: Type
): Record.ReadonlyRecord<string, unknown> =>
  HashSet.size(contribution.fieldsTaken) === 0
    ? fields
    : { ...fields, ...takenFieldsOf(contribution) }

/**
 * Whether the contributions change the existing record: one is an edit, one
 * takes a field, or `identifiers`, its identifiers once they are applied,
 * hold one it lacks.
 */
const isChangedBy = (
  contributionsToOne: Arr.NonEmptyReadonlyArray<Type>,
  identifiers: readonly IdentifierAndReference.IdentifierType[]
): boolean =>
  contributionsToOne.some(({ isEdit, fieldsTaken }) => isEdit || HashSet.size(fieldsTaken) > 0) ||
  identifiers.length > ownIdentifiersOf(contributionsToOne).length

/**
 * The existing record rebuilt with its contributions applied, under its own
 * id and carrying `identifiers`. Its fields start from the last edit's, else
 * its own ({@link baseOf}). The taken fields of each contribution after that
 * are laid over them in order, and later ones win ({@link withTakenFields}).
 *
 * @throws When the result does not decode as a stored resource. It is built
 *   from decoded resources of one type, so that is a defect.
 */
const rebuiltWith = (
  contributionsToOne: Arr.NonEmptyReadonlyArray<Type>,
  identifiers: readonly IdentifierAndReference.IdentifierType[]
): FhirResourceWithId => {
  const existing = existingOf(contributionsToOne)
  const { base, fieldContributions } = baseOf(contributionsToOne)
  return decodeStored({
    ...Arr.reduce(fieldContributions, fieldsOf(base), withTakenFields),
    ...(DetachedResource.hasIdentifier(existing)
      ? { identifier: identifiers.map((identifier) => encodeIdentifier(identifier)) }
      : {}),
    id: existing.id,
  })
}

/** An existing record with its contributions applied, beside whether they change it. */
interface Applied {
  /** The existing record with its contributions applied; the existing record itself, the same object, when they do not change it. */
  readonly resource: FhirResourceWithId
  /** Whether a contribution is an edit, takes a field, or brings an identifier the existing record lacks. */
  readonly isChanged: boolean
}

/**
 * The existing record with its contributions applied, and whether they
 * change it. Its fields are rebuilt from its contributions
 * ({@link rebuiltWith}). Its identifiers gain every qualified identifier an
 * incoming resource carries that it lacks ({@link identifiersOf}).
 *
 * @remarks
 * An existing record no contribution changes is not rebuilt: its `resource`
 * is the existing record itself. The identifiers with the contributions
 * applied are read once, for both answers.
 *
 * @throws When the result does not decode as a stored resource. It is built
 *   from decoded resources of one type, so that is a defect.
 */
const appliedOf = (contributionsToOne: Arr.NonEmptyReadonlyArray<Type>): Applied => {
  const identifiers = identifiersOf(contributionsToOne)
  const isChanged = isChangedBy(contributionsToOne, identifiers)
  return {
    resource: isChanged
      ? rebuiltWith(contributionsToOne, identifiers)
      : existingOf(contributionsToOne),
    isChanged,
  }
}

/**
 * The existing record `contributionsToOne` go to with them applied
 * ({@link appliedOf}); the existing record itself when they do not change
 * it.
 *
 * @param contributionsToOne - The contributions to one existing record, in
 *   merge order
 */
const existingWithContributionsApplied = (
  contributionsToOne: Arr.NonEmptyReadonlyArray<Type>
): FhirResourceWithId => appliedOf(contributionsToOne).resource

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
 * What is written for the existing record `contributionsToOne` go to. That
 * is the existing record with them applied ({@link appliedOf}), its links
 * landed by `table` ({@link withLinksLanded}). `None` when they do not
 * change it and no reference gains its link.
 *
 * @remarks
 * Links are always added, as identifiers are. Whatever fields its
 * contributions take, an existing record is linked to the records and
 * server records its unlinked references land on. A display alone writes
 * nothing.
 */
const writtenOf = (
  table: ReferenceTable.Type,
  contributionsToOne: Arr.NonEmptyReadonlyArray<Type>
): Option.Option<FhirResourceWithId> => {
  const { resource, isChanged } = appliedOf(contributionsToOne)
  return isChanged || gainsLink(table, resource)
    ? Option.some(withLinksLanded(table, resource))
    : Option.none()
}

export { existingWithContributionsApplied, writtenOf }
export type { Type }
