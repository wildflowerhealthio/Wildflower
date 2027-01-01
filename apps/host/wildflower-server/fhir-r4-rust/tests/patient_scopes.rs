//! What a token holding a `patient/` scope and naming a patient reaches,
//! driven through the real router `setup_fhir_r4` builds. Each test pins what
//! HFS answers an app launched for one patient, such as a SMART app that asks
//! for `patient/*.read` and follows its prescriptions to their medicines.

mod support;

use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Arc;

use axum::body::{to_bytes, Body};
use axum::http::{header, Request, StatusCode};
use axum::Router;
use serde_json::{json, Value};
use tower::ServiceExt;
use wildflowerhealthio_fhir_r4::{
    setup_fhir_r4, ui_login_config, AccessTokenVerifier, AccessTokenVerifyError, FhirR4Config,
    VerifiedAccessToken,
};

use support::NoRegisteredApps;

/// The base HFS answers as.
const FHIR_BASE: &str = "https://fhir.example";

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

/// Takes the bearer token's text as the patient it names and the scope it
/// grants, `<patient> <scope>`, so a test states both in what it sends. `-`
/// names no patient.
struct PatientAndScopeAsToken;

impl AccessTokenVerifier for PatientAndScopeAsToken {
    fn verify(&self, token: &str) -> Result<VerifiedAccessToken, AccessTokenVerifyError> {
        let (patient, scope) = token
            .split_once(' ')
            .ok_or_else(|| AccessTokenVerifyError::Rejected("no scope".to_owned()))?;
        Ok(VerifiedAccessToken {
            subject: "an-app".to_owned(),
            issuer: FHIR_BASE.to_owned(),
            jti: None,
            expires_at: chrono::DateTime::from_timestamp(4_000_000_000, 0).expect("a time"),
            scope: Some(scope.to_owned()),
            patient: (patient != "-").then(|| patient.to_owned()),
        })
    }
}

/// A token naming no patient that reads and writes every record.
const EVERY_RECORD: &str = "- system/*.cruds";

/// A FHIR router over a throwaway sqlite db, with HFS auth on and no host
/// gate in front, holding Grace, her prescription and the medicine it names.
async fn router_holding_grace_s_prescription() -> (Router, TempDb) {
    let n = COUNTER.fetch_add(1, Ordering::Relaxed);
    let dir = std::env::temp_dir().join(format!(
        "fhir-r4-rust-patient-scopes-{}-{n}",
        std::process::id()
    ));
    std::fs::create_dir_all(&dir).expect("create temp dir");

    let config = FhirR4Config {
        log_level: "error".to_string(),
        db_file_path: dir.join("health-data.sqlite"),
        bulk_export_dir: dir.join("fhir-exports"),
        search_parameter_data_dir: PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("assets"),
        public_origin: FHIR_BASE.parse().expect("parse public origin"),
        authorization_app_base:
            wildflowerhealthio_shared_structures::authorization_app::AuthorizationAppBase::parse(
                "https://authorization.wildflowerhealth.io/",
            )
            .expect("parse the authorization app base"),
    };
    let ui_sessions = Arc::new(helios_auth::SessionStore::new(ui_login_config(
        &config.public_origin,
        "fhir-ui-client",
    )));
    let router = setup_fhir_r4(
        &config,
        Some(Arc::new(PatientAndScopeAsToken)),
        Arc::new(NoRegisteredApps),
        ui_sessions,
        tower::layer::util::Identity::new(),
    )
    .expect("setup_fhir_r4")
    .augmented_fhir_r4_router;

    for resource in [
        json!({ "resourceType": "Patient", "id": "grace" }),
        json!({
            "resourceType": "Medication",
            "id": "grace-medicine",
            "code": { "text": "A medicine" },
        }),
        json!({
            "resourceType": "MedicationRequest",
            "id": "grace-prescription",
            "status": "active",
            "intent": "order",
            "medicationReference": { "reference": "Medication/grace-medicine" },
            "subject": { "reference": "Patient/grace" },
        }),
    ] {
        let target = format!(
            "/{}/{}",
            resource["resourceType"].as_str().expect("a type"),
            resource["id"].as_str().expect("an id")
        );
        let stored = send(&router, "PUT", &target, EVERY_RECORD, Some(resource)).await;
        assert_eq!(stored.0, StatusCode::CREATED, "{target}: {}", stored.1);
    }
    (router, TempDb { dir })
}

