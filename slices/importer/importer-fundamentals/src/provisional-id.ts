/**
 * A provisional id: where one resource of a file set is written, decided by
 * Place before anything is chosen for any record of its set.
 *
 * @remarks
 * As a FHIR server processes a transaction bundle: it first decides the id
 * every entry is stored under, then rewrites each reference between entries
 * to the id its target got. A record with a source record id is written
 * under the id that id derives, and a source file under the one its content
 * derives, so a re-import lands on the same id; any other record's is
 * minted.
 *
 * @packageDocumentation
 */
import type { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import { localResourceId } from '@wildflowerhealthio/fhir-r4/identity'
import type { FhirResourceWithoutId } from '@wildflowerhealthio/fhir-r4/resources'
import { Data, Option } from 'effect'

/**
 * A provisional id the same on every import: derived from a record's source
 * record id, `localResourceId(id.system, Type, id.value)`, or from a source
 * file's bytes and name.
 */
interface Derived {
  readonly _tag: 'Derived'
  readonly id: string
}

/** The provisional id of a record with no source record id: an id minted for it, a new one on every import. */
interface Minted {
  readonly _tag: 'Minted'
  readonly id: string
}

/** Where one resource is written: its id, derived or minted. */
type Type = Derived | Minted

const { Derived, Minted, $match: match } = Data.taggedEnum<Type>()

/**
 * The provisional id of a record of `resourceType` its source keeps under
 * `sourceRecordId`: `Derived`, its id
 * `localResourceId(sourceRecordId.system, resourceType, sourceRecordId.value)`,
 * derived here, once.
 */
const derived = (
  resourceType: FhirResourceWithoutId['resourceType'],
  sourceRecordId: IdentifierAndReference.QualifiedIdentifierType
): Derived =>
  Derived({
    id: localResourceId(sourceRecordId.system.href, resourceType, sourceRecordId.value),
  })

/**
 * The provisional id of a record of `resourceType`: {@link derived} from its
 * `sourceRecordId` (`DecodedRecord.Type`'s) when it has one; `Minted` by
 * `mintId` when it has none.
 *
 * @param mintId - Mints the id of a record with no source record id; random outside tests
 *
 * @remarks
 * Its identifiers never count. So two files' Patients that share a health
 * card number have two ids, and a Patient imported twice is found again by
 * its identifiers, not by its id. A write that landed but got no answer,
 * tried again without reading again, saves such a record twice.
 */
const make = (
  resourceType: FhirResourceWithoutId['resourceType'],
  sourceRecordId: Option.Option<IdentifierAndReference.QualifiedIdentifierType>,
  mintId: () => string
): Type =>
  Option.match(sourceRecordId, {
    onSome: (id) => derived(resourceType, id),
    onNone: () => Minted({ id: mintId() }),
  })

/**
 * A fresh random id for a record with no source record id: a v4 UUID, a
 * legal FHIR id. The `mintId` of {@link make} outside tests.
 */
const randomResourceId = (): string => crypto.randomUUID()

/** The literal reference a resource of `resourceType` is written under, `<Type>/<id>`. */
const literalReference = (
  resourceType: FhirResourceWithoutId['resourceType'],
  { id }: Type
): string => `${resourceType}/${id}`

export { Derived, derived, literalReference, make, match, Minted, randomResourceId }
export type { Type }
