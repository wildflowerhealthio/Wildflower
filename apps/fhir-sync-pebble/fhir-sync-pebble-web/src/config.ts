import type { SmartRegistration } from '@wildflowerhealthio/fhir-r4-react/smart'
import type { SmartAppTelemetry } from '@wildflowerhealthio/smart-app-react'

/**
 * SMART registration for the standalone connect flow — the only way this app is
 * launched. The Pebble phone app opens the page from the watchapp's settings,
 * the user picks a FHIR server in the `ConnectMenu`, and after signing in picks
 * the patient on the settings page itself.
 *
 * The scopes are exactly what the page and the watch need and nothing more:
 *
 * - `openid`, `fhirUser` — the same identity pair every first-party app asks
 *   for.
 * - `system/Patient.rs` — read and search the server's patients: the settings
 *   page lists them, with their names and birth dates, for the user to pick the
 *   one the watch will record for.
 * - `system/Observation.cu` — the watch's whole job: sync the steps, sleep and
 *   heart rate the Pebble records as Observations for the picked patient.
 *   `u` as well as `c` because the sync's transaction PUTs each Observation
 *   under a deterministic id, and a PUT is an update. The
 *   watch's PebbleKit JS uses the access token this page hands it, so whatever
 *   this scope set grants is what the watch can do.
 *
 * `system/` rather than `patient/`, as the other first-party apps: the patient
 * is picked on this page, after the grant, so the token carries no patient
 * context and a `patient/` scope would reach nothing. There is no
 * `launch/patient` for the same reason, and no bare `launch`: that scope is
 * EHR-launch-only, and no EHR launches this app.
 *
 * A **production** build, published to
 * `https://fhir-sync-pebble.wildflowerhealth.io/`, signs in as the client the
 * app's App Catalog entry names, and the **vite dev server** as one of its own.
 * A server creates either when the Owner approves its first sign-in, a dev
 * build's with a warning. The entry declares this same scope string;
 * `app-catalog-web`'s `catalog-registrations.test.ts` holds the two together.
 */
const smartRegistration: SmartRegistration = {
  clientId: import.meta.env.DEV
    ? '61e195d6b08bab6bf2cedb1ef3831fa7'
    : '6847df97d54c31936d54ca1b36b3bb09',
  scope: 'openid fhirUser system/Patient.rs system/Observation.cu',
}

/**
 * The `sessionStorage` key the Pebble phone app's `return_to` is kept under
 * across the SMART login: `main.tsx` keeps it before the login navigates away,
 * and `App` recalls it once the callback lands.
 */
const RETURN_TO_STORAGE_KEY = 'fhir-sync-pebble:return-to'

/**
 * Where this app's telemetry goes once the visitor consents to it: its own
 * Sentry project, whose DSN is the `VITE_SENTRY_DSN_FHIR_SYNC_PEBBLE_WEB` build variable, with
 * `fhir-sync-pebble-web` as the `app` tag. A build that sets no DSN reports nothing.
 */
const smartAppTelemetry: SmartAppTelemetry = {
  dsn: import.meta.env.VITE_SENTRY_DSN_FHIR_SYNC_PEBBLE_WEB ?? '',
  app: 'fhir-sync-pebble-web',
}

export { RETURN_TO_STORAGE_KEY, smartAppTelemetry, smartRegistration }
