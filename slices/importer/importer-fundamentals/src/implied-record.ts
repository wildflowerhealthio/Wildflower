/**
 * An implied record: the record a reference names when no record of its file
 * set is that record, built from what the reference says of it, its type,
 * its identifier and its display.
 *
 * @packageDocumentation
 */
import {
  HumanName,
  type IdentifierAndReference,
  withForbiddenId,
} from '@wildflowerhealthio/fhir-r4/data-types'
import {
  type FhirResource,
  type LogicalReference,
  Patient,
  Practitioner,
  type FhirResourceWithoutId,
} from '@wildflowerhealthio/fhir-r4/resources'
import { type Either, Option, type ParseResult, Predicate, Record, Schema } from 'effect'

import type * as FhirR4 from 'fhir/r4.d.ts'

/**
 * Makes the implied record a reference to one type calls for, from the identifier and
 * the display the reference gives: the record as its schema decodes it, or
 * the `ParseError` its schema rejects it with.
 */
type ImpliedRecordMaker = (
  identifier: IdentifierAndReference.QualifiedIdentifierType,
  display: string
) => Either.Either<FhirResourceWithoutId, ParseResult.ParseError>

/**
 * The wire of a record of `resourceType` keyed by `identifier`, its one name
 * `name`: what a reference says of a person or a provider.
 */
const namedRecordWire = (
  resourceType: 'Patient' | 'Practitioner',
  { system, value }: IdentifierAndReference.QualifiedIdentifierType,
  name: FhirR4.HumanName
): unknown => ({
  resourceType,
  identifier: [{ system: system.href, value }],
  name: [name],
})

/**
 * A provider's name as a reference's `display` prints it: `text` the display
 * as printed, with the `family`, `given`, `prefix` and `suffix` it reads as
 * ({@link HumanName.partsOfText}), so a `name` search for a family name finds
 * it, or `text` alone when no family name can be read.
 */
const practitionerNameOf = (display: string): FhirR4.HumanName =>
  Option.match(HumanName.partsOfText(display), {
    onNone: () => ({ text: display }),
    onSome: ({ family, given, prefix, suffix }) => ({
      text: display,
      family,
      given: [...given],
      prefix: [...prefix],
      suffix: [...suffix],
    }),
  })

const decodePatient = Schema.decodeUnknownEither(withForbiddenId(Patient.Schema))
const decodePractitioner = Schema.decodeUnknownEither(withForbiddenId(Practitioner.Schema))

/**
 * The maker of the implied record a reference to each type `fhir-r4` models calls for:
 * a Patient named by its display, a Practitioner named by its display and
 * the parts it reads as ({@link practitionerNameOf}), and none for a
 * Location, which the pharmacy sources name by a literal reference, or for a
 * type whose record needs more than a reference can say, each with the
 * elements R4 requires that a reference does not carry, or for an
 * Organization, which no source references by identifier.
 *
 * @remarks
 * Exhaustive over `FhirResource`, so a type added to it states here whether
 * a reference calls for its implied record.
 */
