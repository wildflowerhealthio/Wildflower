//! End-to-end tests for the `$everything` override, exercised through the real
//! router `setup_fhir_r4` builds (HFS create/read + indexed, server-side,
//! fully-paged `subject=` searches + merge), with HFS auth off
//! (no verifier). Covers patient-first ordering, the multi-type related set
//! (`Observation` + `MedicationRequest`), `_count` truncation, paging past a
//! single search page, server-side parameter filtering, and `404` for a missing
//! patient.

mod support;

use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Arc;

use axum::body::{to_bytes, Body};
use axum::http::{Request, StatusCode};
use axum::Router;
use serde_json::{json, Value};
use tower::ServiceExt;
use wildflowerhealthio_fhir_r4::{setup_fhir_r4, ui_login_config, FhirR4Config};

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

/// Build a fresh FHIR router backed by a throwaway sqlite db. HFS auth is off.
fn build_router() -> (Router, TempDb) {
    let n = COUNTER.fetch_add(1, Ordering::Relaxed);
    let dir = std::env::temp_dir().join(format!(
        "fhir-r4-rust-everything-{}-{n}",
        std::process::id()
    ));
    std::fs::create_dir_all(&dir).expect("create temp dir");

    let config = FhirR4Config {
        log_level: "error".to_string(),
        db_file_path: dir.join("health-data.sqlite"),
        bulk_export_dir: dir.join("fhir-exports"),
        // The SearchParameter bundle is a deployed asset, not embedded — point
        // HFS at the crate's vendored copy (the host ships it as a bundled
        // resource in production).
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

    let router = setup_fhir_r4(
        &config,
        // No verifier: HFS auth is off.
        None,
        Arc::new(NoRegisteredApps),
        ui_sessions(&config),
        // No host gate in front: these drive HFS and the UI directly.
        tower::layer::util::Identity::new(),
    )
    .expect("setup_fhir_r4")
    .augmented_fhir_r4_router;
    (router, TempDb { dir })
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

/// PUT (create-with-id) a minimal Patient, asserting the write succeeded.
async fn put_patient(router: &Router, id: &str) {
    let (status, body) = send(
        router,
        "PUT",
        &format!("/Patient/{id}"),
        Some(json!({ "resourceType": "Patient", "id": id })),
    )
    .await;
    assert!(
        status.is_success(),
        "PUT Patient/{id} failed: {status} {body}"
    );
}

/// PUT (create-with-id) a minimal Observation referencing `Patient/{subject}`.
async fn put_observation(router: &Router, id: &str, subject: &str) {
    let (status, body) = send(
        router,
        "PUT",
        &format!("/Observation/{id}"),
        Some(json!({
            "resourceType": "Observation",
            "id": id,
            "status": "final",
            "code": { "text": "test" },
            "subject": { "reference": format!("Patient/{subject}") },
        })),
    )
    .await;
    assert!(
        status.is_success(),
        "PUT Observation/{id} failed: {status} {body}"
    );
}

/// PUT (create-with-id) a minimal `MedicationRequest` referencing
/// `Patient/{subject}` (via its `subject` element, like `Observation`).
async fn put_medication_request(router: &Router, id: &str, subject: &str) {
    let (status, body) = send(
        router,
        "PUT",
        &format!("/MedicationRequest/{id}"),
        Some(json!({
            "resourceType": "MedicationRequest",
            "id": id,
            "status": "active",
            "intent": "order",
            "medicationCodeableConcept": { "text": "test med" },
            "subject": { "reference": format!("Patient/{subject}") },
        })),
    )
    .await;
    assert!(
        status.is_success(),
        "PUT MedicationRequest/{id} failed: {status} {body}"
    );
}

/// PUT (create-with-id) an Observation for `subject` carrying a real coded
/// `code` (system + code), so token searches on `Observation.code` can match it.
async fn put_observation_coded(router: &Router, id: &str, subject: &str, system: &str, code: &str) {
    let (status, body) = send(
        router,
        "PUT",
        &format!("/Observation/{id}"),
        Some(json!({
            "resourceType": "Observation",
            "id": id,
            "status": "final",
            "code": { "coding": [{ "system": system, "code": code }] },
            "subject": { "reference": format!("Patient/{subject}") },
        })),
    )
    .await;
    assert!(
        status.is_success(),
        "PUT Observation/{id} failed: {status} {body}"
    );
}

#[tokio::test]
async fn returns_bundle_patient_first_then_referencing_observations() {
    let (router, _db) = build_router();

    // Two patients; only p1 is the target. Three observations reference p1,
    // one references p2 — the bundle should carry p1 + its three.
    put_patient(&router, "p1").await;
    put_patient(&router, "p2").await;
    put_observation(&router, "o1", "p1").await;
    put_observation(&router, "o2", "p1").await;
    put_observation(&router, "o3", "p1").await;
    put_observation(&router, "o-other", "p2").await;

    let (status, bundle) = send(&router, "GET", "/Patient/p1/$everything", None).await;

    assert_eq!(status, StatusCode::OK);
    assert_eq!(bundle["resourceType"], "Bundle");
    assert_eq!(bundle["type"], "searchset");
    assert_eq!(bundle["total"], 4);

    let entries = bundle["entry"].as_array().expect("entry array");
    assert_eq!(entries.len(), 4);

    // Primary patient first.
    assert_eq!(entries[0]["resource"]["resourceType"], "Patient");
    assert_eq!(entries[0]["resource"]["id"], "p1");

    // Then exactly the three observations referencing p1.
    let mut observation_ids: Vec<String> = entries[1..]
        .iter()
        .map(|entry| {
            assert_eq!(entry["resource"]["resourceType"], "Observation");
            entry["resource"]["id"]
                .as_str()
                .expect("observation id")
                .to_string()
        })
        .collect();
    observation_ids.sort();
    assert_eq!(observation_ids, vec!["o1", "o2", "o3"]);

    // Every entry is a search match.
    for entry in entries {
        assert_eq!(entry["search"]["mode"], "match");
    }

    // Self link points back at the operation.
    let links = bundle["link"].as_array().expect("link array");
    assert!(links.iter().any(|link| link["relation"] == "self"));
}

#[tokio::test]
async fn bundle_includes_multiple_related_types_for_the_target_patient() {
    let (router, _db) = build_router();

    // p1 owns an Observation and a MedicationRequest; p2 owns one of each too,
    // which must not leak into p1's `$everything`.
    put_patient(&router, "p1").await;
    put_patient(&router, "p2").await;
    put_observation(&router, "o1", "p1").await;
    put_medication_request(&router, "m1", "p1").await;
    put_observation(&router, "o-other", "p2").await;
    put_medication_request(&router, "m-other", "p2").await;

    let (status, bundle) = send(&router, "GET", "/Patient/p1/$everything", None).await;

    assert_eq!(status, StatusCode::OK);
    let entries = bundle["entry"].as_array().expect("entry array");

    // Patient first, then exactly p1's Observation + MedicationRequest.
    assert_eq!(entries[0]["resource"]["resourceType"], "Patient");
    assert_eq!(entries[0]["resource"]["id"], "p1");

    let mut related: Vec<(String, String)> = entries[1..]
        .iter()
        .map(|entry| {
            let resource = &entry["resource"];
            (
                resource["resourceType"]
                    .as_str()
                    .expect("resourceType")
                    .to_string(),
                resource["id"].as_str().expect("id").to_string(),
            )
        })
        .collect();
    related.sort();
    assert_eq!(
        related,
        vec![
            ("MedicationRequest".to_string(), "m1".to_string()),
            ("Observation".to_string(), "o1".to_string()),
        ]
    );
    assert_eq!(bundle["total"], 3);

    // Every entry is a search match.
    for entry in entries {
        assert_eq!(entry["search"]["mode"], "match");
    }
}

#[tokio::test]
async fn count_truncates_related_observations() {
    let (router, _db) = build_router();

    put_patient(&router, "p1").await;
    put_observation(&router, "o1", "p1").await;
    put_observation(&router, "o2", "p1").await;
    put_observation(&router, "o3", "p1").await;

    let (status, bundle) = send(&router, "GET", "/Patient/p1/$everything?_count=2", None).await;

    assert_eq!(status, StatusCode::OK);
    let entries = bundle["entry"].as_array().expect("entry array");
    // Primary patient + 2 of the 3 observations.
    assert_eq!(entries.len(), 3);
    assert_eq!(bundle["total"], 3);
    assert_eq!(entries[0]["resource"]["resourceType"], "Patient");
    for entry in &entries[1..] {
        assert_eq!(entry["resource"]["resourceType"], "Observation");
    }
}

/// Regression: a real client sends `Accept-Encoding: gzip, …`. Our handler
/// re-drives `hfs_router` in-process, whose `CompressionLayer` would compress
/// the delegated `read`/`search` sub-responses if the header were forwarded,
/// leaving `read_json` with a compressed body it can't parse (the route 500'd
/// with "failed to parse sub-response JSON"). `delegate_get` must strip
/// `Accept-Encoding` so the sub-responses come back as plain JSON.
#[tokio::test]
async fn succeeds_when_client_advertises_compression() {
    let (router, _db) = build_router();

    put_patient(&router, "p1").await;
    put_observation(&router, "o1", "p1").await;

    let request = Request::builder()
        .method("GET")
        .uri("/Patient/p1/$everything")
        .header("accept", "application/fhir+json")
        .header("accept-encoding", "gzip, deflate, br")
        .body(Body::empty())
        .expect("build request");
    let response = router
        .clone()
        .oneshot(request)
        .await
        .expect("router is infallible");
    let status = response.status();
    let bytes = to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("read response body");
    let bundle: Value = serde_json::from_slice(&bytes).expect("parse response JSON");

    assert_eq!(status, StatusCode::OK, "body: {bundle}");
    assert_eq!(bundle["resourceType"], "Bundle");
    assert_eq!(bundle["type"], "searchset");
    assert_eq!(bundle["total"], 2);
    assert_eq!(bundle["entry"][0]["resource"]["resourceType"], "Patient");
    assert_eq!(bundle["entry"][0]["resource"]["id"], "p1");
    assert_eq!(
        bundle["entry"][1]["resource"]["resourceType"],
        "Observation"
    );
}

/// Regression: a client may content-negotiate for XML (`Accept:
/// application/fhir+xml`), which HFS could honor on the delegated sub-response —
/// leaving `read_json` an XML body it can't parse (a `500`). `delegate_get` must
/// pin the sub-request's `Accept` to FHIR JSON (dropping the caller's), so the
/// operation still yields a JSON Bundle regardless of the caller's `Accept`.
#[tokio::test]
async fn succeeds_when_client_requests_xml() {
    let (router, _db) = build_router();

    put_patient(&router, "p1").await;
    put_observation(&router, "o1", "p1").await;

    let request = Request::builder()
        .method("GET")
        .uri("/Patient/p1/$everything")
        .header("accept", "application/fhir+xml")
        .body(Body::empty())
        .expect("build request");
    let response = router
        .clone()
        .oneshot(request)
        .await
        .expect("router is infallible");
    let status = response.status();
    let bytes = to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("read response body");
    let bundle: Value = serde_json::from_slice(&bytes).expect("parse response JSON");

    assert_eq!(status, StatusCode::OK, "body: {bundle}");
    assert_eq!(bundle["resourceType"], "Bundle");
    assert_eq!(bundle["type"], "searchset");
    assert_eq!(bundle["total"], 2);
    assert_eq!(bundle["entry"][0]["resource"]["resourceType"], "Patient");
    assert_eq!(bundle["entry"][0]["resource"]["id"], "p1");
}

/// `GET /Patient/p1/$everything` carrying one more request header, returning
/// the status and the raw body (a `304` has none to parse).
async fn everything_of_p1_with_header(
    router: &Router,
    name: &str,
    value: &str,
) -> (StatusCode, axum::body::Bytes) {
    let request = Request::builder()
        .method("GET")
        .uri("/Patient/p1/$everything")
        .header("accept", "application/fhir+json")
        .header(name, value)
        .body(Body::empty())
        .expect("build request");
    let response = router
        .clone()
        .oneshot(request)
        .await
        .expect("router is infallible");
    let status = response.status();
    let bytes = to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("read response body");
    (status, bytes)
}

/// The `(resourceType, id)` of each entry of a searchset Bundle, in order.
fn entry_types_and_ids(bundle: &Value) -> Vec<(&str, &str)> {
    bundle["entry"]
        .as_array()
        .expect("the Bundle has entries")
        .iter()
        .map(|entry| {
            let resource = &entry["resource"];
            (
                resource["resourceType"].as_str().expect("a resourceType"),
                resource["id"].as_str().expect("an id"),
            )
        })
        .collect()
}

/// The operation's response carries no validator, so a conditional header the
/// caller sends cannot be about it: `delegate_get` keeps the caller's
/// conditional headers off its sub-requests, and the operation still answers
/// `200` with the whole Bundle.
#[tokio::test]
async fn answers_the_bundle_when_the_caller_sends_if_none_match() {
    let (router, _db) = build_router();
    put_patient(&router, "p1").await;
    put_observation(&router, "o1", "p1").await;

    let (status, bytes) = everything_of_p1_with_header(&router, "if-none-match", "*").await;

    assert_eq!(status, StatusCode::OK, "body: {bytes:?}");
    let bundle: Value = serde_json::from_slice(&bytes).expect("parse response JSON");
    assert_eq!(
        entry_types_and_ids(&bundle),
        [("Patient", "p1"), ("Observation", "o1")]
    );
}

/// A date after the Patient's last change, which a read of the Patient itself
/// answers with an empty `304`, is not about the operation's response either.
#[tokio::test]
async fn answers_the_bundle_when_the_caller_sends_if_modified_since() {
    let (router, _db) = build_router();
    put_patient(&router, "p1").await;
    put_observation(&router, "o1", "p1").await;

    let (status, bytes) = everything_of_p1_with_header(
        &router,
        "if-modified-since",
        "Fri, 01 Jan 2100 00:00:00 GMT",
    )
    .await;

    assert_eq!(status, StatusCode::OK, "body: {bytes:?}");
    let bundle: Value = serde_json::from_slice(&bytes).expect("parse response JSON");
    assert_eq!(
        entry_types_and_ids(&bundle),
        [("Patient", "p1"), ("Observation", "o1")]
    );
}

/// The former implementation inspected only the first search page (capped at
/// 1000, HFS's `max_page_size`) and matched in memory, so a patient's rows
/// beyond a single page were silently dropped. The server-side search now pages
/// the delegated `subject=` search to exhaustion: create more Observations than
/// HFS's default page size (20) and assert `$everything` returns every one.
#[tokio::test]
async fn returns_all_related_resources_across_multiple_search_pages() {
    let (router, _db) = build_router();

    put_patient(&router, "p1").await;
    // 45 > the default page size (20), so the delegated search spans 3 pages.
    let total = 45;
    for n in 0..total {
        put_observation(&router, &format!("o{n}"), "p1").await;
    }

    let (status, bundle) = send(&router, "GET", "/Patient/p1/$everything", None).await;

    assert_eq!(status, StatusCode::OK, "body: {bundle}");
    let entries = bundle["entry"].as_array().expect("entry array");
    // Patient + every one of its Observations, none dropped by a page cap.
    assert_eq!(entries.len(), total + 1);
    assert_eq!(bundle["total"], total + 1);
    assert_eq!(entries[0]["resource"]["resourceType"], "Patient");

    let mut observation_ids: Vec<String> = entries[1..]
        .iter()
        .map(|entry| {
            assert_eq!(entry["resource"]["resourceType"], "Observation");
            entry["resource"]["id"]
                .as_str()
                .expect("observation id")
                .to_string()
        })
        .collect();
    observation_ids.sort();
    let mut expected: Vec<String> = (0..total).map(|n| format!("o{n}")).collect();
    expected.sort();
    assert_eq!(observation_ids, expected);
}

/// The related resources are found by an indexed, **server-side** search on
/// `Observation.subject`, not an in-memory scan. Prove the index is live by
/// issuing the delegated search directly: `GET /Observation?subject=Patient/{id}`
/// must return exactly the target patient's Observations (empty before the
/// SearchParameter bundle was loaded).
#[tokio::test]
async fn subject_search_resolves_server_side() {
    let (router, _db) = build_router();

    put_patient(&router, "p1").await;
    put_patient(&router, "p2").await;
    put_observation(&router, "o1", "p1").await;
    put_observation(&router, "o2", "p1").await;
    put_observation(&router, "o-other", "p2").await;

    let (status, bundle) = send(&router, "GET", "/Observation?subject=Patient/p1", None).await;

    assert_eq!(status, StatusCode::OK, "body: {bundle}");
    assert_eq!(bundle["resourceType"], "Bundle");
    let mut ids: Vec<String> = bundle["entry"]
        .as_array()
        .expect("entry array")
        .iter()
        .map(|entry| {
            entry["resource"]["id"]
                .as_str()
                .expect("observation id")
                .to_string()
        })
        .collect();
    ids.sort();
    assert_eq!(
        ids,
        vec!["o1", "o2"],
        "server-side subject filter, no p2 leak"
    );
}

/// Loading the full R4 SearchParameter bundle also indexes parameters we don't
/// query in `$everything` — e.g. `Observation.code`. A token search on `code`
/// must filter server-side, returning only the matching Observation.
#[tokio::test]
async fn observation_code_search_filters_server_side() {
    let (router, _db) = build_router();

    put_patient(&router, "p1").await;
    // Two coded Observations with distinct LOINC codes; a `code=` search must
    // return only the matching one.
    put_observation_coded(&router, "bp", "p1", "http://loinc.org", "85354-9").await;
    put_observation_coded(&router, "hr", "p1", "http://loinc.org", "8867-4").await;

    let (status, bundle) = send(
        &router,
        "GET",
        "/Observation?code=http://loinc.org|85354-9",
        None,
    )
    .await;

    assert_eq!(status, StatusCode::OK, "body: {bundle}");
    let entries = bundle["entry"].as_array().expect("entry array");
    assert_eq!(
        entries.len(),
        1,
        "only the matching code, filtered server-side"
    );
    assert_eq!(entries[0]["resource"]["id"], "bp");
}

#[tokio::test]
async fn missing_patient_yields_404() {
    let (router, _db) = build_router();

    let (status, _body) = send(&router, "GET", "/Patient/does-not-exist/$everything", None).await;

    assert_eq!(status, StatusCode::NOT_FOUND);
}

/// An id is one path segment of FHIR's id grammar. A percent-encoded `/` in
/// the request's id segment decodes to a longer path, which names no Patient:
/// the operation answers `404` and reads nothing else in the Patient's place.
#[tokio::test]
async fn an_id_that_decodes_to_a_longer_path_yields_404() {
    let (router, _db) = build_router();
    put_patient(&router, "p1").await;

    for id_segment in ["p1%2F_history", "p1%2F%24everything", "p1%3F_summary=true"] {
        let (status, body) = send(
            &router,
            "GET",
            &format!("/Patient/{id_segment}/$everything"),
            None,
        )
        .await;

        assert_eq!(status, StatusCode::NOT_FOUND, "{id_segment}: {body}");
        assert_eq!(body["resourceType"], "OperationOutcome", "{id_segment}");
        assert_eq!(body["issue"][0]["code"], "not-found", "{id_segment}");
    }
}

/// The web UI's session store `setup_fhir_r4` takes, as the host builds it.
fn ui_sessions(config: &FhirR4Config) -> std::sync::Arc<helios_auth::SessionStore> {
    std::sync::Arc::new(helios_auth::SessionStore::new(ui_login_config(
        &config.public_origin,
        "fhir-ui-client",
    )))
}
