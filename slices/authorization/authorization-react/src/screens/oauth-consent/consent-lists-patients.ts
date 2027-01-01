import { ScopeRequest } from '@wildflowerhealthio/scopes-core'

import type { OAuthConsentResource } from '../../queries/index.ts'
import { grantsLaunchPatient, hasPatientContextScope } from '../patient-bar/index.ts'

/**
 * Whether the card for `consent` can list the server's patients, so its
 * composer reads them only then: it requests a FHIR patient-context scope,
 * whose patient limit is chosen from them, or it requests `launch/patient`
 * and its launch names nobody, so the patient is picked from them.
 */
const consentListsPatients = (consent: OAuthConsentResource): boolean => {
  const { requested } = ScopeRequest.fromRequestedScopes({ optional: consent.scopes })
  return (
    hasPatientContextScope(requested) ||
    (consent.launchBoundPatient === null && grantsLaunchPatient(requested))
  )
}

export { consentListsPatients }
