import { Scope } from '@wildflowerhealthio/scopes-core'

/**
 * Whether `scopes` hold a FHIR scope at the patient context (`patient/…`),
 * which reaches only the patient the token names: granting one takes a patient.
 */
const hasPatientContextScope = (scopes: Scope.MultiScope): boolean =>
  Scope.MultiScope.fhirScopes(scopes).some((scope) => scope.hasContext(Scope.Contexts.Fhir.patient))

export { hasPatientContextScope }
