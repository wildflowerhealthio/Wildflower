/**
 * Catalog entries for the registration tests, each a valid one, covering
 * what registering reads: with and without credentials, a `launchUrl` and
 * scopes, and with scopes that lack `launch`.
 */

import { Schema } from 'effect'

import { growthChart } from '../catalog-arbitraries.test-helpers.ts'
import { AppCatalog } from '../index.ts'
import type * as ClientRegistration from './client-registration.ts'
import { RequestedRegistration, requestedRegistrationOf } from './index.ts'

/** Decodes an entry as a catalog app, so every sample is one a catalog could hold. */
const decodeApp = Schema.decodeUnknownSync(AppCatalog.App)

const { launchUrl: _growthChartLaunchUrl, ...growthChartWithoutLaunchUrl } = growthChart

/** Launched from a launcher, preassigned with credentials, a launch page and scopes. */
const medications: AppCatalog.App = decodeApp({
  ...growthChart,
  id: '51a557fd-12cb-427b-8136-5150f6ae5628',
  name: 'Wildflower Medications',
  iconUrl: 'https://app-catalog.wildflowerhealth.io/images/icons/medications.png',
  launchUrl: 'https://medications.wildflowerhealth.io/',
  registrationModes: ['preassigned'],
  preassignedCredentials: {
    clientId: '9769f8b274370708d0d3ebb2e3e59b7c',
    redirectUris: ['https://medications.wildflowerhealth.io/'],
    grantTypes: ['authorization_code', 'refresh_token'],
    tokenEndpointAuthMethod: 'none',
  },
  scopes: [
    'launch',
    'openid',
    'fhirUser',
    'system/MedicationRequest.rs',
    'system/Medication.rs',
    'system/Patient.rs',
  ],
})

/** Started from its own app: its scopes lack `launch`. */
const pebble: AppCatalog.App = decodeApp({
  ...growthChart,
  id: 'c2fad43c-0455-4041-9be6-48d6ad5cbe7c',
  name: 'FHIR Sync for Pebble',
  launchUrl: 'https://fhir-sync-pebble.wildflowerhealth.io/',
  registrationModes: ['preassigned'],
  preassignedCredentials: {
    clientId: '6847df97d54c31936d54ca1b36b3bb09',
    redirectUris: ['https://fhir-sync-pebble.wildflowerhealth.io/'],
    grantTypes: ['authorization_code', 'refresh_token'],
    tokenEndpointAuthMethod: 'none',
  },
  scopes: ['openid', 'fhirUser', 'system/Patient.rs', 'system/Observation.cu'],
})

/** Launched on the host it returns the Owner to, with a SMART v1 wildcard scope. */
const medicationViewer: AppCatalog.App = decodeApp({
  ...growthChart,
  id: 'c691cab5-7b97-4d4a-8c81-5a22517a33d4',
  name: 'Medication Viewer',
  launchUrl: 'https://mitre.github.io/smart-on-fhir-demo/launch.html',
  registrationModes: ['preassigned'],
  preassignedCredentials: {
    clientId: 'my_web_app',
    redirectUris: ['https://mitre.github.io/smart-on-fhir-demo/index.html'],
    grantTypes: ['authorization_code', 'refresh_token'],
    tokenEndpointAuthMethod: 'none',
  },
  scopes: ['launch', 'openid', 'fhirUser', 'patient/*.read'],
})

/** Carries no credentials: its first sign-in asks the Owner to confirm it. */
const withoutCredentials: AppCatalog.App = decodeApp({
  ...growthChart,
  scopes: ['launch', 'openid', 'patient/Observation.rs'],
})

/** Preassigned with credentials, but lists no scopes. */
const withoutScopes: AppCatalog.App = decodeApp({
  ...growthChart,
  id: '3d0c7a52-8f1e-4b6a-9c2d-7e5f4a3b2c10',
  name: 'Scopeless',
  registrationModes: ['preassigned'],
  preassignedCredentials: {
    clientId: 'scopeless',
    redirectUris: ['https://scopeless.example/'],
    grantTypes: ['authorization_code'],
    tokenEndpointAuthMethod: 'none',
  },
})

/** A backend service, so with no `launchUrl`, preassigned with credentials and `launch`. */
const withoutLaunchUrl: AppCatalog.App = decodeApp({
  ...growthChartWithoutLaunchUrl,
  id: '8b2e4c6a-1d3f-4e5a-8b7c-9d0e1f2a3b4c',
  name: 'Nightly Summary',
  type: 'backend-service',
  onboardingEndpoint: 'https://summary.example/onboard',
  offboardingEndpoint: 'https://summary.example/offboard',
  registrationModes: ['preassigned'],
  preassignedCredentials: {
    clientId: 'nightly-summary',
    redirectUris: ['https://summary.example/callback'],
    grantTypes: ['authorization_code'],
    tokenEndpointAuthMethod: 'none',
  },
  scopes: ['launch', 'openid', 'system/Observation.rs'],
})

/** Every sample entry. */
const catalogEntries: readonly AppCatalog.App[] = [
  medications,
  pebble,
  medicationViewer,
  withoutCredentials,
  withoutScopes,
  withoutLaunchUrl,
]

/** The metadata `app`'s entry asks to be registered with; it must ask for some. */
const metadataOf = (app: AppCatalog.App): ClientRegistration.ClientMetadata =>
  RequestedRegistration.$match(requestedRegistrationOf(app), {
    NoneInAdvance: () => {
      throw new Error(`${app.name} asks for no registration`)
    },
    Incomplete: () => {
      throw new Error(`${app.name}'s entry is incomplete`)
    },
    Requested: ({ clientMetadata }) => clientMetadata,
  })

export {
  catalogEntries,
  medications,
  medicationViewer,
  metadataOf,
  pebble,
  withoutCredentials,
  withoutLaunchUrl,
  withoutScopes,
}
