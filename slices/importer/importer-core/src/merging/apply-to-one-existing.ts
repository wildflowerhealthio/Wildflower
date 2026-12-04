/**
 * Applying contributions to one existing record: the record with them
 * applied ({@link existingWithContributionsApplied}), or rebuilt with them
 * applied when they change it ({@link rebuiltIfChanged}). Each function
 * takes the contributions to one existing record
 * ({@link ContributionsToOne}).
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
import { Array as Arr, HashSet, Option, Record, Schema } from 'effect'

import type * as Contribution from './contribution.ts'

/**
 * The contributions to one existing record: a non-empty list in merge
 * order. The first one's `existing` is the record they are applied to
 * ({@link existingOf}), and the others name the same record.
 */
type ContributionsToOne = Arr.NonEmptyReadonlyArray<Contribution.Type>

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
const existingOf = (contributionsToOne: ContributionsToOne): FhirResourceWithId =>
  Arr.headNonEmpty(contributionsToOne).existing

/**
 * The resource the existing record's fields start from, and the
 * contributions that take fields over it. When one of them is an edit, that
 * is the last edit and the contributions after it. Otherwise it is the
 * existing record itself and every contribution.
 */
const baseOf = (
  contributionsToOne: ContributionsToOne
): { readonly base: FhirResource; readonly fieldContributions: readonly Contribution.Type[] } =>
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
  contributionsToOne: ContributionsToOne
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
  contributionsToOne: ContributionsToOne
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
}: Contribution.Type): Record.ReadonlyRecord<string, unknown> =>
  Record.filter(fieldsOf(incomingResource), (_, field) => HashSet.has(fieldsTaken, field))

/**
 * `fields` with the fields `contribution` takes laid over them
 * ({@link takenFieldsOf}); `fields` itself, the same object, when it takes
 * none.
 */
const withTakenFields = (
  fields: Record.ReadonlyRecord<string, unknown>,
  contribution: Contribution.Type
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
  contributionsToOne: ContributionsToOne,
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
  contributionsToOne: ContributionsToOne,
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

/**
 * The existing record rebuilt with its contributions applied
 * ({@link rebuiltWith}), when they change it ({@link isChangedBy}). Its
 * identifiers gain every qualified identifier an incoming resource carries
 * that it lacks ({@link identifiersOf}). `None` when the contributions do not
 * change it.
 *
 * @remarks
 * The identifiers with the contributions applied are read once. They tell
 * whether the contributions change it, and the rebuilt record carries them.
 *
 * @throws When the result does not decode as a stored resource. It is built
 *   from decoded resources of one type, so that is a defect.
 */
const rebuiltIfChanged = (
  contributionsToOne: ContributionsToOne
): Option.Option<FhirResourceWithId> => {
  const identifiers = identifiersOf(contributionsToOne)
  return isChangedBy(contributionsToOne, identifiers)
    ? Option.some(rebuiltWith(contributionsToOne, identifiers))
    : Option.none()
}

/**
 * The existing record `contributionsToOne` go to, with them applied
 * ({@link rebuiltIfChanged}). It is the existing record itself, the same
 * object, when they do not change it.
 *
 * @param contributionsToOne - The contributions to one existing record, in
 *   merge order
 */
const existingWithContributionsApplied = (
  contributionsToOne: ContributionsToOne
): FhirResourceWithId =>
  Option.getOrElse(rebuiltIfChanged(contributionsToOne), () => existingOf(contributionsToOne))

export { existingOf, existingWithContributionsApplied, rebuiltIfChanged }
export type { ContributionsToOne }
