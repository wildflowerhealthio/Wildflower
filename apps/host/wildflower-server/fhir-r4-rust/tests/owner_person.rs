//! The Owner `Person` (`Person/owner`): `FhirR4Routers::ensure_owner_person`
//! stores it once, leaves one a client has written as it is, and leaves a
//! deleted one deleted. Also where a client meets it. Driven through the real
//! router `setup_fhir_r4` builds, with HFS auth off.

mod support;

use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Arc;

use axum::body::{to_bytes, Body};
use axum::http::{Request, StatusCode};
use axum::Router;
use serde_json::{json, Value};
use tower::ServiceExt;
use wildflowerhealthio_fhir_r4::{
    setup_fhir_r4, ui_login_config, FhirR4Config, FhirR4Routers, OWNER_PERSON_ID,
};

use support::NoRegisteredApps;

/// Unique temp dir per test so parallel tests don't share a sqlite file.
static COUNTER: AtomicU32 = AtomicU32::new(0);

/// Owns a temp dir for the lifetime of a test, removing it on drop.
struct TempDb {
    dir: PathBuf,
}

impl Drop for TempDb {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

/// Fresh FHIR routers backed by a throwaway sqlite db. HFS auth is off.
fn build_routers() -> (FhirR4Routers, TempDb) {
    let n = COUNTER.fetch_add(1, Ordering::Relaxed);
    let dir = std::env::temp_dir().join(format!(
        "fhir-r4-rust-owner-person-{}-{n}",
        std::process::id()
    ));
    std::fs::create_dir_all(&dir).expect("create temp dir");

    let config = FhirR4Config {
        log_level: "error".to_string(),
        db_file_path: dir.join("health-data.sqlite"),
        bulk_export_dir: dir.join("fhir-exports"),
        search_parameter_data_dir: PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("assets"),
        public_origin: "https://fhir.example".parse().expect("parse public origin"),
        authorization_app_base:
            wildflowerhealthio_shared_structures::authorization_app::AuthorizationAppBase::parse(
                "https://authorization.wildflowerhealth.io/",
            )
            .expect("parse the authorization app base"),
    };
    let ui_sessions = std::sync::Arc::new(helios_auth::SessionStore::new(ui_login_config(
        &config.public_origin,
        "fhir-ui-client",
    )));

    let routers = setup_fhir_r4(
        &config,
        // No verifier: HFS auth is off.
        None,
        Arc::new(NoRegisteredApps),
        ui_sessions,
        // No host gate in front: these drive HFS directly.
        tower::layer::util::Identity::new(),
    )
    .expect("setup_fhir_r4");
    (routers, TempDb { dir })
}

/// Drive the router with one in-process request, returning the status and parsed
/// JSON body (`Value::Null` for an empty body).
async fn send(
    router: &Router,
    method: &str,
    uri: &str,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let mut builder = Request::builder()
        .method(method)
        .uri(uri)
        .header("accept", "application/fhir+json");
    let request_body = match &body {
        Some(value) => {
            builder = builder.header("content-type", "application/fhir+json");
            Body::from(serde_json::to_vec(value).expect("serialize request body"))
        }
        None => Body::empty(),
    };
    let request = builder.body(request_body).expect("build request");
    let response = router
        .clone()
        .oneshot(request)
        .await
        .expect("router is infallible");
    let status = response.status();
    let bytes = to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("read response body");
    let value = if bytes.is_empty() {
        Value::Null
    } else {
        serde_json::from_slice(&bytes).expect("parse response JSON")
    };
    (status, value)
}

fn owner_person_target() -> String {
    format!("/Person/{OWNER_PERSON_ID}")
}

/// The ids of the resources a search or history `Bundle` lists.
fn ids_in(bundle: &Value) -> Vec<Value> {
    bundle["entry"]
        .as_array()
        .map(|entries| {
            entries
                .iter()
                .map(|entry| entry["resource"]["id"].clone())
                .collect()
        })
        .unwrap_or_default()
}

#[tokio::test]
async fn ensuring_stores_the_owner_person_a_new_store_lacks() {
    let (routers, _db) = build_routers();
    let router = &routers.augmented_fhir_r4_router;
    let (before, _) = send(router, "GET", &owner_person_target(), None).await;
    assert_eq!(before, StatusCode::NOT_FOUND);

    routers.ensure_owner_person().await.expect("ensured");

    let (status, owner) = send(router, "GET", &owner_person_target(), None).await;
    assert_eq!(
        (status, &owner),
        (
            StatusCode::OK,
            &json!({
                "resourceType": "Person",
                "id": "owner",
                "meta": { "versionId": "1", "lastUpdated": owner["meta"]["lastUpdated"] },
                "text": {
                    "status": "generated",
                    "div": "<div xmlns=\"http://www.w3.org/1999/xhtml\">The owner of this server. The server stores this record so that apps can keep their settings under one subject.</div>",
                },
            })
        )
    );
}

#[tokio::test]
async fn ensuring_leaves_an_owner_person_a_client_wrote_as_it_is() {
    let (routers, _db) = build_routers();
    let router = &routers.augmented_fhir_r4_router;
    routers.ensure_owner_person().await.expect("ensured");
    let (status, written) = send(
        router,
        "PUT",
        &owner_person_target(),
        Some(json!({
            "resourceType": "Person",
            "id": OWNER_PERSON_ID,
            "name": [{ "text": "Ruth" }],
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{written}");

    routers.ensure_owner_person().await.expect("ensured again");

    let (_, owner) = send(router, "GET", &owner_person_target(), None).await;
    assert_eq!(owner, written);
}

/// The delete is the owner's or an app's own act, so a boot does not undo it.
/// A read tells a deleted resource (`410`) from one never stored (`404`), and
/// the boot step stores only the second.
#[tokio::test]
async fn ensuring_leaves_a_deleted_owner_person_deleted() {
    let (routers, _db) = build_routers();
    let router = &routers.augmented_fhir_r4_router;
    routers.ensure_owner_person().await.expect("ensured");
    let (deleted, _) = send(router, "DELETE", &owner_person_target(), None).await;
    assert_eq!(deleted, StatusCode::NO_CONTENT);

    routers.ensure_owner_person().await.expect("ensured again");

    let (status, _) = send(router, "GET", &owner_person_target(), None).await;
    assert_eq!(status, StatusCode::GONE);
}

/// HFS does not check that a reference's target is stored, so app state keeps
/// naming an Owner that was deleted, and a search by that subject finds it.
#[tokio::test]
async fn app_state_names_a_deleted_owner_person_and_is_found_by_it() {
    let (routers, _db) = build_routers();
    let router = &routers.augmented_fhir_r4_router;
    routers.ensure_owner_person().await.expect("ensured");
    let (deleted, _) = send(router, "DELETE", &owner_person_target(), None).await;
    assert_eq!(deleted, StatusCode::NO_CONTENT);
    let owner_reference = format!("https://fhir.example/Person/{OWNER_PERSON_ID}");

    let (created, state) = send(
        router,
        "POST",
        "/Basic",
        Some(json!({
            "resourceType": "Basic",
            "code": { "coding": [{ "system": "https://launcher.example", "code": "home-screen" }] },
            "subject": { "reference": owner_reference },
        })),
    )
    .await;
    assert_eq!(created, StatusCode::CREATED, "{state}");

    let (_, found) = send(
        router,
        "GET",
        &format!("/Basic?subject={owner_reference}"),
        None,
    )
    .await;
    assert_eq!(ids_in(&found), vec![state["id"].clone()]);
}

/// Where someone looking through the record meets the Owner `Person`: a
/// `Person` search, and the history of the type and of the whole server.
#[tokio::test]
async fn a_person_search_and_the_histories_list_the_owner_person() {
    let (routers, _db) = build_routers();
    let router = &routers.augmented_fhir_r4_router;
    routers.ensure_owner_person().await.expect("ensured");

    for target in [
        "/Person",
        "/Person/owner/_history",
        "/Person/_history",
        "/_history",
    ] {
        let (status, bundle) = send(router, "GET", target, None).await;
        assert_eq!(
            (status, ids_in(&bundle)),
            (StatusCode::OK, vec![json!("owner")]),
            "{target}"
        );
    }
}
