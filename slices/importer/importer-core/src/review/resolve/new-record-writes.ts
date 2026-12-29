/**
 * New record writes: what is written for the records saved as new that
 * other incoming records are merged into, each carrying their identifiers.
 *
 * @packageDocumentation
 */
import { IdentifierUnion } from '@wildflowerhealthio/fhir-r4/clients'
import {
  type FhirResource,
  type FhirResourceWithId,
  hasIdentifier,
  ResourceReferences,
} from '@wildflowerhealthio/fhir-r4/resources'
import { HashMap, Option } from 'effect'

import type { RecordKey } from '../../domain/index.ts'

/** What is written for one record saved as new, beside the references it holds. */
interface Write {
  readonly written: FhirResourceWithId
  readonly references: readonly ResourceReferences.ReferenceAt[]
}

/**
 * What is written for each record saved as new that gains an identifier
 * from a record merged into it, by its record's key. One that gains none is
 * absent: its own new record is what is written.
 */
type Type = HashMap.HashMap<RecordKey.Type, Write>

/** No writes: no record saved as new gains an identifier. */
const empty: Type = HashMap.empty()

/**
 * `newRecord` carrying as well each qualified identifier `mergedIn` carry
 * and it lacks, its own first (`IdentifierUnion.union`); `newRecord` itself,
 * the same object, when they add none, and for a type with no `identifier`
 * element.
 *
 * @param mergedIn - The resolved resources of the records merged into it, in
 *   merge order
 *
 * @remarks
 * This is all a merge into an incoming record writes: identity, and no
 * content. Group adds the identifiers of a record's other files to it the
 * same way (`IncomingRecord.withIdentifiersAdded`).
 */
const withIdentifiersOf = (
  newRecord: FhirResourceWithId,
  mergedIn: readonly FhirResource[]
): FhirResourceWithId => {
  if (!hasIdentifier(newRecord)) return newRecord
  const identifier = IdentifierUnion.union(newRecord.identifier, mergedIn)
  return identifier.length === newRecord.identifier.length
    ? newRecord
    : { ...newRecord, identifier }
}

/**
 * What is written for `newRecord` once `mergedIn` are merged into it
 * ({@link withIdentifiersOf}), beside the references it then holds; `None`
 * when they add no identifier, so its own new record is what is written.
 */
const writeOf = (
  newRecord: FhirResourceWithId,
  mergedIn: readonly FhirResource[]
): Option.Option<Write> => {
  const written = withIdentifiersOf(newRecord, mergedIn)
  return written === newRecord
    ? Option.none()
    : Option.some({ written, references: ResourceReferences.collect(written) })
}

/** What `writes` holds as written for the record saved as new under `key`; `None` when it gains no identifier. */
const writtenResourceFor = (writes: Type, key: RecordKey.Type): Option.Option<FhirResourceWithId> =>
  Option.map(HashMap.get(writes, key), ({ written }) => written)

/** Every write `writes` holds. */
const toValues = (writes: Type): readonly Write[] => HashMap.toValues(writes)

export { empty, toValues, withIdentifiersOf, writeOf, writtenResourceFor }
export type { Type, Write }
