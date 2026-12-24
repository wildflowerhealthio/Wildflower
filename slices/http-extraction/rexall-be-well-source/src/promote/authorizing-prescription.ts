import { Array as Arr, Option, pipe, Struct } from 'effect'

import { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import type { MedicationDispense } from '@wildflowerhealthio/fhir-r4/resources'

import { CarebookIdentifierSystem } from '../carebook.ts'

/** The systems whose value, on a dispense's `authorizingPrescription` entry, is its request's carebook id. */
const REQUEST_ID_SYSTEMS: ReadonlySet<string> = new Set([
  CarebookIdentifierSystem.MedicationRequestTypeOrder,
  CarebookIdentifierSystem.MedicationRequestTypeRefill,
])

/**
 * The request an `authorizingPrescription` entry names by its carebook id,
 * as a literal to it, or `None` for an entry that names it some other way.
 */
const requestReferenceOf = ({
  identifier,
}: IdentifierAndReference.ReferenceType): Option.Option<IdentifierAndReference.ReferenceType> =>
  pipe(
    Option.fromNullable(identifier),
    Option.filter(({ system }) => system !== null && REQUEST_ID_SYSTEMS.has(system.href)),
    Option.flatMap(({ value }) => Option.fromNullable(value)),
    Option.map((id) =>
      IdentifierAndReference.referenceTo({ resourceType: 'MedicationRequest', id })
    )
  )

/** Whether `a` and `b` are the same literal and nothing else, as two copies of one link become. */
const areOneLink = (
  a: IdentifierAndReference.ReferenceType,
  b: IdentifierAndReference.ReferenceType
): boolean =>
  a.reference !== null &&
  a.reference === b.reference &&
  [a, b].every(({ identifier, display }) => identifier === null && display === null)

/**
 * A dispense's link to its prescription as a reference to the request it
 * fills: each `authorizingPrescription` entry carebook marks as the order or
 * a refill becomes the literal `MedicationRequest/<id>` of the request's
 * carebook id, and the two copies of one link become one. Detaching then
 * makes it the logical reference by the request's key, as it does every
 * literal to a record carebook serves.
 *
 * @remarks
 * Carebook writes the link as two entries holding the same
 * `PrescriptionOrder/<id>`, a type it never serves and R4 does not define:
 * one marked as the order and one as a refill, the request's carebook id as
 * the value of each. Every dispense carries both marks, so they say nothing
 * about the dispense, and none is kept. An entry without either mark is left
 * as it is.
 */
const linkToRequest = (dispense: MedicationDispense.Type): MedicationDispense.Type =>
  Struct.evolve(dispense, {
    authorizingPrescription: (entries) =>
      Arr.dedupeWith(
        entries.map((entry) => Option.getOrElse(requestReferenceOf(entry), () => entry)),
        areOneLink
      ),
  })

export { linkToRequest }
