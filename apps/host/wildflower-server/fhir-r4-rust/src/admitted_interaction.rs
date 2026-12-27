//! MODEL SKETCH, not compiled: no `mod` line names this file. The model in a
//! page: `docs/Interaction Gate Explanation.md`.
//!
//! The capability HFS is reached through. An [`AdmittedInteraction`] is one
//! request that classified as an interaction and whose caller's grant covers
//! what that interaction needs. Its two constructors are the check, in the
//! sense `Scoped<F>` is for every other surface
//! (`docs/Authorization/Scope-Gated Endpoints Explanation.md`): [`Hfs`] takes
//! nothing else, so there is no way to hand HFS a request without it.
//!
//! It differs from `Scoped<F>` in one way. A `Scoped<F>` is a capability over
//! a store for a kind of work, gated by a fixed scope set. What a FHIR request
//! needs depends on the request, so this is the data-dependent flavour taken
//! to its end: one capability for one request.

use axum::extract::{FromRequest, Request};
use axum::response::Response;
use wildflowerhealthio_scope_capabilities::MissingScopes;
use wildflowerhealthio_scopes::Grant;

use crate::hfs::Hfs;
use crate::interaction::classify::{InteractionRequest, NotServed};
use crate::interaction::search_reach::ReferenceTargets;

/// Who is asking, as the host's bearer gate left it on the request.
#[derive(Debug, Clone)]
pub enum Caller {
    /// The gate verified a token and attached its scope claim
    /// (`ScopeClaims`): the grant it parses to.
    Verified(Grant),
    /// The gate let the request through unverified: its path is on the gate's
    /// exempt list, and no claim is attached.
    Unverified,
}

/// A request that is an interaction its caller may perform.
pub struct AdmittedInteraction {
    request: InteractionRequest,
}

impl AdmittedInteraction {
    /// Admit `request` for `caller`:
    ///
    /// | Requirement | Caller | |
    /// | --- | --- | --- |
    /// | `Public` | either | admitted |
    /// | `Scopes` | `Verified`, covering all | admitted |
    /// | `Scopes` | `Verified`, not covering all | [`NotAdmitted::MissingScopes`] |
    /// | `Scopes` | `Unverified` | [`NotAdmitted::ExemptPathNotPublic`] |
    ///
    /// Coverage is `Grant::missing_scopes`, the test `Scoped<F>` runs.
    ///
    /// # Errors
    ///
    /// [`NotAdmitted`], as the table says.
    pub fn admit(caller: &Caller, request: InteractionRequest) -> Result<Self, NotAdmitted> {
        todo!()
    }

    #[must_use]
    pub fn request(&self) -> &InteractionRequest {
        &self.request
    }

    /// Give up the request, for [`Hfs`] to forward.
    pub(crate) fn into_request(self) -> Request {
        todo!()
    }
}

/// Why a request that is an interaction was not admitted.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum NotAdmitted {
    /// The caller's grant does not cover these. A `403` whose
    /// `OperationOutcome` (`forbidden`) names them, with
    /// `WWW-Authenticate: Bearer error="insufficient_scope"` and the scopes
    /// in its `scope` attribute (RFC 6750).
    MissingScopes(MissingScopes),
    /// A wiring fault: the bearer gate exempted a path whose interaction is
    /// not public. A `500`, never an admission.
    ExemptPathNotPublic,
}

/// What the FHIR API's handlers share: HFS behind its one door, and the table
/// search classification reads.
#[derive(Clone)]
pub struct FhirApiState {
    pub(crate) hfs: Hfs,
    pub(crate) reference_targets: std::sync::Arc<ReferenceTargets>,
}

/// The extractor form, for the FHIR API's one handler: classify the request,
/// read the caller off its extensions, admit. Rejects with the host's `404`
/// for [`NotServed::NotAnInteraction`], a `400` for a malformed body, and
/// [`NotAdmitted`]'s responses.
impl FromRequest<FhirApiState> for AdmittedInteraction {
    type Rejection = Response;

    async fn from_request(request: Request, state: &FhirApiState) -> Result<Self, Self::Rejection> {
        todo!("InteractionRequest::classify, then Self::admit")
    }
}
