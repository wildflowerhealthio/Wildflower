/**
 * Combined record fields: what the same-person card shows of the record the
 * ticked ones make, field by field, each with the files it came from.
 *
 * @packageDocumentation
 */
import type { FhirResource } from '@wildflowerhealthio/fhir-r4/resources'
import { IncomingResource, type PlanEntry } from '@wildflowerhealthio/importer-core/domain'
import { Equal, Data, type DateTime, Option } from 'effect'

import * as FieldValueText from '../../wording/field-value-text.ts'
import { NOT_RECORDED } from '../../wording/plan-text.ts'
import { EDITED_FIELD, IDENTIFIERS_TERM } from '../../wording/same-person-question-text.ts'
import type * as CombinedRecordDraft from './combined-record-draft.ts'
import { nameOnCardAmong, type ReviewForNames } from './names-on-card.ts'

/** A field the card shows, its term, and whether it is shown when the record states none. */
interface FieldShown {
  readonly field: string
  readonly term: string
  readonly isAlwaysShown: boolean
}

/** The fields shown of a combined Patient: those that say who someone is, always, then how to reach them and whether they died, when stated. */
const PATIENT_FIELDS: readonly FieldShown[] = [
  { field: 'name', term: 'Name', isAlwaysShown: true },
  { field: 'birthDate', term: 'Birth date', isAlwaysShown: true },
  { field: 'gender', term: 'Gender', isAlwaysShown: true },
  { field: 'identifier', term: IDENTIFIERS_TERM, isAlwaysShown: true },
  { field: 'deceasedBoolean', term: 'Deceased', isAlwaysShown: false },
  { field: 'deceasedDateTime', term: 'Deceased', isAlwaysShown: false },
  { field: 'telecom', term: 'Contact', isAlwaysShown: false },
  { field: 'address', term: 'Address', isAlwaysShown: false },
]

/** The fields shown of a combined Practitioner: as a Patient's, but that one seldom states a birth date or gender. */
const PRACTITIONER_FIELDS: readonly FieldShown[] = [
  ...PATIENT_FIELDS.map((shown) =>
    shown.field === 'birthDate' || shown.field === 'gender'
      ? { ...shown, isAlwaysShown: false }
      : shown
  ),
  { field: 'qualification', term: 'Qualification', isAlwaysShown: false },
]

/** One line of the combined record: a term, its value, and what it came from: "lab.har, clinic.har", "edited", or nothing for a field no record states. */
interface CombinedRecordField {
  readonly field: string
  readonly term: string
  readonly value: string
  readonly from: string
}

/** `json`, a wire value, as a value equal to another of the same content. */
const comparable = (json: unknown): unknown => {
  if (Array.isArray(json)) return Data.array(json.map(comparable))
  if (typeof json !== 'object' || json === null) return json
  return Data.struct(
    Object.fromEntries(Object.entries(json).map(([field, value]) => [field, comparable(value)]))
  )
}

/** The entries of `value`, a list's each, one value alone. */
const entriesOf = (value: unknown): readonly unknown[] =>
  (Array.isArray(value) ? value : [value]).map(comparable)

/** The value of `field` of `resource`, comparable by content; `None` when it states none. */
const comparableFieldOf = (resource: FhirResource, field: string): Option.Option<unknown> =>
  Option.map(FieldValueText.valueOf(resource, field), comparable)

/** Whether the reviewer's edit changed `field` of the combined record of `draft`, as last read. */
const isFieldEdited = (
  { built, lastRead: { record } }: CombinedRecordDraft.Type,
  field: string
): boolean =>
  !Equal.equals(
    comparableFieldOf(record, field),
    comparableFieldOf(built.combination.synthesized, field)
  )

/**
 * Those of `ticked` that state what the combined record as `built` holds in
 * `field`: of a list, any entry of it. When none states it as held, as of a
 * name put together from several, every one that states the field.
 */
const statingField = (
  built: FhirResource,
  ticked: readonly PlanEntry.Type[],
  field: string
): readonly PlanEntry.Type[] => {
  const held = Option.match(FieldValueText.valueOf(built, field), {
    onNone: (): readonly unknown[] => [],
    onSome: entriesOf,
  })
  const statedBy = ticked.map((entry) => ({
    entry,
    stated: Option.match(FieldValueText.valueOf(IncomingResource.resourceOf(entry), field), {
      onNone: (): readonly unknown[] => [],
      onSome: entriesOf,
    }),
  }))
  const asHeld = statedBy.filter(({ stated }) =>
    stated.some((value) => held.some((heldValue) => Equal.equals(heldValue, value)))
  )
  return (asHeld.length > 0 ? asHeld : statedBy.filter(({ stated }) => stated.length > 0)).map(
    ({ entry }) => entry
  )
}

/** How `record` shows `field`: as the page shows any field's value, but identifiers as how many there are. */
const shownTextOf = (now: DateTime.Zoned, record: FhirResource, field: string): string =>
  field === 'identifier'
    ? String(
        Option.match(FieldValueText.valueOf(record, field), {
          onNone: () => 0,
          onSome: (identifiers) => entriesOf(identifiers).length,
        })
      )
    : Option.match(FieldValueText.shownValueOf(now, record, field), {
        onNone: () => NOT_RECORDED,
        onSome: ({ text }) => text,
      })

/**
 * The lines of the combined record of `draft`, as last read, made from
 * `ticked`, which are named among `entries`, every record the card lists. A
 * field is shown when it is always shown, or when the record states it or
 * did as built; one the reviewer changed is from no file.
 */
const combinedRecordFieldsOf = (
  review: ReviewForNames,
  draft: CombinedRecordDraft.Type,
  ticked: readonly PlanEntry.Type[],
  entries: readonly PlanEntry.Type[]
): readonly CombinedRecordField[] => {
  const { record } = draft.lastRead
  const asBuilt = draft.built.combination.synthesized
  const nameOf = nameOnCardAmong(review, entries)
  return (record.resourceType === 'Practitioner' ? PRACTITIONER_FIELDS : PATIENT_FIELDS)
    .filter(
      ({ field, isAlwaysShown }) =>
        isAlwaysShown ||
        [record, asBuilt].some((resource) => Option.isSome(FieldValueText.valueOf(resource, field)))
    )
    .map(({ field, term }) => ({
      field,
      term,
      value: shownTextOf(review.readAt, record, field),
      from: isFieldEdited(draft, field)
        ? EDITED_FIELD
        : statingField(asBuilt, ticked, field).map(nameOf).join(', '),
    }))
}

export { combinedRecordFieldsOf, isFieldEdited }
export type { CombinedRecordField }
