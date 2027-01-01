//! SKETCH, not compiled and not yet a module of the crate.
//!
//! `POST /authorization/resets` — start the server's access over. Acquired
//! through the `LiveAccessResetter` facade. The body names which reset,
//! `{ "reset": "approvals" }` or `{ "reset": "approvals_and_apps" }`, and the
//! answer is `204`. The caller's own bearer is ended by it, so the next call
//! the caller makes is a `401`.
//!
//! In `authorization-core`'s `access-management.ts`:
//!
//! ```ts
//! const AccessResetSchema = Schema.Struct({
//!   reset: Schema.Literal('approvals', 'approvals_and_apps'),
//! })
//! HttpApiEndpoint.post('CreateReset', '/resets').setPayload(AccessResetSchema)
//! ```
//!
//! In the Authorization app, a last section on the access page, "Start
//! over", with two confirmed buttons: "Reset approvals" and "Reset approvals
//! and apps". Each dialog says what is lost. Once the reset answers, the page
//! returns to its landing and signs in again.

#[derive(Debug, Deserialize, ToSchema)]
struct ResetRequest {
    reset: AccessReset,
}

pub(super) async fn handle_create_reset(
    Scoped(access_resetter): Scoped<LiveAccessResetter>,
    caller: CallerClaims,
    Json(request): Json<ResetRequest>,
) -> Result<StatusCode, AuthorizationServerError>;
