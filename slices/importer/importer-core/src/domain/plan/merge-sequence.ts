/**
 * A merge sequence: what each incoming record merging into one existing
 * record contributes, in merge order. And applying one: the existing record
 * with its contributions applied
 * ({@link existingWithContributionsApplied}), or rebuilt with them applied
 * when they change it ({@link rebuiltIfChanged}). The contributions are
 * applied one at a time ({@link Applied}), so a caller that holds what the
 * contributions ahead gave applies only the next one.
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

import * as Contribution from './contribution.ts'

/**
 * The contributions to one existing record, in merge order
 * (`IncomingRecord.mergeOrder`): one per incoming record that merges into
 * it, and never none. A later contribution's taken fields win over an
 * earlier one's. The first one's `existing` is the record they are applied
 * to ({@link existingOf}), and the others name the same record.
 */
type Type = Arr.NonEmptyReadonlyArray<Contribution.Type>

/** A resource's every top-level field as its schema encodes it: {@link fieldsOf}, or a reader that gives back what it read before. */
type FieldsReader = (resource: FhirResource) => Record.ReadonlyRecord<string, unknown>

/**
 * The existing record with the contributions so far applied, not yet
 * rebuilt.
 *
 * - `existing`: the record they go to.
 * - `base`: the resource its fields start from, the last `Rewrite`'s edit,
 *   else `existing` itself.
 * - `takenFields`: the fields each `TakenFields` contribution after `base`
 *   takes, laid over each other in order, later ones winning.
 * - `identifiers`: its own, then each qualified identifier a contribution's
 *   resource carries that they lack (`IdentifierUnion.missingFrom`).
 * - `isContentChanged`: whether a contribution is a `Rewrite` or takes a
 *   field.
 */
interface Applied {
  readonly existing: FhirResourceWithId
  readonly base: FhirResource
  readonly takenFields: Record.ReadonlyRecord<string, unknown>
  readonly identifiers: readonly IdentifierAndReference.IdentifierType[]
  readonly isContentChanged: boolean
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
 * The existing record `mergeSequence`'s contributions go to: the first
 * one's `existing`. The others name the same record, maybe through another
 * instance of its resource.
 */
const existingOf = (mergeSequence: Type): FhirResourceWithId =>
  Arr.headNonEmpty(mergeSequence).existing

/** `existing`'s own identifiers; none for a type with no `identifier` element. */
const ownIdentifiersOf = (
  existing: FhirResourceWithId
): readonly IdentifierAndReference.IdentifierType[] =>
  DetachedResource.hasIdentifier(existing) ? existing.identifier : []

/** `existing` with no contribution applied yet. */
const nothingAppliedTo = (existing: FhirResourceWithId): Applied => ({
  existing,
  base: existing,
  takenFields: {},
  identifiers: ownIdentifiersOf(existing),
  isContentChanged: false,
})

/**
 * `applied` with `contribution`, the next in merge order, applied too. A
 * `Rewrite` puts its edit in place of the fields so far. `TakenFields` lays
 * the fields it takes from its incoming resource, as `readFields` reads it,
 * over those taken so far; one that takes none leaves them the same object.
 * Either adds each qualified identifier its resource carries that the
 * identifiers so far lack.
 */
const withContributionApplied = (
  readFields: FieldsReader,
  applied: Applied,
  contribution: Contribution.Type
): Applied => {
  const identifiers = [
    ...applied.identifiers,
    ...IdentifierUnion.missingFrom(applied.identifiers, Contribution.resourceOf(contribution)),
  ]
  return Contribution.match(contribution, {
    Rewrite: ({ edit }) => ({
      existing: applied.existing,
      base: edit,
      takenFields: {},
      identifiers,
      isContentChanged: true,
    }),
    TakenFields: ({ incomingResource, fieldsTaken }) =>
      HashSet.size(fieldsTaken) === 0
        ? { ...applied, identifiers }
        : {
            existing: applied.existing,
            base: applied.base,
            takenFields: {
              ...applied.takenFields,
              ...Record.filter(readFields(incomingResource), (_, field) =>
                HashSet.has(fieldsTaken, field)
              ),
            },
            identifiers,
            isContentChanged: true,
          },
  })
}

/** `mergeSequence`'s contributions applied to its existing record in order ({@link withContributionApplied}). */
const appliedOf = (readFields: FieldsReader, mergeSequence: Type): Applied =>
  Arr.reduce(mergeSequence, nothingAppliedTo(existingOf(mergeSequence)), (applied, contribution) =>
    withContributionApplied(readFields, applied, contribution)
  )

const encodeIdentifier = Schema.encodeSync(IdentifierAndReference.IdentifierSchema)
const decodeStored = Schema.decodeUnknownSync(StoredResourceSchema)

/**
 * The existing record rebuilt from `applied`, when the contributions change
 * it: one is a `Rewrite`, one takes a field, or they add an identifier.
 * Under its own id, its fields are its base's, as `readFields` reads them,
 * with the taken fields laid over them, and it carries the identifiers with
 * the contributions applied. `None` when the contributions do not change
 * it.
 *
 * @throws When the result does not decode as a stored resource. It is built
 *   from decoded resources of one type, so that is a defect.
 */
const rebuiltIfChangedFrom = (
  readFields: FieldsReader,
  { existing, base, takenFields, identifiers, isContentChanged }: Applied
): Option.Option<FhirResourceWithId> =>
  isContentChanged || identifiers.length > ownIdentifiersOf(existing).length
    ? Option.some(
        decodeStored({
          ...readFields(base),
          ...takenFields,
          ...(DetachedResource.hasIdentifier(existing)
            ? { identifier: identifiers.map((identifier) => encodeIdentifier(identifier)) }
            : {}),
          id: existing.id,
        })
      )
    : Option.none()

/**
 * The existing record rebuilt from `applied` ({@link rebuiltIfChangedFrom}),
 * else the existing record itself, the same object, when the contributions
 * do not change it.
 */
const existingWithContributionsAppliedFrom = (
  readFields: FieldsReader,
  applied: Applied
): FhirResourceWithId =>
  Option.getOrElse(rebuiltIfChangedFrom(readFields, applied), () => applied.existing)

/**
 * The existing record rebuilt with its contributions applied, when they
 * change it ({@link appliedOf}, {@link rebuiltIfChangedFrom}). Its fields
 * are the last `Rewrite`'s edit, else its own, with each later
 * contribution's taken fields laid over them, later ones winning. Its
 * identifiers gain every qualified identifier an incoming resource carries
 * that it lacks (`IdentifierUnion.union`). `None` when the contributions do
 * not change it.
 *
 * @throws When the result does not decode as a stored resource. It is built
 *   from decoded resources of one type, so that is a defect.
 */
const rebuiltIfChanged = (mergeSequence: Type): Option.Option<FhirResourceWithId> =>
  rebuiltIfChangedFrom(fieldsOf, appliedOf(fieldsOf, mergeSequence))

/**
 * The existing record `mergeSequence`'s contributions go to, with them
 * applied ({@link rebuiltIfChanged}). It is the existing record itself, the
 * same object, when they do not change it.
 */
const existingWithContributionsApplied = (mergeSequence: Type): FhirResourceWithId =>
  existingWithContributionsAppliedFrom(fieldsOf, appliedOf(fieldsOf, mergeSequence))

export {
  existingOf,
  existingWithContributionsApplied,
  existingWithContributionsAppliedFrom,
  fieldsOf,
  nothingAppliedTo,
  rebuiltIfChanged,
  withContributionApplied,
}
export type { Applied, FieldsReader, Type }
