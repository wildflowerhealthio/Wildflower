import type { SmartRegistration } from '@wildflowerhealthio/fhir-r4-react/smart'
import type { SmartAppTelemetry } from '@wildflowerhealthio/smart-app-react'

/**
 * The scopes Derivation asks for, the same for an EHR launch and a standalone
 * connect: EHR launch, then read the records a rule reads (Devices,
 * MedicationAdministrations, MedicationRequests, Observations, Patients and
 * Provenances), and create and update the ones it writes (Devices,
 * Observations and Provenances). `system/` scopes only, with no
 * `launch/patient`: the reader picks the patient in the app (`smart-app-react`'s
 * `PatientPicker`). An EHR launch that puts a patient in context opens on that
 * patient.
 *
 * The seeded OAuth clients carry exactly this set — the production client (the
 * authorization server migration `0054_seed_derivation_client`) and the
 * debug-only `derivation-dev` client in `authorization-server-rust`'s
 * `seed_dev_app_clients` — so a scope added here alone fails `/authorize`
 * against a Wildflower host.
 *
 * The bare `launch` scope is formally EHR-context-only per the SMART App
 * Launch IG (a standalone launch has no EHR context to launch into);
 * sandboxes such as SmartHealthIT tolerate it, and it is kept on the
 * standalone connect as the sibling apps keep it. If a server rejects the
 * authorize request over it, dropping `launch` is the first thing to try.
 */
const DERIVATION_SCOPE =
  'launch openid fhirUser system/Device.crus system/MedicationAdministration.rs system/MedicationRequest.rs system/Observation.crus system/Patient.rs system/Provenance.crus'

/**
 * The OAuth client the build launches as, which depends on how it is served:
 *
 * - A **production** build is published to
 *   `https://derivation.wildflowerhealth.io/` and launches as the
 *   `derivation` tile's client, `e21bfc2b2c812bad0a38c900e676f75f`.
 * - The **vite dev server** (`vp run -F @wildflowerhealthio/derivation-web dev`,
 *   on the port `dev-app-ports.json` pins) launches as the `derivation-dev`
 *   tile's client, `c6b6223e362a805ae64852c76db544b9`.
 *
 * The ids are random (`openssl rand -hex 16`), not the tile ids. Either way
 * `clientId` equals the app row's `client_id`: a launch checks the caller's
 * grant against that client's scopes, and `/authorize` matches the redirect
 * against that client's registered URIs.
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
