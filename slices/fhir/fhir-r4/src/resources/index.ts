export {
  FhirResourceSchema,
  hasIdentifier,
  identifiersOf,
  isOfResourceType,
  resourceTypeCannotHoldIdentifiers,
} from './fhir-resource.ts'
export type { FhirResource } from './fhir-resource.ts'
export {
  type FhirResourceWithId,
  hasId,
  literalReferenceOf,
  sameStoredResource,
  StoredResourceSchema,
} from './fhir-resource-with-id.ts'
export type { FhirResourceWithoutId } from './fhir-resource-without-id.ts'
export * as EquivalentLiteralReferences from './equivalent-literal-references.ts'
export * as LiteralReference from './literal-reference.ts'
export * as LiteralReferenceClaim from './literal-reference-claim.ts'
export * as LogicalReference from './logical-reference.ts'
export { referenceNames } from './reference-names.ts'
export * as DateSearchParam from './search/date-search-param.ts'
export * as StringSearchParam from './search/string-search-param.ts'
export * as TokenSearchParam from './search/token-search-param.ts'
export * as ReferenceRewrite from './reference-rewrite.ts'
export * as ContainedResources from './contained-resources.ts'
export * as ResourceAttachments from './resource-attachments.ts'
export * as ResourceDateTimes from './resource-date-times.ts'
export * as ResourcePeriods from './resource-periods.ts'
export * as ResourceQuantities from './resource-quantities.ts'
export * as ResourceReferences from './resource-references.ts'
export * as ResourceType from './resource-type.ts'
export { statusOf } from './resource-status.ts'
export { patientFieldOf, withPatientReferenceTyped, withSubject } from './patient-reference.ts'
export * as PatientSubject from './patient-subject.ts'
export * from './allergy-intolerance/index.ts'
export * from './binary/index.ts'
export * from './care-plan/index.ts'
export * from './condition/index.ts'
export * from './consent/index.ts'
export * from './diagnostic-report/index.ts'
export * from './document-reference/index.ts'
export * from './endpoint/index.ts'
export * from './goal/index.ts'
export * from './imaging-study/index.ts'
export * from './immunization/index.ts'
export * from './list/index.ts'
export * from './location/index.ts'
export * from './medication/index.ts'
export * from './medication-administration/index.ts'
export * from './medication-dispense/index.ts'
export * from './medication-request/index.ts'
export * from './medication-statement/index.ts'
export * from './observation/index.ts'
export * from './organization/index.ts'
export * from './patient/index.ts'
export * from './plan-definition/index.ts'
export * from './practitioner/index.ts'
export * from './procedure/index.ts'
export * from './provenance/index.ts'
export * from './service-request/index.ts'

// Named decoded interfaces, re-exported at the top level so a downstream
// package whose inferred types embed them can name them in its generated
// declarations (TS2883 — see `fhir-r4/docs/Consumer Gotchas Reference.md`).
export type { Type as ConsentProvisionType } from './consent/consent-provision.ts'
export type { Type as PlanDefinitionActionType } from './plan-definition/plan-definition-action.ts'
