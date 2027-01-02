//! End-to-end tests for `/api/dicom/files/{id}` — real HFS routers + the
//! `ohif-server-rust` handler, HFS auth off.

mod support;

use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Arc;

use axum::body::{to_bytes, Body};
use axum::http::{Request, StatusCode};
use axum::Router;
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use serde_json::{json, Value};
use tower::ServiceExt;
use wildflowerhealthio_fhir_r4::{setup_fhir_r4, ui_login_config, FhirR4Config};
use wildflowerhealthio_scope_capabilities::ScopeClaims;

use support::NoRegisteredApps;

static COUNTER: AtomicU32 = AtomicU32::new(0);

struct TempDb {
    dir: PathBuf,
}

impl Drop for TempDb {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

/// Build a fresh FHIR router backed by a throwaway sqlite db, with the
/// OHIF server slice merged in. HFS auth is off.
fn build_router() -> (Router, TempDb) {
    let n = COUNTER.fetch_add(1, Ordering::Relaxed);
    let dir = std::env::temp_dir().join(format!(
        "fhir-r4-rust-dicom-files-{}-{n}",
        std::process::id()
    ));
    std::fs::create_dir_all(&dir).expect("create temp dir");

    let config = FhirR4Config {
        log_level: "error".to_string(),
        db_file_path: dir.join("health-data.sqlite"),
        bulk_export_dir: dir.join("fhir-exports"),
        search_parameter_data_dir: PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("assets"),
        public_origin: "https://dev1.example.com"
            .parse()
            .expect("parse public origin"),
        authorization_app_base:
            wildflowerhealthio_shared_structures::authorization_app::AuthorizationAppBase::parse(
                "https://authorization.wildflowerhealth.io/",
            )
            .expect("parse the authorization app base"),
    };

    let routers = setup_fhir_r4(
        &config,
        // No verifier: HFS auth is off.
        None,
        Arc::new(NoRegisteredApps),
        ui_sessions(&config),
        // No host gate in front: these drive HFS and the UI directly.
        tower::layer::util::Identity::new(),
    )
    .expect("setup_fhir_r4");
    let router = Router::new().merge(routers.augmented_fhir_r4_router).merge(
        wildflowerhealthio_ohif_server::setup_ohif_server(routers.raw_hfs_router),
    );
    (router, TempDb { dir })
}

async fn put_document_reference(router: &Router, id: &str, resource: Value) {
    let request = Request::builder()
        .method("PUT")
        .uri(format!("/DocumentReference/{id}"))
        .header("accept", "application/fhir+json")
        .header("content-type", "application/fhir+json")
        .body(Body::from(
            serde_json::to_vec(&resource).expect("serialize"),
        ))
        .expect("build request");
    let response = router
        .clone()
        .oneshot(request)
        .await
        .expect("router is infallible");
    assert!(
        response.status().is_success(),
        "PUT DocumentReference/{id} failed: {}",
        response.status()
    );
}

async fn get_file(router: &Router, id: &str) -> (StatusCode, Vec<u8>, Option<String>) {
    let mut request = Request::builder()
        .method("GET")
        .uri(format!("/api/dicom/files/{id}"))
        // The handler requires a bearer token, which it forwards onto its
        // in-process HFS sub-request. HFS auth is off here (no verifier),
        // so the value is inert — only its presence matters.
        .header("authorization", "Bearer test-token")
        .body(Body::empty())
        .expect("build request");
    // The OHIF server slice is scope-gated: inject ScopeClaims covering a
    // `DocumentReference` read, which the download requires.
    request
        .extensions_mut()
        .insert(ScopeClaims::new(Some("system/*.cruds".to_owned())));
    let response = router
        .clone()
        .oneshot(request)
        .await
        .expect("router is infallible");
    let status = response.status();
    let content_type = response
        .headers()
        .get("content-type")
        .map(|value| value.to_str().expect("content-type is ascii").to_string());
    let bytes = to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("read response body");
    (status, bytes.to_vec(), content_type)
}

#[tokio::test]
async fn serves_decoded_attachment_bytes_with_their_dicom_content_type() {
    let (router, _db) = build_router();

    let raw_bytes = b"\x44\x49\x43\x4d not really DICOM but bytes are bytes".to_vec();
    put_document_reference(
        &router,
        "doc1",
        json!({
            "resourceType": "DocumentReference",
            "id": "doc1",
            "status": "current",
            "content": [{
                "attachment": {
                    "contentType": "application/dicom",
                    "data": STANDARD.encode(&raw_bytes),
                },
            }],
        }),
    )
    .await;

    let (status, body, content_type) = get_file(&router, "doc1").await;

    assert_eq!(status, StatusCode::OK);
    assert_eq!(body, raw_bytes);
    assert_eq!(content_type.as_deref(), Some("application/dicom"));
}

#[tokio::test]
async fn falls_back_to_octet_stream_when_content_type_is_absent() {
    let (router, _db) = build_router();

    let raw_bytes = b"raw bytes, no declared content type".to_vec();
    put_document_reference(
        &router,
        "doc1",
        json!({
            "resourceType": "DocumentReference",
            "id": "doc1",
            "status": "current",
            "content": [{
                "attachment": {
                    "data": STANDARD.encode(&raw_bytes),
                },
            }],
        }),
    )
    .await;

    let (status, body, content_type) = get_file(&router, "doc1").await;

    assert_eq!(status, StatusCode::OK);
    assert_eq!(body, raw_bytes);
    assert_eq!(content_type.as_deref(), Some("application/octet-stream"));
}

#[tokio::test]
async fn serves_a_non_dicom_attachment_as_octet_stream() {
    let (router, _db) = build_router();

    let raw_bytes = b"<p>bytes declared as a page</p>".to_vec();
    put_document_reference(
        &router,
        "doc1",
        json!({
            "resourceType": "DocumentReference",
            "id": "doc1",
            "status": "current",
            "content": [{
                "attachment": {
                    "contentType": "text/html",
                    "data": STANDARD.encode(&raw_bytes),
                },
            }],
        }),
    )
    .await;

    let (status, body, content_type) = get_file(&router, "doc1").await;

    assert_eq!(status, StatusCode::OK);
    assert_eq!(body, raw_bytes);
    assert_eq!(content_type.as_deref(), Some("application/octet-stream"));
}

#[tokio::test]
async fn document_reference_with_no_content_yields_404() {
    let (router, _db) = build_router();

    put_document_reference(
        &router,
        "doc1",
        json!({
            "resourceType": "DocumentReference",
            "id": "doc1",
            "status": "current",
            "content": [],
        }),
    )
    .await;

    let (status, _body, _content_type) = get_file(&router, "doc1").await;

    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn missing_document_reference_yields_404() {
    let (router, _db) = build_router();

    let (status, _body, _content_type) = get_file(&router, "does-not-exist").await;

    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn request_without_a_bearer_token_yields_403() {
    let (router, _db) = build_router();

    // Scopes alone are not enough: the handler needs a token to forward onto
    // its HFS sub-request, so it rejects before ever reaching the store — even
    // though this id does not exist, the answer is 403 rather than 404.
    let mut request = Request::builder()
        .method("GET")
        .uri("/api/dicom/files/does-not-exist")
        .body(Body::empty())
        .expect("build request");
    request
        .extensions_mut()
        .insert(ScopeClaims::new(Some("system/*.cruds".to_owned())));
    let response = router
        .clone()
        .oneshot(request)
        .await
        .expect("router is infallible");

    assert_eq!(response.status(), StatusCode::FORBIDDEN);
}

/// The web UI's session store `setup_fhir_r4` takes, as the host builds it.
fn ui_sessions(config: &FhirR4Config) -> std::sync::Arc<helios_auth::SessionStore> {
    std::sync::Arc::new(helios_auth::SessionStore::new(ui_login_config(
        &config.public_origin,
        "fhir-ui-client",
    )))
}
