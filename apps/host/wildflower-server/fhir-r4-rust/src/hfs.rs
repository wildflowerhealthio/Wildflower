//! MODEL SKETCH, not compiled: no `mod` line names this file. The model in a
//! page: `docs/Interaction Gate Explanation.md`.
//!
//! HFS's router, behind its one door. `setup_fhir_r4` moves the router HFS
//! builds into an [`Hfs`] and keeps no other handle: the field is private to
//! this file, so nothing else in the crate, and nothing outside it, can send
//! HFS a request. `FhirR4Routers::raw_hfs_router` goes; what other slices
//! delegate to in process is the gated FHIR API (`fhir_r4_route.rs`).
//!
//! HFS's own authorization stays on underneath, over the same verifier and
//! the same scope claim. What each layer is trusted for:
//!
//! | | This crate's gate | HFS underneath |
//! | --- | --- | --- |
//! | Which requests are served at all | decides | answers only what reaches it |
//! | Who may perform an interaction, by type and permission, including every type a search or a bundle reaches | decides | checks again by its own reading of the path; a caller needs both |
//! | What the store holds: whether a resource exists, its version, `If-Match` | cannot see | decides |
//! | Whose export job it is, and the type of each file of it | cannot see | decides |
//! | Confining a `patient/` grant to its patient | does not; such a grant is not admitted | refuses such a grant, as its principal carries no patient |
//! | Whether a body is a valid resource | does not | decides |

use axum::response::Response;
use axum::Router;

use crate::admitted_interaction::{AdmittedInteraction, Caller};

/// HFS, reachable only with an [`AdmittedInteraction`].
#[derive(Clone)]
pub struct Hfs {
    router: Router,
}

impl Hfs {
    /// Take the router `helios_rest::create_app_with_auth_bulk_and_settings`
    /// built. Called once, by `setup_fhir_r4`.
    pub(crate) fn new(hfs_router: Router) -> Self {
        Self { router: hfs_router }
    }

    /// Have HFS perform `admitted`, and answer with its response.
    pub async fn perform(&self, admitted: AdmittedInteraction) -> Response {
        todo!("self.router.clone().oneshot(admitted.into_request())")
    }

    /// The web UI's per-user settings document (`/_user/settings`), which HFS
    /// serves and keys by the caller's token. Not an interaction: it is the
    /// second and last door, for a verified caller reading or writing its own
    /// document, and asks no scope. Question 7 in the Explanation doc.
    pub async fn web_ui_settings(
        &self,
        caller: &Caller,
        request: axum::extract::Request,
    ) -> Response {
        todo!("a 500 for Caller::Unverified; otherwise forwarded")
    }
}
