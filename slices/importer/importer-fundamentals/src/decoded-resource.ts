/**
 * A decoded resource: the FHIR resource of one record a format read from a
 * file set, detached, and the identifier it lists first.
 *
 * @remarks
 * Detached means it has no `id`, since FHIR's logical id only means
 * something within the server that assigned it. It names every other record
 * of its file set by a logical reference (`type` and `identifier`, no
 * literal), or, for a record no identifier names alone, by the literal
 * `DecodedRecord.literalTo` gives. Which record of its source it is, is
 * stated beside it (`DecodedRecord.Type`'s `sourceRecordId`), never read off
 * its identifiers.
 *
 * @packageDocumentation
 */
import { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import { type FhirResourceWithoutId, identifiersOf } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Option, pipe } from 'effect'

/**
 * The identifier a decoded resource lists first, when that identifier has
 * both a `system` and a `value`; `None` when it lists none, an unqualified
 * one first, or has no `identifier` element at all (`Binary`).
 *
 * @remarks
 * A fact about the resource, not a decision: a FHIR server's record and a
 * pharmacy's list their own id first (the HAR importer states it as their
 * `sourceRecordId`), and a stub to a record not added, or a Practitioner's
 * row, names it by this.
 */
const firstIdentifierOf = (
  resource: FhirResourceWithoutId
): Option.Option<IdentifierAndReference.QualifiedIdentifierType> =>
  pipe(
    Arr.head(identifiersOf(resource)),
    Option.filter(IdentifierAndReference.isQualifiedIdentifier)
  )

/** {@link firstIdentifierOf} as its wire carries it: its `system` and `value`. */
const firstIdentifierWireOf = (
  resource: FhirResourceWithoutId
): Option.Option<IdentifierAndReference.QualifiedIdentifierEncoded> =>
  Option.map(firstIdentifierOf(resource), ({ system, value }) => ({ system: system.href, value }))

export { firstIdentifierOf, firstIdentifierWireOf }
