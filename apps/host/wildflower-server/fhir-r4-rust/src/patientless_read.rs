//! Reading one record of a type that belongs to no patient, under a
//! `patient/` scope.
//!
//! A prescription names its medicine, prescriber and organization by
//! reference, and those records name no patient, so they are in no Patient
//! compartment. HFS confines a `patient/` scope to the compartment and would
//! refuse an app that follows the reference. This server lets such a scope
//! read one of them by id, if it covers the type.
//!
//! [`mark_patientless_read`] runs in front of HFS and marks the request it
//! passes on; HFS's bearer provider, which sees only the token, adds
//! the one scope ([`with_patientless_read`]) to the principal of a marked
//! request. The mark is a task-local set from the method and path alone: no
//! header, query or body sets it. A request that isn't marked keeps the token's
//! own scopes. Search, history, writes, `$export` and the entries of a batch are
//! never marked: HFS judges those by the token alone.

use axum::extract::Request;
use axum::http::Method;
use axum::middleware::Next;
use axum::response::Response;
use helios_auth::{LaunchContext, ScopeSet, SmartPermissions};
use wildflowerhealthio_shared_structures::fhir_id::is_fhir_id;

/// The types a `patient/` scope reads by id though they belong to no patient.
const PATIENTLESS_TYPES: [&str; 3] = ["Medication", "Organization", "Practitioner"];

tokio::task_local! {
    /// The patientless type the request being served reads a record of.
    static PATIENTLESS_READ: &'static str;
}

/// The patientless type `GET` or `HEAD /{type}/{id}` reads, if it reads one.
fn patientless_type_read_by(method: &Method, path: &str) -> Option<&'static str> {
    if !matches!(*method, Method::GET | Method::HEAD) {
        return None;
    }
    let (resource_type, id) = path.strip_prefix('/')?.split_once('/')?;
    // FHIR's id grammar leaves out `_history`, `_search` and every `$operation`.
    if !is_fhir_id(id) {
        return None;
    }
    PATIENTLESS_TYPES
        .into_iter()
        .find(|patientless_type| *patientless_type == resource_type)
}

/// Serve `request`, marked while it is served if it reads a patientless record
/// by id.
pub(crate) async fn mark_patientless_read(request: Request, next: Next) -> Response {
    match patientless_type_read_by(request.method(), request.uri().path()) {
        Some(patientless_type) => {
            PATIENTLESS_READ
                .scope(patientless_type, next.run(request))
                .await
        }
        None => next.run(request).await,
    }
}

/// `scopes`, and while a marked request is served, a `user/` scope reading the
/// type it is marked with, if a `patient/` scope among them does. As for every
/// `patient/` scope, `launch_context` has to name a patient.
pub(crate) fn with_patientless_read(
    scopes: ScopeSet,
    launch_context: Option<&LaunchContext>,
) -> ScopeSet {
    let Ok(patientless_type) = PATIENTLESS_READ.try_get() else {
        return scopes;
    };
    let names_a_patient = launch_context.and_then(LaunchContext::patient_id).is_some();
    let read = SmartPermissions::READ;
    if names_a_patient && scopes.is_permitted_by_patient_scope(patientless_type, read) {
        ScopeSet::parse(&format!(
            "{} user/{patientless_type}.r",
            scopes.raw().join(" ")
        ))
    } else {
        scopes
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_read_by_id_of_a_patientless_type_is_marked() {
        for (method, path, patientless_type) in [
            (Method::GET, "/Medication/m1", Some("Medication")),
            (Method::HEAD, "/Practitioner/p1", Some("Practitioner")),
            (Method::GET, "/Organization/o1", Some("Organization")),
            (Method::PUT, "/Medication/m1", None),
            (Method::DELETE, "/Medication/m1", None),
            (Method::GET, "/Medication", None),
            (Method::GET, "/Medication/", None),
            (Method::GET, "/Medication/_history", None),
            (Method::GET, "/Medication/m1/_history", None),
            (Method::GET, "/Medication/m1/_history/1", None),
            (Method::GET, "/%4Dedication/m1", None),
            (Method::GET, "//Medication/m1", None),
            (Method::GET, "/Medication/m1/", None),
            (Method::GET, "/Medication/$export", None),
            (Method::GET, "/Basic/b1", None),
            (Method::GET, "/Patient/grace", None),
        ] {
            assert_eq!(
                patientless_type_read_by(&method, path),
                patientless_type,
                "{method} {path}"
            );
        }
    }
}
