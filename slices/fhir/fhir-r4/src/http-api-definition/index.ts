// oxlint-disable import/max-dependencies -- the API is one group per resource type, each its own module
import { HttpApi, type HttpApiError } from '@effect/platform'
import * as AllergyIntolerance from './allergy-intolerance.ts'
import * as Binary from './binary.ts'
import * as Bundle from './bundle.ts'
import * as CarePlan from './care-plan.ts'
import * as Condition from './condition.ts'
import * as DiagnosticReport from './diagnostic-report.ts'
import * as DocumentReference from './document-reference.ts'
import * as Goal from './goal.ts'
import * as ImagingStudy from './imaging-study.ts'
import * as Immunization from './immunization.ts'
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
  | typeof Patient.httpApiGroup
  | typeof Binary.httpApiGroup
  | typeof Observation.httpApiGroup
  | typeof MedicationRequest.httpApiGroup
  | typeof MedicationDispense.httpApiGroup
  | typeof MedicationStatement.httpApiGroup
  | typeof DocumentReference.httpApiGroup
  | typeof DiagnosticReport.httpApiGroup
  | typeof Practitioner.httpApiGroup
  | typeof ServiceRequest.httpApiGroup
  | typeof ImagingStudy.httpApiGroup
  | typeof CarePlan.httpApiGroup
  | typeof Goal.httpApiGroup
  | typeof PlanDefinition.httpApiGroup
  | typeof Procedure.httpApiGroup
  | typeof Organization.httpApiGroup
  | typeof Immunization.httpApiGroup
  | typeof Location.httpApiGroup
  | typeof Condition.httpApiGroup
  | typeof AllergyIntolerance.httpApiGroup
  | typeof MedicationAdministration.httpApiGroup
  | typeof Provenance.httpApiGroup
  | typeof Bundle.httpApiGroup,
  HttpApiError.HttpApiDecodeError
> = HttpApi.make('FhirResourcesApi')
  .add(Patient.httpApiGroup)
  .add(Binary.httpApiGroup)
  .add(Observation.httpApiGroup)
  .add(MedicationRequest.httpApiGroup)
  .add(MedicationDispense.httpApiGroup)
  .add(MedicationStatement.httpApiGroup)
  .add(DocumentReference.httpApiGroup)
  .add(DiagnosticReport.httpApiGroup)
  .add(Practitioner.httpApiGroup)
  .add(ServiceRequest.httpApiGroup)
  .add(ImagingStudy.httpApiGroup)
  .add(CarePlan.httpApiGroup)
  .add(Goal.httpApiGroup)
  .add(PlanDefinition.httpApiGroup)
  .add(Procedure.httpApiGroup)
  .add(Organization.httpApiGroup)
  .add(Immunization.httpApiGroup)
  .add(Location.httpApiGroup)
  .add(Condition.httpApiGroup)
  .add(AllergyIntolerance.httpApiGroup)
  .add(MedicationAdministration.httpApiGroup)
  .add(Provenance.httpApiGroup)
  .add(Bundle.httpApiGroup)

export {
  FhirResourcesApi,
  AllergyIntolerance,
  Binary,
  Bundle,
  CarePlan,
  Condition,
  DiagnosticReport,
  DocumentReference,
  Goal,
  ImagingStudy,
  Immunization,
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
