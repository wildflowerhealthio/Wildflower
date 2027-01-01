import { ScopeRequest } from '@wildflowerhealthio/scopes-core'

import type { OAuthConsentResource } from '../../queries/index.ts'
import { hasPatientContextScope } from '../patient-bar/index.ts'

/**
 * Whether `consent` asks for a launch patient: it requests a FHIR
 * patient-context scope or `launch/patient`. The card can show its patient
 * bar only then, so its composer reads the patients only then.
 */
const consentAsksForPatient = (consent: OAuthConsentResource): boolean => {
  const { requested } = ScopeRequest.fromRequestedScopes({ optional: consent.scopes })
  return (
    hasPatientContextScope(requested) ||
    requested.known.some((known) => known.name === 'launch/patient')
  )
}

export { consentAsksForPatient }
