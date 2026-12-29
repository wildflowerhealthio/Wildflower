/**
 * A resource's patient subject: what it says of whose record it is, read
 * from the field its type names its patient in (`patientFieldOf`).
 *
 * @packageDocumentation
 */
import { Data, Option } from 'effect'

import {
  isQualifiedIdentifier,
  type ReferenceType,
} from '../data-types/complex/identifier-and-reference.ts'
import type { FhirResource } from './fhir-resource.ts'
import { isAboutOnePatient, referenceInPatientField } from './patient-reference.ts'

/**
 * What a resource says of whose record it is.
 *
 * @remarks
 * - `Named`: it names someone, by `reference`, the reference as written.
 * - `Missing`: its type is always about one patient, and it names no one.
 * - `NotAboutOnePatient`: its type is not always about one patient, and it
 *   names no one: a `Patient`, a `Practitioner`, a `List` with no `subject`
 *   (R4 gives a `List` one only when everything it lists shares one).
 */
type Type = Data.TaggedEnum<{
  Named: { readonly reference: ReferenceType }
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  Missing: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  NotAboutOnePatient: Record<never, never>
}>

const { Named, Missing, NotAboutOnePatient, $is, $match } = Data.taggedEnum<Type>()

/**
 * Whether `reference`, held in a resource's field for its patient, names
 * someone: by a literal, or by a qualified identifier.
 *
 * @remarks
 * A `display` alone, or an identifier with no system or no value, can be
 * linked to no record, so it names no one. An identifier needs no `type`
 * beside it: the field already says it is the resource's patient, and R4
 * leaves `Reference.type` optional. The type named is not read: R4 lets a
 * `subject` be a Group, a Device or a Location.
 */
const namesSomeone = (reference: ReferenceType): boolean =>
  reference.reference !== null ||
  (reference.identifier !== null && isQualifiedIdentifier(reference.identifier))

/** The patient subject of `resource`. */
const of = (resource: FhirResource): Type => {
  const reference = Option.filter(
    Option.fromNullable(referenceInPatientField(resource)),
    namesSomeone
  )
  if (Option.isSome(reference)) return Named({ reference: reference.value })
  return isAboutOnePatient(resource) ? Missing() : NotAboutOnePatient()
}

/** The reference `patientSubject` names a patient by; `None` when it names no one. */
const referenceIfNamed: (patientSubject: Type) => Option.Option<ReferenceType> = $match({
  Named: ({ reference }) => Option.some(reference),
  Missing: () => Option.none(),
  NotAboutOnePatient: () => Option.none(),
})

/** Whether `patientSubject` is that of a resource always about one patient that names no one. */
const isMissing = $is('Missing')

export { $match, isMissing, Missing, Named, NotAboutOnePatient, of, referenceIfNamed }
export type { Type }
