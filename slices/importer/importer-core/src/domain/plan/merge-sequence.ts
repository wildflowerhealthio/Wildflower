/**
 * A merge sequence: what each incoming record merging into one existing
 * record contributes, in merge order. And applying one: the existing record
 * with its contributions applied
 * ({@link existingWithContributionsApplied}), or rebuilt with them applied
 * when they change it ({@link rebuiltIfChanged}).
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
import { Array as Arr, type Data, HashSet, Option, Record, Schema } from 'effect'

import * as Contribution from './contribution.ts'

/**
 * The contributions to one existing record, in merge order
 * (`IncomingRecord.mergeOrder`): one per incoming record that merges into
 * it, and never none. A later contribution's taken fields win over an
 * earlier one's. The first one's `existing` is the record they are applied
 * to ({@link existingOf}), and the others name the same record.
 */
type Type = Arr.NonEmptyReadonlyArray<Contribution.Type>

/** A contribution that takes fields. */
type TakenFieldsContribution = Data.TaggedEnum.Value<Contribution.Type, 'TakenFields'>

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
 * The existing record `mergeSequence`'s contributions go to: the first
 * one's `existing`. The others name the same record, maybe through another
 * instance of its resource.
 */
const existingOf = (mergeSequence: Type): FhirResourceWithId =>
  Arr.headNonEmpty(mergeSequence).existing

/**
 * The resource the existing record's fields start from, and the
 * contributions that take fields over it. When one of them is a `Rewrite`,
 * that is the last rewrite's edit and the contributions after it. Otherwise
 * it is the existing record itself and every contribution.
 */
const baseOf = (
  mergeSequence: Type
): {
  readonly base: FhirResource
  readonly fieldContributions: readonly TakenFieldsContribution[]
} =>
  Option.match(Arr.findLastIndex(mergeSequence, Contribution.is('Rewrite')), {
    onNone: () => ({
      base: existingOf(mergeSequence),
      fieldContributions: Arr.filter(mergeSequence, Contribution.is('TakenFields')),
    }),
    onSome: (lastRewrite) => ({
      base: Contribution.resourceOf(Arr.unsafeGet(mergeSequence, lastRewrite)),
      fieldContributions: Arr.filter(
        mergeSequence.slice(lastRewrite + 1),
        Contribution.is('TakenFields')
      ),
    }),
  })

/** The existing record's own identifiers; none for a type with no `identifier` element. */
const ownIdentifiersOf = (
  mergeSequence: Type
): readonly IdentifierAndReference.IdentifierType[] => {
  const existing = existingOf(mergeSequence)
  return DetachedResource.hasIdentifier(existing) ? existing.identifier : []
}

/**
 * The existing record's identifiers once its contributions are applied. They
 * are its own, then each qualified identifier an incoming resource carries
 * that they lack (`IdentifierUnion.union`).
 */
const identifiersOf = (mergeSequence: Type): readonly IdentifierAndReference.IdentifierType[] =>
  IdentifierUnion.union(ownIdentifiersOf(mergeSequence), mergeSequence.map(Contribution.resourceOf))

const encodeIdentifier = Schema.encodeSync(IdentifierAndReference.IdentifierSchema)
const decodeStored = Schema.decodeUnknownSync(StoredResourceSchema)

/** The fields `contribution` takes from its incoming resource, as that resource's schema encodes them. */
const takenFieldsOf = ({
  incomingResource,
  fieldsTaken,
}: TakenFieldsContribution): Record.ReadonlyRecord<string, unknown> =>
  Record.filter(fieldsOf(incomingResource), (_, field) => HashSet.has(fieldsTaken, field))

/**
 * `fields` with the fields `contribution` takes laid over them
 * ({@link takenFieldsOf}); `fields` itself, the same object, when it takes
 * none.
 */
const withTakenFields = (
  fields: Record.ReadonlyRecord<string, unknown>,
  contribution: TakenFieldsContribution
): Record.ReadonlyRecord<string, unknown> =>
  HashSet.size(contribution.fieldsTaken) === 0
    ? fields
    : { ...fields, ...takenFieldsOf(contribution) }

/**
 * Whether the contributions change the existing record: one is a `Rewrite`,
 * one takes a field, or `identifiers`, its identifiers once they are applied,
 * hold one it lacks.
 */
const isChangedBy = (
  mergeSequence: Type,
  identifiers: readonly IdentifierAndReference.IdentifierType[]
): boolean =>
  mergeSequence.some(
    Contribution.match({
      TakenFields: ({ fieldsTaken }) => HashSet.size(fieldsTaken) > 0,
      Rewrite: () => true,
    })
  ) || identifiers.length > ownIdentifiersOf(mergeSequence).length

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
  mergeSequence: Type,
  identifiers: readonly IdentifierAndReference.IdentifierType[]
): FhirResourceWithId => {
  const existing = existingOf(mergeSequence)
  const { base, fieldContributions } = baseOf(mergeSequence)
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
const rebuiltIfChanged = (mergeSequence: Type): Option.Option<FhirResourceWithId> => {
  const identifiers = identifiersOf(mergeSequence)
  return isChangedBy(mergeSequence, identifiers)
    ? Option.some(rebuiltWith(mergeSequence, identifiers))
    : Option.none()
}

/**
 * The existing record `mergeSequence`'s contributions go to, with them
 * applied ({@link rebuiltIfChanged}). It is the existing record itself, the
 * same object, when they do not change it.
 */
const existingWithContributionsApplied = (mergeSequence: Type): FhirResourceWithId =>
  Option.getOrElse(rebuiltIfChanged(mergeSequence), () => existingOf(mergeSequence))

export { existingOf, existingWithContributionsApplied, rebuiltIfChanged }
export type { Type }
