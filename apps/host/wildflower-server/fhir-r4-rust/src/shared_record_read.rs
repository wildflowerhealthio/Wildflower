//! Reading one record of a type that belongs to no patient, under a
//! `patient/` scope.
//!
//! A prescription names its medicine, prescriber and organization by
//! reference, and those records name no patient, so they are in no Patient
//! compartment. HFS confines a `patient/` scope to the compartment and would
//! refuse an app that follows the reference. This server lets such a scope
//! read one of them by id, if it covers the type.
//!
//! [`mark_shared_record_read`] runs in front of HFS and marks the request it
//! passes on; HFS's bearer provider, which sees only the token, adds
//! [`scopes_reading_a_shared_record`] to the principal of a marked request.
//! The mark is a task-local, so nothing a client sends can set it, and a
//! request that isn't marked keeps the token's own scopes. Search, history,
//! writes, `$export` and the entries of a batch are never marked: HFS judges
//! those by the token alone.

use axum::extract::Request;
use axum::http::Method;
use axum::middleware::Next;
use axum::response::Response;
use helios_auth::{LaunchContext, ScopeSet, SmartPermissions};
use wildflowerhealthio_shared_structures::fhir_id::is_fhir_id;

/// The types a `patient/` scope reads by id though they belong to no patient.
const SHARED_TYPES: [&str; 3] = ["Medication", "Organization", "Practitioner"];

tokio::task_local! {
    /// The type of the shared record the request being served reads.
    static SHARED_TYPE_READ: &'static str;
}

/// The shared type `GET` or `HEAD /{type}/{id}` reads, if it reads one.
fn shared_type_read_by(method: &Method, path: &str) -> Option<&'static str> {
    if !matches!(*method, Method::GET | Method::HEAD) {
        return None;
    }
    let (resource_type, id) = path.strip_prefix('/')?.split_once('/')?;
    // FHIR's id grammar leaves out `_history`, `_search` and every `$operation`.
    if !is_fhir_id(id) {
        return None;
    }
    SHARED_TYPES
        .into_iter()
        .find(|shared_type| *shared_type == resource_type)
}

/// Serve `request`, marked while it is served if it reads a shared record.
pub(crate) async fn mark_shared_record_read(request: Request, next: Next) -> Response {
    match shared_type_read_by(request.method(), request.uri().path()) {
        Some(shared_type) => SHARED_TYPE_READ.scope(shared_type, next.run(request)).await,
        None => next.run(request).await,
    }
}

/// `scopes`, and while a marked request is served, a `user/` scope reading
/// its type if a `patient/` scope among them does. As for every `patient/`
/// scope, `launch_context` has to name a patient.
pub(crate) fn scopes_reading_a_shared_record(
    scopes: ScopeSet,
    launch_context: Option<&LaunchContext>,
) -> ScopeSet {
    let Ok(shared_type) = SHARED_TYPE_READ.try_get() else {
        return scopes;
    };
    let names_a_patient = launch_context.and_then(LaunchContext::patient_id).is_some();
    let read = SmartPermissions::READ;
    if names_a_patient && scopes.is_permitted_by_patient_scope(shared_type, read) {
        ScopeSet::parse(&format!("{} user/{shared_type}.r", scopes.raw().join(" ")))
    } else {
        scopes
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_read_by_id_of_a_shared_type_is_one() {
        for (method, path, shared_type) in [
            (Method::GET, "/Medication/m1", Some("Medication")),
            (Method::HEAD, "/Practitioner/p1", Some("Practitioner")),
            (Method::GET, "/Organization/o1", Some("Organization")),
            (Method::PUT, "/Medication/m1", None),
            (Method::DELETE, "/Medication/m1", None),
            (Method::GET, "/Medication", None),
            (Method::GET, "/Medication/", None),
            (Method::GET, "/Medication/_history", None),
            (Method::GET, "/Medication/m1/_history", None),
            (Method::GET, "/Medication/$export", None),
            (Method::GET, "/Basic/b1", None),
            (Method::GET, "/Patient/grace", None),
        ] {
            assert_eq!(
                shared_type_read_by(&method, path),
                shared_type,
                "{method} {path}"
            );
        }
    }
}