/// Drive the router with one in-process request carrying `bearer_token`,
/// returning the status and the JSON body (`Value::Null` for an empty one).
async fn send(
    router: &Router,
    method: &str,
    target: &str,
    bearer_token: &str,
    json: Option<Value>,
) -> (StatusCode, Value) {
    let builder = Request::builder()
        .method(method)
        .uri(target)
        .header(header::ACCEPT, "application/fhir+json")
        .header(header::AUTHORIZATION, format!("Bearer {bearer_token}"));
    let request = match &json {
        Some(value) => builder
            .header(header::CONTENT_TYPE, "application/fhir+json")
            .body(Body::from(
                serde_json::to_vec(value).expect("serialize request body"),
            )),
        None => builder.body(Body::empty()),
    }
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
    let body = if bytes.is_empty() {
        Value::Null
    } else {
        serde_json::from_slice(&bytes).expect("parse response JSON")
    };
    (status, body)
}

/// The status of a `GET target` carrying `bearer_token`.
async fn status_of_get(router: &Router, target: &str, bearer_token: &str) -> StatusCode {
    send(router, "GET", target, bearer_token, None).await.0
}

/// HFS reads a scope's permission in the SMART v2 letters only: a token whose
/// one scope is spelled with the v1 word `read` reaches nothing, where the
/// same access in letters reaches the patient and her prescription. The
/// authorization server writes both spellings into every token it mints
/// (`with_alternate_canonical_forms`), which is what lets an app that asks
/// for `patient/*.read` read at all.
#[tokio::test]
async fn a_scope_spelled_only_in_a_v1_word_reaches_nothing() {
    let (router, _db) = router_holding_grace_s_prescription().await;

    for (scope, answered) in [
        ("patient/*.read", StatusCode::FORBIDDEN),
        ("patient/*.rs", StatusCode::OK),
        ("patient/*.read patient/*.rs", StatusCode::OK),
    ] {
        let token = format!("grace {scope}");
        for target in ["/Patient/grace", "/MedicationRequest?patient=grace"] {
            assert_eq!(
                status_of_get(&router, target, &token).await,
                answered,
                "{scope} asking for {target}"
            );
        }
    }
}

/// A `patient/` scope reaches the patient's prescription and not the medicine
/// the prescription names: HFS confines the scope to the Patient compartment,
/// and a `Medication` names no patient, so it is in nobody's. An app that
/// follows `medicationReference` is answered `403` there, whichever patient
/// it was launched for. A `user/` scope reaches the medicine.
#[tokio::test]
async fn a_patient_scope_does_not_reach_the_medicine_a_prescription_names() {
    let (router, _db) = router_holding_grace_s_prescription().await;
    let graces_app = "grace patient/*.rs";

    let (searched, prescriptions) = send(
        &router,
        "GET",
        "/MedicationRequest?patient=grace",
        graces_app,
        None,
    )
    .await;
    assert_eq!(searched, StatusCode::OK);
    assert_eq!(
        prescriptions["entry"][0]["resource"]["medicationReference"]["reference"],
        "Medication/grace-medicine"
    );

    let (read, refusal) = send(
        &router,
        "GET",
        "/Medication/grace-medicine",
        graces_app,
        None,
    )
    .await;
    assert_eq!(read, StatusCode::FORBIDDEN, "{refusal}");
    assert_eq!(
        refusal["issue"][0]["details"]["text"],
        "read of this Medication is not permitted: the token's patient/ scope is confined to the launch patient's compartment and the resource is not in it"
    );
    assert_eq!(
        status_of_get(&router, "/Medication/grace-medicine", "- user/*.rs").await,
        StatusCode::OK
    );
}
