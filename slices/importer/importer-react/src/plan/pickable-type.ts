/**
 * Pickable type: the resource types the existing-record picker can be
 * opened for, the one place that lists them. A row or card asks it whether
 * to link into the picker, the picker and its search are typed by it, and
 * the picker's text is keyed by it, so the compiler asks each of them about
 * a type added here.
 *
 * @packageDocumentation
 */
import type { SearchableResourceType } from '@wildflowerhealthio/fhir-r4/clients'
import { IncomingRecord } from '@wildflowerhealthio/importer-core/domain'
import { Option, Schema } from 'effect'

/**
 * The types the picker can be opened for: those it has a search for
 * (`ExistingRecordQuery.of`) and can tell one record of from another by
 * what it lists, a Patient and a Practitioner. A record of any other type
 * is someone's, and the picker cannot yet show whose.
 */
const TYPES = ['Patient', 'Practitioner'] as const satisfies readonly SearchableResourceType[]

/** A resource type the existing-record picker can be opened for. */
type Type = (typeof TYPES)[number]

/** Whether `resourceType` is a pickable type. */
const is = Schema.is(Schema.Literal(...TYPES))

/**
 * The type of `record` when the existing-record picker can be opened for
 * it; `None` for a record of any other type.
 */
const ofRecord = (record: IncomingRecord.Type): Option.Option<Type> =>
  Option.liftPredicate(IncomingRecord.resourceTypeOf(record), is)

export { ofRecord }
export type { Type }
