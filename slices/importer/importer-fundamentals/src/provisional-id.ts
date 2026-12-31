/**
 * A provisional id: where one resource of a file set is written, decided by
 * Place before anything is chosen for any record of its set.
 *
 * @remarks
 * As a FHIR server processes a transaction bundle: it first decides the id
 * every entry is stored under, then rewrites each reference between entries
 * to the id its target got. A keyed record's id is the one its key derives,
 * and a source file's the one its content derives, so a re-import lands on
 * the same id; a keyless record's is minted.
 *
 * @packageDocumentation
 */
import type { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import { localResourceId } from '@wildflowerhealthio/fhir-r4/identity'
import type { FhirResourceWithoutId } from '@wildflowerhealthio/fhir-r4/resources'
import { Data, Option } from 'effect'

import * as DecodedResource from './decoded-resource.ts'

/**
 * A provisional id the same on every import: derived from a record's key,
 * `localResourceId(key.system, Type, key.value)`, or from a source file's
 * bytes and name.
 */
interface Derived {
  readonly _tag: 'Derived'
  readonly id: string
}

/** A keyless record's provisional id: an id minted for it, a new one on every import. */
interface Minted {
  readonly _tag: 'Minted'
  readonly id: string
}

/** Where one resource is written: its id, derived or minted. */
type Type = Derived | Minted

const { Derived, Minted, $match: match } = Data.taggedEnum<Type>()

/**
 * The provisional id of a record of `resourceType` keyed by `identifier`: `Derived`, its
 * id `localResourceId(identifier.system, resourceType, identifier.value)`,
 * derived here, once.
 */
const derived = (
  resourceType: FhirResourceWithoutId['resourceType'],
  identifier: IdentifierAndReference.QualifiedIdentifierType
): Derived =>
  Derived({ id: localResourceId(identifier.system.href, resourceType, identifier.value) })

/**
 * The provisional id of `resource`: {@link derived} from its key when it is keyed;
 * `Minted` by `mintId` when it is keyless.
 *
 * SKETCH (#1470). Derived from its `sourceRecordId`, and minted for a record
 * with none. So two files' Patients with one health card number have two
 * ids, where today both would derive the same one. A record imported twice
 * is still found by its identifiers. What is lost: a write that landed but
 * got no answer, tried again without reading again, saves such a Patient
 * twice, as it does any keyless record.
 *
 * @param mintId - Mints the id of a keyless record; random outside tests
 */
const make = (resource: FhirResourceWithoutId, mintId: () => string): Type =>
  Option.match(DecodedResource.keyIdentifierOf(resource), {
    onSome: (identifier) => derived(resource.resourceType, identifier),
    onNone: () => Minted({ id: mintId() }),
  })

/**
 * A fresh random id for a keyless record: a v4 UUID, a legal FHIR id. The
 * `mintId` of {@link make} outside tests.
 */
const randomResourceId = (): string => crypto.randomUUID()

/** The literal reference a resource of `resourceType` is written under, `<Type>/<id>`. */
const literalReference = (
  resourceType: FhirResourceWithoutId['resourceType'],
  { id }: Type
): string => `${resourceType}/${id}`

export { Derived, derived, literalReference, make, match, Minted, randomResourceId }
export type { Type }
