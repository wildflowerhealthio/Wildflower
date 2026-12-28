//! The Owner `Person` (`Person/owner`): `FhirR4Routers::ensure_owner_person`
//! stores it once, leaves one a client has written as it is, and stores a
//! deleted one again. Driven through the real router `setup_fhir_r4` builds,
//! with HFS auth off.

use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};

use axum::body::{to_bytes, Body};
use axum::http::{Request, StatusCode};
use axum::Router;
use serde_json::{json, Value};
use tower::ServiceExt;
use wildflowerhealthio_fhir_r4::{
    setup_fhir_r4, ui_login_config, FhirR4Config, FhirR4Routers, OWNER_PERSON_ID,
};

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

#[tokio::test]
async fn ensuring_stores_a_deleted_owner_person_again() {
    let (routers, _db) = build_routers();
    let router = &routers.augmented_fhir_r4_router;
    routers.ensure_owner_person().await.expect("ensured");
    let (deleted, _) = send(router, "DELETE", &owner_person_target(), None).await;
    assert_eq!(deleted, StatusCode::NO_CONTENT);
    let (while_deleted, _) = send(router, "GET", &owner_person_target(), None).await;
    assert_eq!(while_deleted, StatusCode::GONE);

    routers.ensure_owner_person().await.expect("ensured again");

    let (status, owner) = send(router, "GET", &owner_person_target(), None).await;
    assert_eq!(
        (status, &owner["id"], &owner["meta"]["versionId"]),
        (StatusCode::OK, &json!("owner"), &json!("3"))
    );
}
