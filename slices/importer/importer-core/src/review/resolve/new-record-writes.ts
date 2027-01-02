/**
 * New record writes: what is written for the records saved as new that
 * other incoming records are combined into, each carrying their identifiers.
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
 * from one of its other constituents, by its record's key. One that gains none is
 * absent: its own new record is what is written.
 */
type Type = HashMap.HashMap<RecordKey.Type, Write>

/** No writes: no record saved as new gains an identifier. */
const empty: Type = HashMap.empty()

/**
 * `newRecord` carrying as well each qualified identifier `combinedIn` carry
 * and it lacks, its own first (`IdentifierUnion.union`); `newRecord` itself,
 * the same object, when they add none, and for a type with no `identifier`
 * element.
 *
 * @param combinedIn - The resolved resources of the records combined into it, in
 *   merge order
 *
 * @remarks
 * This is all a combination into an incoming record writes: identity, and no
 * content. Group adds the identifiers of a record's other files to it the
 * same way (`IncomingRecord.withIdentifiersAdded`). The
 * synthesized resource a same-person card shows has the identifiers it gives too
 * (`synthesizedCombinationOf`), before the record has an id.
 */
const withIdentifiersOf = <TResource extends FhirResource>(
  newRecord: TResource,
  combinedIn: readonly FhirResource[]
): TResource => {
  if (!hasIdentifier(newRecord)) return newRecord
  const identifier = IdentifierUnion.union(newRecord.identifier, combinedIn)
  return identifier.length === newRecord.identifier.length
    ? newRecord
    : { ...newRecord, identifier }
}

/**
 * What is written for `newRecord` once `combinedIn` are combined into it
 * ({@link withIdentifiersOf}), beside the references it then holds; `None`
 * when they add no identifier, so its own new record is what is written.
 */
const writeOf = (
  newRecord: FhirResourceWithId,
  combinedIn: readonly FhirResource[]
): Option.Option<Write> => {
  const written = withIdentifiersOf(newRecord, combinedIn)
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
