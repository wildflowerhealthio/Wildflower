import { HttpApiEndpoint, HttpApiGroup } from '@effect/platform'
import { InsufficientScopeSchema } from '@wildflowerhealthio/shared-structures-core/http-api-definition'
import { Schema } from 'effect'

import { PatientLimit } from '../domain/index.ts'
import { RequireAuthMiddleware } from './require-auth.ts'

/**
 * Trust-on-first-use standing for the requesting app, tagged on `status`. Lets an
 * unknown `client_id`, or a known client whose redirect/scopes fall outside its
 * allowlist, reach the Owner consent page instead of being rejected outright — the
 * Owner is warned and must acknowledge before approving.
 *
 * - `registered` — the app, redirect URI, and every requested scope all match its
 *   existing registration. No warning is due.
 * - `new` — no registration exists for this `client_id` at all; the app has never
 *   been seen before. Approving will register it with the granted scopes.
 * - `changed` — the app is registered, but this request's redirect URI is not on
 *   its allowlist (`redirectUriIsNew`) and/or it asks for scopes
 *   (`newScopes`, a subset of the consent's `scopes`, in request order) outside its
 *   previously allowed set.
 */
const OAuthConsentRegistrationSchema = Schema.Union(
  Schema.Struct({ status: Schema.Literal('registered') }),
  Schema.Struct({ status: Schema.Literal('new') }),
  Schema.Struct({
    status: Schema.Literal('changed'),
    redirectUriIsNew: Schema.Boolean,
    newScopes: Schema.Array(Schema.String),
  })
)

/**
 * The FHIR scopes an app's standing grant already holds, and who its
 * `patient/` ones may reach. A grant holds one set of scopes for everyone in its limit, so an
 * approval that adds a patient brings them those, and one that adds
 * a `patient/` scope brings it to everyone in `patientLimit`.
 */
const StandingPatientAccessSchema = Schema.Struct({
  patientLimit: PatientLimit.Schema,
  scopes: Schema.Array(Schema.String),
})

const OAuthConsentSchema = Schema.Struct({
  id: Schema.String,
  clientId: Schema.String,
  /**
   * The client's registered display name — the consent UI's primary identity
   * for the app. The server falls back to the raw `clientId` when the client
   * registration lookup misses, so this is always present.
   */
  clientName: Schema.String,
  scopes: Schema.Array(Schema.String),
  redirectUri: Schema.String,
  preApprovedScopes: Schema.Array(Schema.String),
  patient: Schema.NullishOr(Schema.String),
  /**
   * The patient the request's SMART launch names, whom an approval must name
   * (`409` {@link LaunchPatientMismatchSchema} otherwise); `null` when no
   * launch names one, as for a plain OAuth request.
   */
  launchBoundPatient: Schema.NullOr(Schema.String),
  /**
   * The trust-on-first-use standing this request was resolved with — see
   * {@link OAuthConsentRegistrationSchema}. Drives the Owner-facing warning
   * callout and gates whether {@link ApproveOAuthConsentBody.acknowledgedRegistrationChange}
   * is required.
   */
  registration: OAuthConsentRegistrationSchema,
  /**
   * The approval scopes the reader's own token lacks to approve this request
   * as asked: `wildflower/AuthorizationRequest.u` to decide it at all,
   * `wildflower/Grant.c` for the grant every approval records, both
   * `wildflower/Client.c` and `wildflower/Client.u` for the registration of
   * any client but the host app's (whatever its
   * {@link OAuthConsentRegistrationSchema}), and each resource scope the
   * request asks for. Empty when the reader may approve; otherwise an
   * approval answers `403 InsufficientScope` naming them, and the consent UI
   * asks the server's Owner in place of Allow.
   */
  missingApprovalScopes: Schema.Array(Schema.String),
  /**
   * What the app's standing grant already holds, and for whom — see
   * {@link StandingPatientAccessSchema}. `null` when the app has no standing
   * grant. Drives the card's notice that the approval gives a patient more
   * than it names, and gates whether
   * {@link ApproveOAuthConsentBody.acknowledgedPatientAccessWidening} is required.
   */
  standingPatientAccess: Schema.NullOr(StandingPatientAccessSchema),
})

const ApproveOAuthConsentBody = Schema.Struct({
  approvedScopes: Schema.Array(Schema.String),
  /**
   * The patient this approval's token is for, one `patientLimit` admits.
   * Required when a `patient/` scope is approved.
   */
  patient: Schema.NullishOr(Schema.String),
  /**
   * Who the app may have the approved `patient/` scopes for, added to the
   * limit its standing grant holds.
   */
  patientLimit: PatientLimit.Schema,
  /**
   * Whether the Owner ticked the "I recognise this app and this redirect
   * address" acknowledgment. Required (and enforced server-side) whenever the
   * consent's {@link OAuthConsentRegistrationSchema} status is `new` or
   * `changed`; ignored for `registered`. Send `false` when no acknowledgment
   * was shown (the `registered` case).
   */
  acknowledgedRegistrationChange: Schema.Boolean,
  /**
   * Whether the Owner ticked the acknowledgment that the approval gives a
   * patient `patient/` access beyond what it names. Required (and enforced
   * server-side) whenever it adds a patient to a standing grant that holds
   * such scopes, or adds such a scope to one that reaches patients this
   * approval doesn't name; ignored otherwise. Send `false` when no
   * acknowledgment was shown.
   */
  acknowledgedPatientAccessWidening: Schema.Boolean,
})

/**
 * The outcome of an OAuth consent decision. The `approved` and `denied` arms
 * carry an optional `redirect`: an authorization-code-flow decision returns the
 * client callback URL the caller should navigate to (`code` + `state` on an
 * approval, `error=access_denied` + `state` on a denial; mirrors
 * `authorization-server-rust`'s `ConsentResult`, serde tag `status`, skipped
 * when absent); device-flow decisions omit it.
 */
