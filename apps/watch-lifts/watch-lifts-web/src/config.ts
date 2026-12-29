import type { SmartRegistration } from '@wildflowerhealthio/fhir-r4-react/smart'
import type { SmartAppTelemetry } from '@wildflowerhealthio/smart-app-react'

/**
 * The scopes the OAuth clients registered for this page allow: Strength's
 * (`strength-web`'s `STRENGTH_SCOPE`) without writing a program, enough to
 * read each lifter's training record and write a finished workout to it as
 * Strength does.
 *
 * - `openid`, `fhirUser` — the identity pair every first-party app asks for.
 * - `system/Patient.rs` — the server's patients, to choose the lifters from.
 * - `system/PlanDefinition.rs` — a lifter's program.
 * - `system/ServiceRequest.crus`, `system/Procedure.crus`,
 *   `system/Observation.crus` — the load they are at on each exercise, their
 *   workouts and their sets, all of which writing a workout writes.
 *
 * `system/` rather than `patient/`: one sign-in reads and writes both lifters'
 * records.
 * No bare `launch`, which Strength asks for: that scope is EHR-launch-only,
 * and no EHR launches this page.
 *
 * The string MUST equal the clients' `allowed_scopes` element for element. A
 * test in `authorization-server-rust`'s `seeding.rs` reads this file and pins
 * both clients to it.
 */
const WATCH_LIFTS_SCOPE =
  'openid fhirUser system/Patient.rs system/PlanDefinition.rs system/ServiceRequest.crus system/Procedure.crus system/Observation.crus'

/**
 * The client a production build, published at
 * `https://watch-lifts.wildflowerhealth.io/`, authorizes as: the one the
 * authorization server migration `0052_seed_watch_lifts_client` registers
 * with that URL as its redirect, and `0053_watch_lifts_writes_workouts` lets
 * write.
 */
const WATCH_LIFTS_CLIENT_ID = '41525769337d543d1206bfcca47f2e99'

/**
 * The debug-only client the vite dev server authorizes as
 * (`authorization-server-rust`'s `seed_dev_app_clients`), which registers
 * `http://localhost:{port}/` on the port `dev-app-ports.json` pins.
 */
const WATCH_LIFTS_DEV_CLIENT_ID = '36d72f27a60c98d9fbda9f8f7f1476dc'

/**
 * SMART registration for the page's sign-in. The Pebble phone app opens the
 * page from the watchapp's settings, the user picks the FHIR server the
 * lifters' records are on in the `ConnectMenu`, and after signing in chooses
 * who is lifting on the page itself.
 */
const smartRegistration: SmartRegistration = {
  clientId: import.meta.env.DEV ? WATCH_LIFTS_DEV_CLIENT_ID : WATCH_LIFTS_CLIENT_ID,
  scope: WATCH_LIFTS_SCOPE,
}

/**
 * The `sessionStorage` key the address the Pebble phone app opened the page
 * at is kept under across the sign-in, with its weights and `return_to`.
 */
const OPENED_AT_STORAGE_KEY = 'watch-lifts:opened-at'

/**
 * The `localStorage` key the patient ids of the lifters last chosen on this
 * device are kept under, so the next visit starts from the same choice.
 */
const CHOSEN_LIFTERS_STORAGE_KEY = 'watch-lifts:chosen-lifters'

/**
 * Where the page's telemetry goes once the visitor consents to it: its own
 * Sentry project, whose DSN is the `VITE_SENTRY_DSN_WATCH_LIFTS_WEB` build
 * variable, with `watch-lifts-web` as the `app` tag. A build that sets no DSN
 * reports nothing.
 */
const smartAppTelemetry: SmartAppTelemetry = {
  dsn: import.meta.env.VITE_SENTRY_DSN_WATCH_LIFTS_WEB ?? '',
  app: 'watch-lifts-web',
}

export {
  CHOSEN_LIFTERS_STORAGE_KEY,
  OPENED_AT_STORAGE_KEY,
  smartAppTelemetry,
  smartRegistration,
  WATCH_LIFTS_CLIENT_ID,
  WATCH_LIFTS_DEV_CLIENT_ID,
  WATCH_LIFTS_SCOPE,
}
