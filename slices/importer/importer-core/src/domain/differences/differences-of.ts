/**
 * Differences of: the top-level fields where an incoming record says
 * something other than the existing record it merges into, and those it
 * says nothing for where the existing record says something.
 *
 * @packageDocumentation
 */
import { diffJson, normalizedFieldsOf } from '@wildflowerhealthio/fhir-r4/clients'
import {
  EquivalentLiteralReferences,
  type FhirResource,
} from '@wildflowerhealthio/fhir-r4/resources'
import { HashSet, Option, type Record } from 'effect'

import * as ChoiceGroup from './choice-group.ts'
import * as Difference from './difference.ts'

/**
 * The top-level wire keys that are never a difference: no field a reviewer
 * takes.
 *
 * @remarks
 * `text` is the narrative written for the resource it sits in. Taken into
 * another record it would describe fields that record does not hold.
 */
const NEVER_A_DIFFERENCE: ReadonlySet<string> = new Set([
  'resourceType',
  'id',
  'meta',
  'identifier',
  'text',
])

/**
 * `resource`'s top-level fields, as `normalizedEncode` writes them.
 *
 * @throws When `resource` does not encode through its own schema. Every
 *   resource here was decoded by that schema, so that is a defect.
 */
const fieldsOf = (resource: FhirResource): Record.ReadonlyRecord<string, unknown> =>
  Option.getOrThrowWith(
    normalizedFieldsOf(resource),
    () => new Error(`A decoded ${resource.resourceType} does not encode through its schema`)
  )

/** Whether a wire value says something: neither absent nor an empty list. */
const hasValue = (value: unknown): boolean =>
  value !== undefined && value !== null && !(Array.isArray(value) && value.length === 0)

/**
 * The differences of `incoming` from `existing`. There is one for each
 * top-level field that differs between them (`diffJson`) and that
 * `incoming` has a value for. They are in the order `incoming`'s schema
 * encodes its fields. A difference fills a gap when `existing` has no value
 * for its field, and overwrites one otherwise. A value `existing` states in
 * another form of the field's choice element (`ChoiceGroup.otherFormsOf`:
 * a `deceasedBoolean` where `incoming` has a `deceasedDateTime`) is a value
 * for it: taking the field replaces that one, so it overwrites.
 *
 * @param incoming - The incoming record merged in
 * @param existing - The existing record it merges into, as it stands
 * @param equivalentLiteralReferences - The literals that name one record:
 *   the references of both are compared by what they name, not by how they
 *   are spelt (`EquivalentLiteralReferences.withReferenceSpellingsUnified`)
 *
 * @remarks
 * `resourceType`, `id`, `meta`, `identifier` and `text` are never a
 * difference. The identifiers a merge adds are those `existing` lacks
 * (`IdentifierUnion.missingFrom`), whatever the differences are. A pure
 * function: equal arguments always give an equal list.
 */
const differencesOf = (
  incoming: FhirResource,
  existing: FhirResource,
  equivalentLiteralReferences: EquivalentLiteralReferences.Type
): readonly Difference.Type[] => {
  const incomingFields = fieldsOf(
    EquivalentLiteralReferences.withReferenceSpellingsUnified(equivalentLiteralReferences, incoming)
  )
  const existingFields = fieldsOf(
    EquivalentLiteralReferences.withReferenceSpellingsUnified(equivalentLiteralReferences, existing)
  )
  const differing = HashSet.fromIterable(
    diffJson(existingFields, incomingFields).flatMap(({ path: [field] }) =>
      typeof field === 'string' ? [field] : []
    )
  )
  const existingStates = (field: string): boolean =>
    hasValue(existingFields[field]) ||
    ChoiceGroup.otherFormsOf(incoming.resourceType, field).some((form) =>
      hasValue(existingFields[form])
    )
  return Object.keys(incomingFields)
    .filter(
      (field) =>
        HashSet.has(differing, field) &&
        !NEVER_A_DIFFERENCE.has(field) &&
        hasValue(incomingFields[field])
    )
    .map((field) =>
      existingStates(field) ? Difference.Overwrites({ field }) : Difference.FillsGap({ field })
    )
}

/**
 * The top-level fields `existing` has a value for that `incoming` has none
 * for: those writing `incoming` whole in place of `existing` removes. They
 * are in the order `existing`'s schema encodes its fields.
 *
 * @param incoming - What is written whole: a reviewer's edit
 * @param existing - The existing record it is written over, as it stands
 *
 * @remarks
 * Each side is read as `normalizedEncode` writes it, as {@link differencesOf}
 * reads it: no `id` and no server-managed `meta`, and a field left empty on
 * either side (an empty list, a `null`) has no value there. `identifier` is
 * never removed: the write keeps the existing record's own and adds those
 * the import brings (`IdentifierUnion.union`). A narrative (`text`) or the
 * rest of `meta`, though never a difference, is removed like any field. A
 * field `incoming` states in another form of its choice element
 * (`ChoiceGroup.otherFormsOf`) is replaced, not removed: it is that form's
 * difference.
 */
const fieldsRemovedBy = (incoming: FhirResource, existing: FhirResource): readonly string[] => {
  const incomingFields = fieldsOf(incoming)
  const existingFields = fieldsOf(existing)
  return Object.keys(existingFields).filter(
    (field) =>
      field !== 'identifier' &&
      hasValue(existingFields[field]) &&
      !hasValue(incomingFields[field]) &&
      !ChoiceGroup.otherFormsOf(existing.resourceType, field).some((form) =>
        hasValue(incomingFields[form])
      )
  )
}

export { differencesOf, fieldsRemovedBy }