const OAuthConsentResultSchema = Schema.Union(
  Schema.Struct({ status: Schema.Literal('approved'), redirect: Schema.optional(Schema.String) }),
  Schema.Struct({ status: Schema.Literal('denied'), redirect: Schema.optional(Schema.String) }),
  Schema.Struct({ status: Schema.Literal('error'), message: Schema.String })
)

const OAuthConsentNotFoundSchema = Schema.Struct({
  error: Schema.Literal('OAuthConsentNotFound'),
  id: Schema.String,
})

/**
 * Returned when an approval of a `new` or `changed` {@link OAuthConsentRegistrationSchema}
 * arrives without `acknowledgedRegistrationChange: true` — the Owner must tick the
 * "I recognise this app" checkbox before the server will register/re-register the
 * client. Modeled as a 409 (conflict with the pending registration state) rather
 * than a 422; the exact status is provisional pending the server implementation.
 */
const RegistrationNotAcknowledgedSchema = Schema.Struct({
  error: Schema.Literal('RegistrationNotAcknowledged'),
  id: Schema.String,
})

/**
 * Returned when the consent's SMART App Launch bound a patient and the approval
 * names a different patient, or none. Nothing is written.
 */
const LaunchPatientMismatchSchema = Schema.Struct({
  error: Schema.Literal('LaunchPatientMismatch'),
  id: Schema.String,
})

/**
 * Returned when an approval would give a patient `patient/` access beyond what
 * it names (see {@link StandingPatientAccessSchema}) without
 * `acknowledgedPatientAccessWidening: true`. Nothing is written.
 */
const PatientAccessWideningNotAcknowledgedSchema = Schema.Struct({
  error: Schema.Literal('PatientAccessWideningNotAcknowledged'),
  id: Schema.String,
})

/**
 * Returned, in either flow, when an approval's `patient` is outside its own
 * `patientLimit`. Nothing is written.
 */
const PatientOutsideApprovedLimitSchema = Schema.Struct({
  error: Schema.Literal('PatientOutsideApprovedLimit'),
  patient: Schema.String,
})

/**
 * Returned, in either flow, when an approval grants `patientScopes` and names
 * no `patient`: its token would reach nobody. Nothing is written.
 */
const PatientNotNamedSchema = Schema.Struct({
  error: Schema.Literal('PatientNotNamed'),
  patientScopes: Schema.Array(Schema.String),
})

const httpApiGroup = HttpApiGroup.make('oauth-consent', { topLevel: false })
  .add(
    HttpApiEndpoint.get('GetOAuthConsent', '/oauth-consents/:id')
      .setPath(Schema.Struct({ id: Schema.String }))
      .addSuccess(OAuthConsentSchema)
      .addError(OAuthConsentNotFoundSchema, { status: 404 })
  )
  .add(
    HttpApiEndpoint.post('ApproveOAuthConsent', '/oauth-consents/:id/approve')
      .setPath(Schema.Struct({ id: Schema.String }))
      .setPayload(ApproveOAuthConsentBody)
      .addSuccess(OAuthConsentResultSchema)
      .addError(OAuthConsentNotFoundSchema, { status: 404 })
      .addError(RegistrationNotAcknowledgedSchema, { status: 409 })
      .addError(LaunchPatientMismatchSchema, { status: 409 })
      .addError(PatientAccessWideningNotAcknowledgedSchema, { status: 409 })
      .addError(PatientOutsideApprovedLimitSchema, { status: 409 })
      .addError(PatientNotNamedSchema, { status: 409 })
  )
  .add(
    HttpApiEndpoint.post('DenyOAuthConsent', '/oauth-consents/:id/deny')
      .setPath(Schema.Struct({ id: Schema.String }))
      .addSuccess(OAuthConsentResultSchema)
      .addError(OAuthConsentNotFoundSchema, { status: 404 })
  )
  // "Ask the server's owner": raise the request for the Owner, so the host
  // notifies. Decides nothing; gated, like the read, on `.r`. Raising spends
  // from the authorization start limit, a `429` (undeclared, so a failure
  // here) when refused; asking about a request already raised spends nothing.
  .add(
    HttpApiEndpoint.post('AskOwnerOAuthConsent', '/oauth-consents/:id/ask-owner')
      .setPath(Schema.Struct({ id: Schema.String }))
      .addSuccess(Schema.Void, { status: 204 })
      .addError(OAuthConsentNotFoundSchema, { status: 404 })
  )
  // Every endpoint here is scope-gated (`wildflower/AuthorizationRequest.r` to
  // read or ask the owner, `.u` to decide), and an approval additionally
  // answers the same `403` when the approver's own token lacks one of its
  // `missingApprovalScopes` or a resource scope it names. So
  // the shared `403 InsufficientScope` is declared once at the group level: the
  // generated client decodes it, naming the missing scopes, and the consent
  // form's error surface can offer the step-up instead of an opaque failure.
  .addError(InsufficientScopeSchema, { status: 403 })
  .middleware(RequireAuthMiddleware)
  .prefix('/authorization')

export {
  httpApiGroup,
  OAuthConsentSchema,
  OAuthConsentRegistrationSchema,
  OAuthConsentResultSchema,
  OAuthConsentNotFoundSchema,
  RegistrationNotAcknowledgedSchema,
  LaunchPatientMismatchSchema,
  PatientAccessWideningNotAcknowledgedSchema,
  PatientNotNamedSchema,
  PatientOutsideApprovedLimitSchema,
  StandingPatientAccessSchema,
  ApproveOAuthConsentBody,
}
