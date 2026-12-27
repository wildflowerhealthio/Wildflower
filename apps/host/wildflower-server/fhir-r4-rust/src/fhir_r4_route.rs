//! MODEL SKETCH, not compiled: no `mod` line names this file. The model in a
//! page: `docs/Interaction Gate Explanation.md`.
//!
//! What the FHIR router answers, and how `setup_fhir_r4` composes it. Today's
//! `is_fhir_r4_route`, `FHIR_ROOT_SEGMENTS`, `FHIR_WELL_KNOWN_DOCUMENTS` and
//! `UNAUTHENTICATED_FHIR_PATHS` in `lib.rs` become this file.

use axum::http::{Method, Uri};
use axum::response::Response;
use axum::Router;

use crate::admitted_interaction::AdmittedInteraction;
use crate::hfs::Hfs;
use crate::interaction::{EverythingPatients, Interaction, Operation};

/// What a request the FHIR router answers is. A request that is none of
/// these is not FHIR's, and the host's root fallback gives it the host's
/// `404`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FhirR4Route {
    /// A FHIR interaction, by [`Interaction::is_named_by`]: served through
    /// [`AdmittedInteraction`].
    Interaction,
    /// `GET /.well-known/smart-configuration`: this crate's own discovery
    /// document, public.
    SmartDiscovery,
    /// `/ui` and everything under it: the web UI's pages, mounted beside the
    /// gated API and behind the UI's own session. A page is a client of the
    /// API like any other: its calls come back as interactions carrying the
    /// UI session's bearer (`user/*.cruds`), and are admitted by the same
    /// rule.
    WebUi,
    /// `/_user/settings`: the web UI's settings document, behind the bearer
    /// gate ([`Hfs::web_ui_settings`]).
    WebUiSettings,
}

impl FhirR4Route {
    /// The route `method` and `uri` name, or `None` when they are not FHIR's.
    #[must_use]
    pub fn of(method: &Method, uri: &Uri) -> Option<Self> {
        todo!()
    }
}

/// Whether a request belongs to the FHIR router: the question the host's
/// `root_fallback` asks. It takes the `Uri` where today's takes the path,
/// since a `GET /` is a system search only with a query.
#[must_use]
pub fn is_fhir_r4_route(method: &Method, uri: &Uri) -> bool {
    FhirR4Route::of(method, uri).is_some()
}

/// The paths the host's bearer gate lets through without a token: the path of
/// each interaction whose requirement is `Public` (`/metadata`, `/$versions`)
/// and the SMART discovery document. Derived, so the list cannot name a path
/// that then needs a caller ([`NotAdmitted::ExemptPathNotPublic`] is the
/// backstop).
///
/// [`NotAdmitted::ExemptPathNotPublic`]: crate::admitted_interaction::NotAdmitted::ExemptPathNotPublic
#[must_use]
pub fn unauthenticated_fhir_paths() -> Vec<&'static str> {
    todo!()
}

/// The FHIR API's one handler: every request that is not the discovery
/// document or the UI's arrives here already admitted, and is served by
/// whoever serves its interaction.
///
/// Who may perform an interaction ([`AdmittedInteraction`]) and who serves it
/// (this match) are separate decisions.
async fn serve_admitted(hfs: Hfs, admitted: AdmittedInteraction) -> Response {
    match admitted.request().interaction() {
        // This crate's own `$everything`: a read of the Patient and a search
        // for each related type, each classified and admitted for the same
        // caller before it reaches HFS. A search the caller may not make
        // leaves its type out; the Patient read's refusal is the response.
        Interaction::Operation(Operation::PatientEverything {
            patients: EverythingPatients::One(_),
            ..
        }) => todo!("patient_everything::gather(&hfs, admitted)"),
        _ => hfs.perform(admitted).await,
    }
}

/// How `setup_fhir_r4` composes the routers, in place of today's
/// `smart_config_route.merge(patient_everything_route).fallback_service(hfs_router)`.
///
/// ```ignore
/// let hfs = Hfs::new(hfs_router);                       // the raw router's last appearance
/// let fhir_api = Router::new()
///     .route("/.well-known/smart-configuration", get(smart_configuration_handler))
///     .route("/_user/settings", any(web_ui_settings_handler))
///     .fallback(serve_admitted)                         // extracts AdmittedInteraction
///     .with_state(FhirApiState { hfs, reference_targets })
///     .layer(DefaultBodyLimit::max(MAX_FHIR_BODY_BYTES))
///     .layer(fhir_api_gate);                            // the host's bearer gate: attaches ScopeClaims
///
/// FhirR4Routers {
///     // The UI's routes beside the gated API, as today.
///     augmented_fhir_r4_router: mount_ui(fhir_api.clone(), ..),
///     // What `ohif-server-rust` re-drives in process: the gated API itself,
///     // so its `GET /DocumentReference/{id}` with the caller's bearer is
///     // verified, classified and admitted like a visitor's.
///     gated_fhir_api_router: fhir_api,
///     bulk_export_worker,
/// }
/// ```
fn composition() -> Router {
    todo!()
}
