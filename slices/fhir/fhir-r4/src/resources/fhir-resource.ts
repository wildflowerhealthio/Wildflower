// oxlint-disable import/max-dependencies -- the union names each resource type's schema, each its own module
import { Predicate, Schema } from 'effect'

import type { IdentifierType } from '../data-types/complex/identifier-and-reference.ts'
import * as AllergyIntolerance from './allergy-intolerance/allergy-intolerance.ts'
import * as Binary from './binary/binary.ts'
import * as CarePlan from './care-plan/care-plan.ts'
import * as Condition from './condition/condition.ts'
import * as Consent from './consent/consent.ts'
import * as DiagnosticReport from './diagnostic-report/diagnostic-report.ts'
import * as DocumentReference from './document-reference/document-reference.ts'
import * as Endpoint from './endpoint/endpoint.ts'
import * as Goal from './goal/goal.ts'
import * as ImagingStudy from './imaging-study/imaging-study.ts'
import * as Immunization from './immunization/immunization.ts'
import * as List from './list/list.ts'
import * as Location from './location/location.ts'
import * as MedicationAdministration from './medication-administration/medication-administration.ts'
import * as MedicationDispense from './medication-dispense/medication-dispense.ts'
import * as MedicationRequest from './medication-request/medication-request.ts'
import * as MedicationStatement from './medication-statement/medication-statement.ts'
import * as Observation from './observation/observation.ts'
import * as Organization from './organization/organization.ts'
import * as Patient from './patient/patient.ts'
import * as PlanDefinition from './plan-definition/plan-definition.ts'
import * as Practitioner from './practitioner/practitioner.ts'
import * as Procedure from './procedure/procedure.ts'
import * as Provenance from './provenance/provenance.ts'
import type * as ResourceType from './resource-type.ts'
import * as ServiceRequest from './service-request/service-request.ts'

/**
 * The Effect Schema union matching {@link FhirResource} — the domain
 * resource schemas as one discriminated-by-`resourceType` schema, for a
 * caller that needs to validate an unknown value as a supported resource
 * (the importer's inline resource editor, in particular).
 *
 * @remarks
 * Discrimination is by the `resourceType` literal each variant carries; a
 * decode preserves that literal so a downstream `switch (resource.resourceType)`
 * remains exhaustive. The union's `Type` is exported as {@link FhirResource}
 * so the type and schema stay in lockstep — adding or removing a variant here
 * is felt at every call site rather than drifting silently.
 */
const FhirResourceSchema = Schema.Union(
  AllergyIntolerance.Schema,
  Binary.Schema,
  CarePlan.Schema,
  Condition.Schema,
  Consent.Schema,
  DiagnosticReport.Schema,
  DocumentReference.Schema,
  Endpoint.Schema,
  Goal.Schema,
  ImagingStudy.Schema,
  Immunization.Schema,
  List.Schema,
  Location.Schema,
  MedicationAdministration.Schema,
  MedicationDispense.Schema,
  MedicationRequest.Schema,
  MedicationStatement.Schema,
  Observation.Schema,
  Organization.Schema,
  Patient.Schema,
  PlanDefinition.Schema,
  Practitioner.Schema,
  Procedure.Schema,
  Provenance.Schema,
  ServiceRequest.Schema
)

/**
 * The closed union of every FHIR resource this slice can read/write — the
 * domain resources with a typed `Update` endpoint on
 * {@link FhirR4ResourcesHttpApiClient}. Discriminated by `resourceType`, so a
 * `switch` over it is exhaustive (see {@link upsertResource}).
 *
 * A source that parses FHIR out of a remote produces values of this type.
 * Owning both the union and the write dispatch here means a new FHIR-targeting
 * source reuses one dispatch instead of restating it.
 *
 * Derived from {@link FhirResourceSchema} so the type and the runtime schema
 * stay in lockstep — a variant added or removed on one side is felt on the
 * other at compile time.
 */
type FhirResource = Schema.Schema.Type<typeof FhirResourceSchema>

/**
 * Whether `resource`'s type has an `identifier` element.
 *
 * @remarks
 * Every resource schema whose type has the element defaults it to `[]`, so a
 * decoded resource carries the property exactly when R4 gives its type one: a
 * type added to the union needs no edit here. `Binary` is one without it.
 */
const hasIdentifier = <TResource extends FhirResource>(
  resource: TResource
): resource is Extract<TResource, { readonly identifier: readonly IdentifierType[] }> =>
  Predicate.hasProperty(resource, 'identifier')

/**
 * The identifiers `resource` carries; none for a type R4 gives no
 * `identifier` element ({@link hasIdentifier}).
 */
const identifiersOf = (resource: FhirResource): readonly IdentifierType[] =>
  hasIdentifier(resource) ? resource.identifier : []

/**
 * The resource types of the union R4 gives no `identifier` element, so a
 * resource of one cannot hold identifiers.
 */
const RESOURCE_TYPES_WITHOUT_IDENTIFIER_ELEMENT: ReadonlySet<string> = new Set<
  FhirResource['resourceType']
>(['Binary', 'Provenance'])

/**
 * Whether `resourceType` is a type of the union that cannot hold identifiers:
 * R4 gives it no `identifier` element ({@link hasIdentifier}, asked of a type
 * with no resource in hand, as a reference names one).
 *
 * @remarks
 * `false` for a type outside the union, which this package cannot answer
 * for: a caller treats such a type as one that may hold identifiers.
 */
const resourceTypeCannotHoldIdentifiers = (resourceType: string): boolean =>
  RESOURCE_TYPES_WITHOUT_IDENTIFIER_ELEMENT.has(resourceType)

/** Whether `resource` is of `resourceType`, narrowing it to that type's resource. */
const isOfType =
  <TResourceType extends ResourceType.Type>(resourceType: TResourceType) =>
  <TResource extends FhirResource>(
    resource: TResource
  ): resource is Extract<TResource, { readonly resourceType: TResourceType }> =>
    resource.resourceType === resourceType

export {
  FhirResourceSchema,
  hasIdentifier,
  identifiersOf,
  isOfType,
  resourceTypeCannotHoldIdentifiers,
}
export type { FhirResource }
