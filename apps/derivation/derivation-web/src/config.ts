import type { SmartRegistration } from '@wildflowerhealthio/fhir-r4-react/smart'
import type { SmartAppTelemetry } from '@wildflowerhealthio/smart-app-react'

/**
 * The scopes Derivation asks for, the same for an EHR launch and a standalone
 * connect: EHR launch, then read Patients, and read, create and update the
 * Observations a rule reads and writes, the Devices that are the rules, and
 * the Provenances that say what each value was worked out from. `system/` scopes only, with no
 * `launch/patient`: the reader picks the patient in the app (`smart-app-react`'s
 * `PatientPicker`). An EHR launch that puts a patient in context opens on that
 * patient.
 *
 * The app's App Catalog entry declares this same set, the scopes the launcher
 * registers the app with; `app-catalog-web`'s `catalog-registrations.test.ts`
 * holds the two together. A scope added here alone sends the next sign-in to
 * the Owner with a warning.
 *
 * The bare `launch` scope is formally EHR-context-only per the SMART App
 * Launch IG (a standalone launch has no EHR context to launch into);
 * sandboxes such as SmartHealthIT tolerate it, and it is kept on the
 * standalone connect as the sibling apps keep it. If a server rejects the
 * authorize request over it, dropping `launch` is the first thing to try.
 */
const DERIVATION_SCOPE =
  'launch openid fhirUser system/Device.crus system/Observation.crus system/Patient.rs system/Provenance.crus'

/**
 * The OAuth client the build signs in as:
 *
 * - A **production** build, published to
 *   `https://derivation.wildflowerhealth.io/`, signs in as the client its App
 *   Catalog entry preassigns.
 * - The **vite dev server** signs in as a client no server holds in advance:
 *   its first sign-in asks the Owner, with a warning.
 */
const DERIVATION_CLIENT_ID = import.meta.env.DEV
  ? 'c6b6223e362a805ae64852c76db544b9'
  : 'e21bfc2b2c812bad0a38c900e676f75f'

/**
 * SMART registration for every launch the app root starts: one its URL
 * carries (`iss` / `launch`, read off the URL by the app root) and the
 * standalone connect menu's, where the user picks the FHIR server. So `iss` is
 * not set here, and `redirectUri` (the app root) is computed at launch time
 * from the current origin.
 */
const smartRegistration: SmartRegistration = {
  clientId: DERIVATION_CLIENT_ID,
  scope: DERIVATION_SCOPE,
}

/**
 * Where this app's telemetry goes once the visitor consents to it: its own
 * Sentry project, whose DSN is the `VITE_SENTRY_DSN_DERIVATION_WEB` build
 * variable, with `derivation-web` as the `app` tag. A build that sets no DSN
 * reports nothing.
 */
const smartAppTelemetry: SmartAppTelemetry = {
  dsn: import.meta.env.VITE_SENTRY_DSN_DERIVATION_WEB ?? '',
  app: 'derivation-web',
}

export { DERIVATION_SCOPE, smartAppTelemetry, smartRegistration }
