import type { SmartRegistration } from '@wildflowerhealthio/fhir-r4-react/smart'
import type { SmartAppTelemetry } from '@wildflowerhealthio/smart-app-react'

/**
 * SMART registration for the page's sign-in. The Pebble phone app opens the
 * page from the watchapp's settings, the user picks the FHIR server the
 * lifters' records are on in the `ConnectMenu`, and after signing in chooses
 * who is lifting on the page itself.
 *
 * The scopes are the read half of Strength's (`strength-web`'s
 * `STRENGTH_SCOPE`), because the page reads each lifter's training record as
 * Strength does and writes nothing:
 *
 * - `openid`, `fhirUser` — the identity pair every first-party app asks for.
 * - `system/Patient.rs` — the server's patients, to choose the lifters from.
 * - `system/PlanDefinition.rs`, `system/ServiceRequest.rs`,
 *   `system/Procedure.rs`, `system/Observation.rs` — a lifter's program, the
 *   load they are at on each exercise, their workouts and their sets
 *   (`strength-record`'s `readTrainingRecord`).
 *
 * `system/` rather than `patient/`: the lifters are chosen on this page,
 * after the grant, and one sign-in reads both lifters' records. No bare
 * `launch`, which Strength asks for: that scope is EHR-launch-only, and no
 * EHR launches this page.
 *
 * `clientId` depends on how this build is being served:
 *
 * - A **production** build is published to
 *   `https://watch-lifts.wildflowerhealth.io/` and authorizes as the
 *   `41525769337d543d1206bfcca47f2e99` client (the authorization server
 *   migration `0052_seed_watch_lifts_client`), which registers that URL.
 * - The **vite dev server** (`vp run -F @wildflowerhealthio/watch-lifts-web dev`,
 *   on the port `dev-app-ports.json` pins) authorizes as the debug-only
 *   `36d72f27a60c98d9fbda9f8f7f1476dc` client (`authorization-server-rust`'s
 *   `seed_dev_app_clients`), which registers `http://localhost:{port}/`.
 *
 * The scope string MUST equal the clients' `allowed_scopes` element for
 * element: a scope the page requests but the client is not allowed fails
 * `/authorize`. A test in `authorization-server-rust`'s `seeding.rs` reads
 * this file and pins both clients to it.
 */
const WATCH_LIFTS_SCOPE =
  'openid fhirUser system/Patient.rs system/PlanDefinition.rs system/ServiceRequest.rs system/Procedure.rs system/Observation.rs'

const smartRegistration: SmartRegistration = {
  clientId: import.meta.env.DEV
    ? '36d72f27a60c98d9fbda9f8f7f1476dc'
    : '41525769337d543d1206bfcca47f2e99',
  scope: WATCH_LIFTS_SCOPE,
}

/**
 * The `sessionStorage` key the Pebble phone app's `return_to` is kept under
 * across the sign-in: `main.tsx` keeps it before the sign-in navigates away,
 * and the page recalls it once the callback lands.
 */
const RETURN_TO_STORAGE_KEY = 'watch-lifts:return-to'

/**
 * The `sessionStorage` key the weights the page was opened with are kept
 * under across the sign-in, as the JSON the `weights` query parameter held.
 */
const WEIGHTS_STORAGE_KEY = 'watch-lifts:weights'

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
  RETURN_TO_STORAGE_KEY,
  smartAppTelemetry,
  smartRegistration,
  WATCH_LIFTS_SCOPE,
  WEIGHTS_STORAGE_KEY,
}
