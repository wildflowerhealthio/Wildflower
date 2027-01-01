/*
 * `@wildflowerhealthio/fhir-r4/patient-minimal`: a narrowed `Patient`, the
 * patients a `Patient` search's answer lists, each read on its own, and the
 * display name of a patient's names, loading nothing but `effect`, for a
 * page that lists patients without the FHIR datatype registry.
 */
export * as LoosePatientSearchset from '../resources/patient/loose-patient-searchset.ts'
export * as PatientMinimal from '../resources/patient/patient-minimal.ts'
export { displayName } from '../data-types/complex/human-name-display.ts'
export type { Displayable } from '../data-types/complex/human-name-display.ts'