const IMPLIED_RECORD_MAKERS: {
  readonly [TType in FhirResource['resourceType']]: Option.Option<ImpliedRecordMaker>
} = {
  // `patient`.
  AllergyIntolerance: Option.none(),
  // No `identifier` element to key it by.
  Binary: Option.none(),
  // `status`, `intent` and `subject`.
  CarePlan: Option.none(),
  // `subject`.
  Condition: Option.none(),
  // `status`, `scope` and `category`.
  Consent: Option.none(),
  // `status` and `code`.
  DiagnosticReport: Option.none(),
  // `status` and `content`.
  DocumentReference: Option.none(),
  // `status`, `connectionType`, `payloadType` and `address`.
  Endpoint: Option.none(),
  // `lifecycleStatus`, `description` and `subject`.
  Goal: Option.none(),
  // `status` and `subject`.
  ImagingStudy: Option.none(),
  // `status`, `vaccineCode` and `patient`.
  Immunization: Option.none(),
  // `status` and `mode`.
  List: Option.none(),
  // The pharmacy sources name a store by a literal reference.
  Location: Option.none(),
  // `status`, `medication[x]`, `subject` and `effective[x]`.
  MedicationAdministration: Option.none(),
  // `status` and `medication[x]`.
  MedicationDispense: Option.none(),
  // `status`, `intent`, `medication[x]` and `subject`.
  MedicationRequest: Option.none(),
  // `status`, `medication[x]` and `subject`.
  MedicationStatement: Option.none(),
  // `status` and `code`.
  Observation: Option.none(),
  // No source references one by identifier.
  Organization: Option.none(),
  Patient: Option.some((identifier, display) =>
    decodePatient(namedRecordWire('Patient', identifier, { text: display }))
  ),
  // `status`.
  PlanDefinition: Option.none(),
  Practitioner: Option.some((identifier, display) =>
    decodePractitioner(namedRecordWire('Practitioner', identifier, practitionerNameOf(display)))
  ),
  // `status` and `subject`.
  Procedure: Option.none(),
  // No `identifier` element to key it by.
  Provenance: Option.none(),
  // `status`, `intent` and `subject`.
  ServiceRequest: Option.none(),
}

/** {@link IMPLIED_RECORD_MAKERS} read by any R4 type, a type it does not list answering nothing. */
const impliedRecordMakersByType: Record.ReadonlyRecord<
  string,
  Option.Option<ImpliedRecordMaker>
> = IMPLIED_RECORD_MAKERS

/**
 * The implied record `logicalReference`, shown as `display`, calls for: keyed by its
 * identifier, with no `id`, as every decoded record is.
 *
 * @returns `None` for a type `fhir-r4` does not model and a type
 *   {@link IMPLIED_RECORD_MAKERS} gives no maker; else the record, or the
 *   `ParseError` its schema rejects it with
 */
const tryFromLogicalReference = (
  logicalReference: LogicalReference.Type,
  display: string
): Option.Option<Either.Either<FhirResourceWithoutId, ParseResult.ParseError>> =>
  Option.map(
    Option.flatten(Record.get(impliedRecordMakersByType, logicalReference.resourceType)),
    (makeImpliedRecord) => makeImpliedRecord(logicalReference.identifier[0], display)
  )

/**
 * The source record id (`DecodedRecord.Type`'s `sourceRecordId`) of the
 * implied record `logicalReference` calls for: the reference's identifier,
 * the id its source keeps the record under (a Shoppers `patientId`, a
 * Rexall prescriber's id); `None` for a provider's printed name
 * (`Practitioner.isNameIdentifier`), which says who a provider may be and
 * not which record, so each file set that names them has a record of its
 * own.
 */
const sourceRecordIdOf = ({
  identifier: [identifier],
}: LogicalReference.Type): Option.Option<IdentifierAndReference.QualifiedIdentifierType> =>
  Option.liftPredicate(identifier, Predicate.not(Practitioner.isNameIdentifier))

/**
 * The file-set-scoped key of the implied record `logicalReference` calls for, first named by the
 * record under `referencingFileSetScopedKey`:
 * `<referencingFileSetScopedKey>#placeholder:<Type>|<system>|<value>`.
 *
 * @remarks
 * Only a key, stable and unique within the set, which the review tracks the
 * record by once Place makes it a batch-scoped key: stable across a
 * settings re-decode, since it is read off the referencing record and the
 * reference, and unique within the set, since the referencing record's file-set-scoped
 * key is. Nothing reads it back: a record with its provisional id says it is implied by
 * its `isImplied` (`DecodedFileSet.RecordWithProvisionalId`).
 *
 * The text `#placeholder:` stays as it is: it is key text, and the import
 * goldens hold keys made with it.
 */
const fileSetScopedKeyOf = (
  referencingFileSetScopedKey: string,
  { resourceType, identifier: [{ system, value }] }: LogicalReference.Type
): string => `${referencingFileSetScopedKey}#placeholder:${resourceType}|${system.href}|${value}`

export { fileSetScopedKeyOf, sourceRecordIdOf, tryFromLogicalReference }
