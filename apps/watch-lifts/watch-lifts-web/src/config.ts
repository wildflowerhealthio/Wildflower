/**
 * The scopes the OAuth clients registered for this page allow: the read half
 * of Strength's (`strength-web`'s `STRENGTH_SCOPE`), enough to read each
 * lifter's training record as Strength does and write nothing.
 *
 * - `openid`, `fhirUser` — the identity pair every first-party app asks for.
 * - `system/Patient.rs` — the server's patients, to choose the lifters from.
 * - `system/PlanDefinition.rs`, `system/ServiceRequest.rs`,
 *   `system/Procedure.rs`, `system/Observation.rs` — a lifter's program, the
 *   load they are at on each exercise, their workouts and their sets.
 *
 * `system/` rather than `patient/`: one sign-in reads both lifters' records.
 * No bare `launch`, which Strength asks for: that scope is EHR-launch-only,
 * and no EHR launches this page.
 *
 * The string MUST equal the clients' `allowed_scopes` element for element. A
 * test in `authorization-server-rust`'s `seeding.rs` reads this file and pins
 * both clients to it.
 */
const WATCH_LIFTS_SCOPE =
  'openid fhirUser system/Patient.rs system/PlanDefinition.rs system/ServiceRequest.rs system/Procedure.rs system/Observation.rs'

/**
 * The client a production build, published at
 * `https://watch-lifts.wildflowerhealth.io/`, authorizes as: the one the
 * authorization server migration `0052_seed_watch_lifts_client` registers
 * with that URL as its redirect.
 */
const WATCH_LIFTS_CLIENT_ID = '41525769337d543d1206bfcca47f2e99'

/**
 * The debug-only client the vite dev server authorizes as
 * (`authorization-server-rust`'s `seed_dev_app_clients`), which registers
 * `http://localhost:{port}/` on the port `dev-app-ports.json` pins.
 */
const WATCH_LIFTS_DEV_CLIENT_ID = '36d72f27a60c98d9fbda9f8f7f1476dc'

export { WATCH_LIFTS_CLIENT_ID, WATCH_LIFTS_DEV_CLIENT_ID, WATCH_LIFTS_SCOPE }
