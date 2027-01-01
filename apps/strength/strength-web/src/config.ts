import type { SmartRegistration } from '@wildflowerhealthio/fhir-r4-react/smart'
import type { SmartAppTelemetry } from '@wildflowerhealthio/smart-app-react'

/**
 * The scopes Strength asks for, the same for an EHR launch and a
 * standalone connect: EHR launch, then read Patients, and read and write the
 * four resource types a lifter's program is stored as —
 * the training plan definition (`PlanDefinition`), the `ServiceRequest` per
 * exercise, a `Procedure` per workout and an `Observation` per set.
 *
 * SMART v2 letters: `crus` is create + read + update + search. Every write is
 * a `PUT /{type}/{client-minted id}` entry in one `Bundle` — an update
 * that creates the resource the first time — so a server that gates
 * update-as-create on `create` accepts it; the app never deletes. `system/`
 * only, with no `launch/patient`, as the sibling apps ask: the reader picks
 * the lifter in the app (`smart-app-react`'s `PatientPicker`; an EHR launch
 * that puts a patient in context opens on them), every search is scoped to
 * them with `patient=`, and every resource written names them as its
 * `subject` (a `PlanDefinition` names no one). "All patients" searches
 * unscoped and writes nothing.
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
const STRENGTH_SCOPE =
  'launch openid fhirUser system/Patient.rs system/PlanDefinition.crus system/ServiceRequest.crus system/Procedure.crus system/Observation.crus'

/**
 * The OAuth client the build signs in as:
 *
 * - A **production** build, published to
 *   `https://strength.wildflowerhealth.io/`, signs in as the client its App
 *   Catalog entry preassigns.
 * - The **vite dev server** signs in as a client no server holds in advance:
 *   its first sign-in asks the Owner, with a warning.
 */
const STRENGTH_CLIENT_ID = import.meta.env.DEV
  ? '8467e680a05f1e92e22864e923144e5a'
  : 'bdf9fc5cb5a28c6683b49896b0ef8a75'

/**
 * SMART registration for every launch the app root starts: one its URL
 * carries (`iss` / `launch`, read off the URL by the app root) and the
 * standalone connect menu's, where the user picks the FHIR server. So `iss` is
 * not set here, and `redirectUri` (the app root) is computed at launch time
 * from the current origin.
 */
const smartRegistration: SmartRegistration = {
  clientId: STRENGTH_CLIENT_ID,
  scope: STRENGTH_SCOPE,
}

/**
 * Where this app's telemetry goes once the visitor consents to it: its own
 * Sentry project, whose DSN is the `VITE_SENTRY_DSN_STRENGTH_WEB` build
 * variable, with `strength-web` as the `app` tag. A build that sets no DSN
 * reports nothing.
 */
const smartAppTelemetry: SmartAppTelemetry = {
  dsn: import.meta.env.VITE_SENTRY_DSN_STRENGTH_WEB ?? '',
  app: 'strength-web',
}

export { STRENGTH_SCOPE, smartAppTelemetry, smartRegistration }
