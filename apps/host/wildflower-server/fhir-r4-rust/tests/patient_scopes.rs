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
/// gate in front, holding Grace, her prescription, and a medicine, prescriber,
/// organization and location that name no patient; and Ada.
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
        json!({ "resourceType": "Practitioner", "id": "grace-prescriber" }),
        json!({ "resourceType": "Organization", "id": "grace-clinic", "name": "A clinic" }),
        json!({ "resourceType": "Location", "id": "grace-pharmacy" }),
        json!({ "resourceType": "Patient", "id": "ada" }),
        json!({
            "resourceType": "MedicationRequest",
            "id": "grace-prescription",
            "status": "active",
            "intent": "order",
            "medicationReference": { "reference": "Medication/grace-medicine" },
            "subject": { "reference": "Patient/grace" },
            "requester": { "reference": "Practitioner/grace-prescriber" },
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

/// The records Grace's prescription names that belong to no patient.
const PATIENTLESS_RECORDS: [&str; 3] = [
    "/Medication/grace-medicine",
    "/Organization/grace-clinic",
    "/Practitioner/grace-prescriber",
];

/// An app that follows a prescription's references reads the medicine,
/// prescriber and organization they name, under the `patient/` scope that
/// reads the prescription, though none of them is in the patient's
/// compartment.
#[tokio::test]
async fn a_patient_scope_reads_what_a_prescription_names() {
    let (router, _db) = router_holding_grace_s_prescription().await;

    for scope in ["patient/*.rs", "patient/*.read patient/*.rs"] {
        let token = format!("grace {scope}");
        for target in PATIENTLESS_RECORDS {
            let (head, _) = send(&router, "HEAD", target, &token, None).await;
            assert_eq!(head, StatusCode::OK, "{scope}: HEAD {target}");
            let (read, record) = send(&router, "GET", target, &token, None).await;
            assert_eq!(
                read,
                StatusCode::OK,
                "{scope} asking for {target}: {record}"
            );
            assert_eq!(
                target,
                format!(
                    "/{}/{}",
                    record["resourceType"].as_str().expect("a type"),
                    record["id"].as_str().expect("an id")
                )
            );
        }
    }
}

/// Reading a record that names no patient takes a `patient/` scope that reads
/// its type, and a token that names a patient.
#[tokio::test]
async fn a_patientless_record_is_refused_without_a_scope_for_its_type_or_a_patient() {
    let (router, _db) = router_holding_grace_s_prescription().await;

    for token in [
        "grace patient/MedicationRequest.rs",
        "grace patient/*.s",
        "- patient/*.rs",
    ] {
        for target in PATIENTLESS_RECORDS {
            assert_eq!(
                status_of_get(&router, target, token).await,
                StatusCode::FORBIDDEN,
                "{token} asking for {target}"
            );
        }
    }
    let one_type = "grace patient/Medication.r";
    assert_eq!(
        status_of_get(&router, "/Medication/grace-medicine", one_type).await,
        StatusCode::OK
    );
    assert_eq!(
        status_of_get(&router, "/Practitioner/grace-prescriber", one_type).await,
        StatusCode::FORBIDDEN
    );
}

/// The read by id is all a `patient/` scope gains: it lists no such records,
/// reads no history, writes none, exports none, and reaches no other patient or
/// type outside the compartment.
#[tokio::test]
async fn a_patient_scope_gains_only_the_read_by_id_of_a_patientless_record() {
    let (router, _db) = router_holding_grace_s_prescription().await;
    let graces_app = "grace patient/*.cruds";

    assert_eq!(
        status_of_get(&router, "/Medication/grace-medicine", graces_app).await,
        StatusCode::OK
    );
    for target in [
        "/Medication",
        "/Practitioner?_id=grace-prescriber",
        "/Medication/_history",
        "/Medication/grace-medicine/_history",
        "/Medication/grace-medicine/_history/1",
        "/_history",
        "/$export?_type=Medication",
        "/Patient/ada",
        "/Location/grace-pharmacy",
    ] {
        assert_eq!(
            status_of_get(&router, target, graces_app).await,
            StatusCode::FORBIDDEN,
            "{target}"
        );
    }
    let medicine = json!({
        "resourceType": "Medication",
        "id": "grace-medicine",
        "code": { "text": "Another medicine" },
    });
    for (method, body) in [("PUT", Some(medicine)), ("DELETE", None)] {
        let (written, answer) = send(
            &router,
            method,
            "/Medication/grace-medicine",
            graces_app,
            body,
        )
        .await;
        assert_eq!(written, StatusCode::FORBIDDEN, "{method}: {answer}");
    }
}

/// A batch entry and an `_include` reach a medicine no further than they did:
/// the entry is refused, and the search answers the prescription alone.
#[tokio::test]
async fn a_batch_entry_and_an_include_stay_in_the_compartment() {
    let (router, _db) = router_holding_grace_s_prescription().await;
    let graces_app = "grace patient/*.rs";

    let batch = json!({
        "resourceType": "Bundle",
        "type": "batch",
        "entry": [
            { "request": { "method": "GET", "url": "Medication/grace-medicine" } },
            { "request": { "method": "GET", "url": "MedicationRequest/grace-prescription" } },
        ],
    });
    let (answered, answers) = send(&router, "POST", "/", graces_app, Some(batch)).await;
    assert_eq!(answered, StatusCode::OK, "{answers}");
    for (entry, status) in [(0, "403"), (1, "200")] {
        assert!(
            answers["entry"][entry]["response"]["status"]
                .as_str()
                .is_some_and(|stated| stated.starts_with(status)),
            "entry {entry}: {answers}"
        );
    }

    let (searched, found) = send(
        &router,
        "GET",
        "/MedicationRequest?patient=grace&_include=MedicationRequest:medication",
        graces_app,
        None,
    )
    .await;
    assert_eq!(searched, StatusCode::OK, "{found}");
    let found_types: Vec<&str> = found["entry"]
        .as_array()
        .expect("entries")
        .iter()
        .filter_map(|entry| entry["resource"]["resourceType"].as_str())
        .collect();
    assert_eq!(found_types, ["MedicationRequest"]);
}
