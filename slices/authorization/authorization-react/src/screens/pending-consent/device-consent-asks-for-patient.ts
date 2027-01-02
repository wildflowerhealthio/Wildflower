import { Grant } from '@wildflowerhealthio/scopes-core'

import type { DeviceConsent } from '../../queries/index.ts'
import { hasPatientContextScope } from '../patient-bar/index.ts'

/**
 * Whether `consent` asks for a patient: a device that requests a FHIR
 * patient-context scope. A browser pairing never does, since a browser session
 * binds no patient. The card can show its patient bar only then, so its
 * composer reads the patients only then.
 */
const deviceConsentAsksForPatient = (consent: DeviceConsent): boolean =>
  consent.kind === 'device' && hasPatientContextScope(Grant.parse(consent.startingScopes))

export { deviceConsentAsksForPatient }
