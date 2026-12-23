// oxlint-disable import/max-dependencies -- the API is one group per resource type, each its own module
import { HttpApi, type HttpApiError } from '@effect/platform'
import * as AllergyIntolerance from './allergy-intolerance.ts'
import * as Binary from './binary.ts'
import * as Bundle from './bundle.ts'
import * as CarePlan from './care-plan.ts'
import * as Condition from './condition.ts'
import * as Consent from './consent.ts'
import * as DiagnosticReport from './diagnostic-report.ts'
import * as DocumentReference from './document-reference.ts'
import * as Endpoint from './endpoint.ts'
import * as Goal from './goal.ts'
import * as ImagingStudy from './imaging-study.ts'
import * as Immunization from './immunization.ts'
import * as List from './list.ts'
import * as Location from './location.ts'
import * as MedicationAdministration from './medication-administration.ts'
import * as MedicationDispense from './medication-dispense.ts'
import * as MedicationRequest from './medication-request.ts'
import * as MedicationStatement from './medication-statement.ts'
import * as Observation from './observation.ts'
import * as Organization from './organization.ts'
import * as Patient from './patient.ts'
import * as PlanDefinition from './plan-definition.ts'
import * as Practitioner from './practitioner.ts'
import * as Procedure from './procedure.ts'
import * as Provenance from './provenance.ts'
import * as ServiceRequest from './service-request.ts'

const FhirResourcesApi: HttpApi.HttpApi<
  'FhirResourcesApi',
  | typeof AllergyIntolerance.httpApiGroup
  | typeof Binary.httpApiGroup
  | typeof Bundle.httpApiGroup
  | typeof CarePlan.httpApiGroup
  | typeof Condition.httpApiGroup
  | typeof Consent.httpApiGroup
  | typeof DiagnosticReport.httpApiGroup
  | typeof DocumentReference.httpApiGroup
  | typeof Endpoint.httpApiGroup
  | typeof Goal.httpApiGroup
  | typeof ImagingStudy.httpApiGroup
  | typeof Immunization.httpApiGroup
  | typeof List.httpApiGroup
  | typeof Location.httpApiGroup
  | typeof MedicationAdministration.httpApiGroup
  | typeof MedicationDispense.httpApiGroup
  | typeof MedicationRequest.httpApiGroup
  | typeof MedicationStatement.httpApiGroup
  | typeof Observation.httpApiGroup
  | typeof Organization.httpApiGroup
  | typeof Patient.httpApiGroup
  | typeof PlanDefinition.httpApiGroup
  | typeof Practitioner.httpApiGroup
  | typeof Procedure.httpApiGroup
  | typeof Provenance.httpApiGroup
  | typeof ServiceRequest.httpApiGroup,
  HttpApiError.HttpApiDecodeError
> = HttpApi.make('FhirResourcesApi')
  .add(AllergyIntolerance.httpApiGroup)
  .add(Binary.httpApiGroup)
  .add(Bundle.httpApiGroup)
  .add(CarePlan.httpApiGroup)
  .add(Condition.httpApiGroup)
  .add(Consent.httpApiGroup)
  .add(DiagnosticReport.httpApiGroup)
  .add(DocumentReference.httpApiGroup)
  .add(Endpoint.httpApiGroup)
  .add(Goal.httpApiGroup)
  .add(ImagingStudy.httpApiGroup)
  .add(Immunization.httpApiGroup)
  .add(List.httpApiGroup)
  .add(Location.httpApiGroup)
  .add(MedicationAdministration.httpApiGroup)
  .add(MedicationDispense.httpApiGroup)
  .add(MedicationRequest.httpApiGroup)
  .add(MedicationStatement.httpApiGroup)
  .add(Observation.httpApiGroup)
  .add(Organization.httpApiGroup)
  .add(Patient.httpApiGroup)
  .add(PlanDefinition.httpApiGroup)
  .add(Practitioner.httpApiGroup)
  .add(Procedure.httpApiGroup)
  .add(Provenance.httpApiGroup)
  .add(ServiceRequest.httpApiGroup)

export {
  FhirResourcesApi,
  AllergyIntolerance,
  Binary,
  Bundle,
  CarePlan,
  Condition,
  Consent,
  DiagnosticReport,
  DocumentReference,
  Endpoint,
  Goal,
  ImagingStudy,
  Immunization,
  List,
  Location,
  MedicationAdministration,
  MedicationDispense,
  MedicationRequest,
  MedicationStatement,
  Observation,
  Organization,
  Patient,
  PlanDefinition,
  Practitioner,
  Procedure,
  Provenance,
  ServiceRequest,
}
