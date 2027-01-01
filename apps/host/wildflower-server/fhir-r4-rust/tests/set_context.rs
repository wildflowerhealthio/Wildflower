//! `POST /$set-context` through the real router `setup_fhir_r4` builds, with
//! HFS auth off and the caller's scope claims put on each request as the
//! host's bearer gate would. A recording [`SoftwareIdLaunchMinter`] stands in
//! for the authorization server; `wildflower-server-rust`'s `serve` tests
//! drive the launch on through `/oauth/authorize`. Covers the launch answered
//! under either spelling of the app id, the patient a launch binds, each
//! refusal and its status, the scope gate, the body limit and media type,
//! other methods, and the operation listed in a compressed
//! CapabilityStatement.

use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};

use axum::body::{to_bytes, Body};
use axum::http::{header, HeaderMap, Request, StatusCode};
use axum::Router;
use serde_json::{json, Value};
use tower::ServiceExt;
use wildflowerhealthio_fhir_r4::{
    setup_fhir_r4, ui_login_config, FhirR4Config, SoftwareIdLaunchMinter, SoftwareIdLaunchRefusal,
};
use wildflowerhealthio_scope_capabilities::ScopeClaims;

/// The server's origin, its FHIR base.
const FHIR_BASE: &str = "https://dev1.example.com";

/// The `software_id` exactly one enabled client is registered under.
const KNOWN_SOFTWARE_ID: &str = "known-app";

/// The `software_id` two clients are registered under.
const SHARED_SOFTWARE_ID: &str = "shared-app";

/// The `software_id` one disabled client is registered under.
const DISABLED_SOFTWARE_ID: &str = "disabled-app";

/// The scope `$set-context` requires.
const LAUNCH_SCOPE: &str = "wildflower/launch";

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

/// A launch the minter was asked for: the `software_id` and the patient.
type AskedLaunch = (String, Option<String>);

/// A [`SoftwareIdLaunchMinter`] that records each launch it is asked for and
/// answers as the authorization server would for one enabled client
/// registered under [`KNOWN_SOFTWARE_ID`], two under [`SHARED_SOFTWARE_ID`],
/// one disabled under [`DISABLED_SOFTWARE_ID`] and none under anything else.
#[derive(Default)]
struct RecordingSoftwareIdLaunchMinter {
    /// Each launch asked for, in order.
    asked: Mutex<Vec<AskedLaunch>>,
}

impl SoftwareIdLaunchMinter for RecordingSoftwareIdLaunchMinter {
    fn mint_launch_for_software_id(
        &self,
        software_id: &str,
        patient: Option<&str>,
    ) -> Result<String, SoftwareIdLaunchRefusal> {
        self.asked
            .lock()
            .expect("lock")
            .push((software_id.to_owned(), patient.map(str::to_owned)));
        match software_id {
            KNOWN_SOFTWARE_ID => Ok(format!("launch-for-{software_id}")),
            SHARED_SOFTWARE_ID => Err(SoftwareIdLaunchRefusal::SeveralClients),
            DISABLED_SOFTWARE_ID => Err(SoftwareIdLaunchRefusal::ClientDisabled),
            _ => Err(SoftwareIdLaunchRefusal::NoClient),
        }
    }
}

impl RecordingSoftwareIdLaunchMinter {
    /// Each launch asked for so far.
    fn asked(&self) -> Vec<AskedLaunch> {
        self.asked.lock().expect("lock").clone()
    }
}

/// A FHIR router over a throwaway sqlite db, minting through `minter`.
fn build_router(minter: Arc<RecordingSoftwareIdLaunchMinter>) -> (Router, TempDb) {
    let n = COUNTER.fetch_add(1, Ordering::Relaxed);
    let dir = std::env::temp_dir().join(format!(
        "fhir-r4-rust-set-context-{}-{n}",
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
        // No verifier: HFS auth is off.
        None,
        minter,
        ui_sessions,
        // No host gate in front: each request carries the claims it would add.
        tower::layer::util::Identity::new(),
    )
    .expect("setup_fhir_r4")
    .augmented_fhir_r4_router;
    (router, TempDb { dir })
}

/// Send `request` with the scope claims `scope`, returning the status, the
/// headers and the body.
async fn send_raw(
    router: &Router,
    mut request: Request<Body>,
    scope: &str,
) -> (StatusCode, HeaderMap, Vec<u8>) {
    request
        .extensions_mut()
        .insert(ScopeClaims::new(Some(scope.to_owned())));
    let response = router
        .clone()
        .oneshot(request)
        .await
        .expect("router is infallible");
    let status = response.status();
    let headers = response.headers().clone();
    let bytes = to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("read response body");
    (status, headers, bytes.to_vec())
}

/// Send `request` with the scope claims `scope`, returning the status and the
/// JSON body.
async fn send(router: &Router, request: Request<Body>, scope: &str) -> (StatusCode, Value) {
    let (status, _, bytes) = send_raw(router, request, scope).await;
    (
        status,
        serde_json::from_slice(&bytes).expect("parse response JSON"),
    )
}

/// `POST /$set-context` with `body`, by a caller holding `scope`.
async fn set_context(router: &Router, body: &Value, scope: &str) -> (StatusCode, Value) {
    let request = Request::builder()
        .method("POST")
        .uri("/$set-context")
        .header("content-type", "application/fhir+json")
        .body(Body::from(
            serde_json::to_vec(body).expect("serialize body"),
        ))
        .expect("build request");
    send(router, request, scope).await
}

/// An input `Parameters` holding `parameter`.
fn parameters(parameter: &[Value]) -> Value {
    json!({ "resourceType": "Parameters", "parameter": parameter })
}

/// The app id input parameter, as HALO's table spells it: `appID`.
fn app_id(software_id: &str) -> Value {
    json!({ "name": "appID", "valueString": software_id })
}

/// The output `Parameters` of a refusal: one error `outcome`.
fn refusal(code: &str, text: &str) -> Value {
    json!({
        "resourceType": "Parameters",
        "parameter": [{
            "name": "outcome",
            "resource": {
                "resourceType": "OperationOutcome",
                "issue": [{ "severity": "error", "code": code, "details": { "text": text } }],
            },
        }],
    })
}

/// The app id under either of HALO's spellings, `appID` (its table) or
/// `appId` (its examples), answers its `launchID` and an informational
/// `outcome` as FHIR JSON, and the launch is minted for that `software_id`.
#[tokio::test]
async fn a_known_app_id_answers_its_launch_id_under_either_spelling() {
    let minter = Arc::new(RecordingSoftwareIdLaunchMinter::default());
    let (router, _db) = build_router(minter.clone());

    for name in ["appID", "appId"] {
        let request = Request::builder()
            .method("POST")
            .uri("/$set-context")
            .header("content-type", "application/fhir+json")
            .body(Body::from(
                parameters(&[json!({ "name": name, "valueString": KNOWN_SOFTWARE_ID })])
                    .to_string(),
            ))
            .expect("build request");
        let (status, headers, bytes) = send_raw(&router, request, LAUNCH_SCOPE).await;
        assert_eq!(
            (
                status,
                headers.get(header::CONTENT_TYPE).cloned(),
                serde_json::from_slice::<Value>(&bytes).expect("parse response JSON"),
            ),
            (
                StatusCode::OK,
                Some(header::HeaderValue::from_static("application/fhir+json")),
                json!({
                    "resourceType": "Parameters",
                    "parameter": [
                        { "name": "launchID", "valueString": "launch-for-known-app" },
                        {
                            "name": "outcome",
                            "resource": {
                                "resourceType": "OperationOutcome",
                                "issue": [{
                                    "severity": "information",
                                    "code": "informational",
                                    "details": { "text": "Context set." },
                                }],
                            },
                        },
                    ],
                })
            ),
            "{name}"
        );
    }
    assert_eq!(
        minter.asked(),
        [
            (KNOWN_SOFTWARE_ID.to_owned(), None),
            (KNOWN_SOFTWARE_ID.to_owned(), None)
        ]
    );
}

/// The `patient` input, as HALO's `valueReference`.
fn patient(reference: &Value) -> Value {
    json!({ "name": "patient", "valueReference": reference })
}

/// A `patient` reference to a Patient on this server, relative or under its
/// FHIR base, with or without a `type` of `Patient`, mints a launch bound to
/// the bare id, whichever parameter comes first.
#[tokio::test]
async fn a_patient_reference_on_this_server_binds_its_bare_id() {
    let minter = Arc::new(RecordingSoftwareIdLaunchMinter::default());
    let (router, _db) = build_router(minter.clone());

    let references = [
        json!({ "reference": "Patient/pat-1" }),
        json!({ "reference": format!("{FHIR_BASE}/Patient/pat-1") }),
        json!({ "reference": "Patient/pat-1", "type": "Patient", "display": "Ada" }),
    ];
    for reference in &references {
        let (status, answered) = set_context(
            &router,
            &parameters(&[patient(reference), app_id(KNOWN_SOFTWARE_ID)]),
            LAUNCH_SCOPE,
        )
        .await;
        assert_eq!(
            (status, answered["parameter"][0].clone()),
            (
                StatusCode::OK,
                json!({ "name": "launchID", "valueString": "launch-for-known-app" })
            ),
            "{reference}"
        );
    }
    assert_eq!(
        minter.asked(),
        vec![(KNOWN_SOFTWARE_ID.to_owned(), Some("pat-1".to_owned())); references.len()]
    );
}

/// A `patient` that isn't a reference to a Patient on this server is `400`
/// and mints nothing: another server's, one under this server's origin but
/// not its base, another type's, a versioned one, a contained or logical one,
/// an id outside FHIR's grammar or of dots alone, a `type` other than
/// `Patient`, one with only an `identifier`, a string, one carrying a `part`
/// or `resource`, and one given twice.
#[tokio::test]
async fn a_patient_not_on_this_server_is_refused() {
    let minter = Arc::new(RecordingSoftwareIdLaunchMinter::default());
    let (router, _db) = build_router(minter.clone());
    let not_on_this_server = |reference: &str| {
        refusal(
            "invalid",
            &format!(
                "`patient` must reference a patient on this server as `Patient/<id>`, or that \
                 path under this server's FHIR base, with no version: `{reference}` doesn't."
            ),
        )
    };
    let not_a_reference = refusal(
        "invalid",
        "`patient` must be a `valueReference` with a `reference`, and no `part` or `resource`; \
         its `type`, if given, must be `Patient`.",
    );

    let mut refused = Vec::new();
    for reference in [
        "https://other.example/Patient/pat-1".to_owned(),
        format!("{FHIR_BASE}.other.example/Patient/pat-1"),
        format!("{FHIR_BASE}/fhir/Patient/pat-1"),
        "Group/pat-1".to_owned(),
        "Patient/pat-1/_history/2".to_owned(),
        format!("{FHIR_BASE}/Patient/pat-1/_history/2"),
        "#pat-1".to_owned(),
        "urn:uuid:d12004a7-5ed5-41ab-a8f2-0de5f0c98847".to_owned(),
        "Patient/pat_1".to_owned(),
        "Patient/".to_owned(),
        "Patient/.".to_owned(),
        "Patient/..".to_owned(),
        format!("{FHIR_BASE}/Patient/.."),
        format!("{FHIR_BASE}//Patient/pat-1"),
        "Patient/Patient/pat-1".to_owned(),
        format!("Patient/{}", "a".repeat(65)),
        "pat-1".to_owned(),
    ] {
        refused.push((
            patient(&json!({ "reference": reference })),
            not_on_this_server(&reference),
        ));
    }
    for malformed in [
        patient(&json!({ "reference": "Patient/pat-1", "type": "Group" })),
        patient(&json!({ "type": "Patient", "display": "Ada" })),
        patient(&json!({ "identifier": { "system": "urn:example:mrn", "value": "12345" } })),
        json!({ "name": "patient", "valueString": "Patient/pat-1" }),
        json!({
            "name": "patient",
            "valueReference": { "reference": "Patient/pat-1" },
            "part": [{ "name": "x", "valueString": "y" }],
        }),
        json!({
            "name": "patient",
            "resource": { "resourceType": "Patient", "id": "pat-1" },
        }),
    ] {
        refused.push((malformed, not_a_reference.clone()));
    }

    for (patient_parameter, outcome) in refused {
        assert_eq!(
            set_context(
                &router,
                &parameters(&[app_id(KNOWN_SOFTWARE_ID), patient_parameter.clone()]),
                LAUNCH_SCOPE,
            )
            .await,
            (StatusCode::BAD_REQUEST, outcome),
            "{patient_parameter}"
        );
    }
    let on_this_server = patient(&json!({ "reference": "Patient/pat-1" }));
    assert_eq!(
        set_context(
            &router,
            &parameters(&[
                app_id(KNOWN_SOFTWARE_ID),
                on_this_server.clone(),
                on_this_server
            ]),
            LAUNCH_SCOPE,
        )
        .await,
        (
            StatusCode::BAD_REQUEST,
            refusal(
                "invalid",
                "`patient` is given more than once: a launch is for one patient."
            )
        )
    );
    assert!(minter.asked().is_empty(), "no launch was asked for");
}

/// An app id with no client registered under it is `404`, one with several
/// `409`, and one whose client is disabled `403`, each with an error
/// `outcome` saying which.
#[tokio::test]
async fn an_app_id_without_one_enabled_client_is_refused() {
    let minter = Arc::new(RecordingSoftwareIdLaunchMinter::default());
    let (router, _db) = build_router(minter);

    for (software_id, status, outcome) in [
        (
            "unknown-app",
            StatusCode::NOT_FOUND,
            refusal(
                "not-found",
                "No app with this `appID` is registered on this server.",
            ),
        ),
        (
            SHARED_SOFTWARE_ID,
            StatusCode::CONFLICT,
            refusal(
                "multiple-matches",
                "More than one client is registered for this `appID`, so the launch can't be bound to one.",
            ),
        ),
        (
            DISABLED_SOFTWARE_ID,
            StatusCode::FORBIDDEN,
            refusal(
                "forbidden",
                "The app with this `appID` is disabled on this server.",
            ),
        ),
    ] {
        assert_eq!(
            set_context(&router, &parameters(&[app_id(software_id)]), LAUNCH_SCOPE).await,
            (status, outcome),
            "{software_id}"
        );
    }
}

/// Every parameter but the app id and `patient` is refused by name, HALO's
/// own and unknown ones alike. So are a missing app id,
/// one repeated under either spelling or both, one carrying a `part` or a
/// `resource`, an empty one, one of another type, and a body that isn't a
/// `Parameters`. All are `400`, and none asks for a launch.
#[tokio::test]
async fn refused_parameters_mint_nothing() {
    let minter = Arc::new(RecordingSoftwareIdLaunchMinter::default());
    let (router, _db) = build_router(minter.clone());
    let app_id_not_a_string = |name: &str| {
        refusal(
            "invalid",
            &format!("`{name}` must be a non-empty `valueString`, with no `part` or `resource`."),
        )
    };

    let mut refused = Vec::new();
    for name in [
        "resources",
        "fhirUser",
        "fhirContext",
        "encounter",
        "intent",
        "tenant",
        "need_patient_banner",
        "smart_style_url",
        "AppID",
        "somethingElse",
    ] {
        refused.push((
            parameters(&[
                app_id(KNOWN_SOFTWARE_ID),
                json!({ "name": name, "valueString": "x" }),
            ]),
            refusal(
                "not-supported",
                &format!("This server doesn't take the `{name}` parameter."),
            ),
        ));
    }
    refused.extend([
        (
            parameters(&[
                app_id(KNOWN_SOFTWARE_ID),
                json!({ "name": "encounter", "part": [{ "name": "x", "valueString": "y" }] }),
            ]),
            refusal(
                "not-supported",
                "This server doesn't take the `encounter` parameter.",
            ),
        ),
        (
            parameters(&[]),
            refusal(
                "required",
                "`appID` is required: a launch here is always for the app's own client.",
            ),
        ),
    ]);
    for (first, second) in [("appID", "appID"), ("appId", "appId"), ("appID", "appId")] {
        refused.push((
            parameters(&[
                json!({ "name": first, "valueString": KNOWN_SOFTWARE_ID }),
                json!({ "name": second, "valueString": KNOWN_SOFTWARE_ID }),
            ]),
            refusal(
                "invalid",
                &format!("`{second}` repeats the app id: give `appID` (or `appId`) once."),
            ),
        ));
    }
    for (name, malformed) in [
        ("appID", json!({ "valueUri": KNOWN_SOFTWARE_ID })),
        ("appId", json!({ "valueCode": KNOWN_SOFTWARE_ID })),
        ("appID", json!({ "valueString": "" })),
        ("appID", json!({})),
        (
            "appID",
            json!({ "valueString": KNOWN_SOFTWARE_ID, "part": [{ "name": "x", "valueString": "y" }] }),
        ),
        (
            "appId",
            json!({ "valueString": KNOWN_SOFTWARE_ID, "resource": { "resourceType": "Patient", "id": "p1" } }),
        ),
        (
            "appID",
            json!({ "resource": { "resourceType": "Patient", "id": "p1" } }),
        ),
    ] {
        let mut parameter = malformed.clone();
        parameter["name"] = json!(name);
        refused.push((parameters(&[parameter]), app_id_not_a_string(name)));
    }

    for (body, outcome) in refused {
        assert_eq!(
            set_context(&router, &body, LAUNCH_SCOPE).await,
            (StatusCode::BAD_REQUEST, outcome),
            "{body}"
        );
    }

    assert_eq!(
        set_context(
            &router,
            &json!({ "resourceType": "Patient", "id": "p1" }),
            LAUNCH_SCOPE,
        )
        .await,
        (
            StatusCode::BAD_REQUEST,
            refusal(
                "structure",
                "The body must be a FHIR `Parameters` resource."
            )
        )
    );

    assert!(minter.asked().is_empty(), "no launch was asked for");
}

/// A caller whose token doesn't cover `wildflower/launch`, even one holding
/// every `wildflower/` resource scope, is `403`d naming only that scope,
/// whatever the app id, and no launch is asked for.
#[tokio::test]
async fn a_caller_without_the_launch_scope_learns_nothing() {
    let minter = Arc::new(RecordingSoftwareIdLaunchMinter::default());
    let (router, _db) = build_router(minter.clone());

    for body in [
        parameters(&[app_id(KNOWN_SOFTWARE_ID)]),
        parameters(&[app_id("unknown-app")]),
        json!("not a resource"),
    ] {
        assert_eq!(
            set_context(&router, &body, "wildflower/*.cruds system/*.cruds").await,
            (
                StatusCode::FORBIDDEN,
                json!({ "error": "InsufficientScope", "missingScopes": [LAUNCH_SCOPE] })
            ),
            "{body}"
        );
    }
    assert!(minter.asked().is_empty(), "no launch was asked for");
}

/// A body over 64 KiB is `413` and an XML body `415`, each with an error
/// `outcome` as FHIR JSON; a JSON body sent with no `Content-Type` is read.
/// None but the last asks for a launch.
#[tokio::test]
async fn an_oversized_or_xml_body_is_refused() {
    let minter = Arc::new(RecordingSoftwareIdLaunchMinter::default());
    let (router, _db) = build_router(minter.clone());
    let post = |content_type: Option<&str>, body: Vec<u8>| {
        let mut request = Request::builder().method("POST").uri("/$set-context");
        if let Some(content_type) = content_type {
            request = request.header("content-type", content_type);
        }
        request.body(Body::from(body)).expect("build request")
    };
    let oversized = parameters(&[
        app_id(KNOWN_SOFTWARE_ID),
        json!({ "name": "padding", "valueString": "x".repeat(64 * 1024) }),
    ]);
    let xml = r#"<Parameters xmlns="http://hl7.org/fhir"><parameter><name value="appID"/><valueString value="known-app"/></parameter></Parameters>"#;

    for (request, status, outcome) in [
        (
            post(
                Some("application/fhir+json"),
                oversized.to_string().into_bytes(),
            ),
            StatusCode::PAYLOAD_TOO_LARGE,
            refusal("too-long", "The body may be at most 65536 bytes."),
        ),
        (
            post(Some("application/fhir+xml"), xml.as_bytes().to_vec()),
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            refusal(
                "not-supported",
                "The body must be FHIR JSON (`application/fhir+json`).",
            ),
        ),
    ] {
        let (answered_status, headers, bytes) = send_raw(&router, request, LAUNCH_SCOPE).await;
        assert_eq!(
            (
                answered_status,
                headers.get(header::CONTENT_TYPE).cloned(),
                serde_json::from_slice::<Value>(&bytes).expect("parse response JSON"),
            ),
            (
                status,
                Some(header::HeaderValue::from_static("application/fhir+json")),
                outcome
            )
        );
    }
    assert!(minter.asked().is_empty(), "no launch was asked for");

    let (status, _) = send(
        &router,
        post(
            None,
            parameters(&[app_id(KNOWN_SOFTWARE_ID)])
                .to_string()
                .into_bytes(),
        ),
        LAUNCH_SCOPE,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
}

/// `$set-context` by `GET` is `405`, naming `POST` in `Allow`; with a
/// trailing slash it isn't the operation, and asks for no launch.
#[tokio::test]
async fn set_context_answers_post_only() {
    let minter = Arc::new(RecordingSoftwareIdLaunchMinter::default());
    let (router, _db) = build_router(minter.clone());

    let get = Request::builder()
        .uri("/$set-context")
        .body(Body::empty())
        .expect("build request");
    let (status, headers, bytes) = send_raw(&router, get, LAUNCH_SCOPE).await;
    assert_eq!(
        (
            status,
            headers.get(header::ALLOW).cloned(),
            serde_json::from_slice::<Value>(&bytes).expect("parse response JSON"),
        ),
        (
            StatusCode::METHOD_NOT_ALLOWED,
            Some(header::HeaderValue::from_static("POST")),
            refusal("not-supported", "`$set-context` is invoked by `POST`."),
        )
    );

    let trailing_slash = Request::builder()
        .method("POST")
        .uri("/$set-context/")
        .header("content-type", "application/fhir+json")
        .body(Body::from(
            parameters(&[app_id(KNOWN_SOFTWARE_ID)]).to_string(),
        ))
        .expect("build request");
    let (status, _, bytes) = send_raw(&router, trailing_slash, LAUNCH_SCOPE).await;
    assert_eq!(
        status,
        StatusCode::NOT_FOUND,
        "{}",
        String::from_utf8_lossy(&bytes)
    );
    assert!(minter.asked().is_empty(), "no launch was asked for");
}

/// The CapabilityStatement at `/metadata` lists `$set-context` among the
/// system-level operations, citing HALO's definition, beside HFS's own.
fn assert_lists_set_context(statement: &Value) {
    let operations = statement["rest"][0]["operation"]
        .as_array()
        .expect("system-level operations");
    assert!(
        operations
            .iter()
            .any(|operation| operation["name"] == "validate"),
        "HFS's own operations stay: {operations:?}"
    );
    assert_eq!(
        operations
            .iter()
            .filter(|operation| operation["name"] == "set-context")
            .collect::<Vec<_>>(),
        [&json!({
            "name": "set-context",
            "definition": "http://fhir.infoway-inforoute.ca/io/HALO/OperationDefinition/set-context",
        })]
    );
}

/// `GET /metadata` lists `$set-context`, gzip-compressed for a caller that
/// accepts it, as HFS compresses its own answers.
#[tokio::test]
async fn the_capability_statement_lists_set_context_compressed_when_accepted() {
    let (router, _db) = build_router(Arc::new(RecordingSoftwareIdLaunchMinter::default()));
    let metadata = |accept_encoding: Option<&str>| {
        let mut request = Request::builder()
            .uri("/metadata")
            .header("accept", "application/fhir+json");
        if let Some(accept_encoding) = accept_encoding {
            request = request.header("accept-encoding", accept_encoding);
        }
        request.body(Body::empty()).expect("build request")
    };

    let (status, statement) = send(&router, metadata(None), "").await;
    assert_eq!(status, StatusCode::OK);
    assert_lists_set_context(&statement);

    let (status, headers, bytes) = send_raw(&router, metadata(Some("gzip")), "").await;
    assert_eq!(
        (status, headers.get(header::CONTENT_ENCODING).cloned()),
        (
            StatusCode::OK,
            Some(header::HeaderValue::from_static("gzip"))
        )
    );
    let mut decompressed = Vec::new();
    std::io::Read::read_to_end(
        &mut flate2::read::GzDecoder::new(bytes.as_slice()),
        &mut decompressed,
    )
    .expect("gunzip the statement");
    assert_lists_set_context(&serde_json::from_slice(&decompressed).expect("parse the statement"));
}

/// `/metadata/` is HFS's, as before `$set-context` was added: it doesn't
/// list the operation.
#[tokio::test]
async fn metadata_with_a_trailing_slash_is_hfs_own() {
    let (router, _db) = build_router(Arc::new(RecordingSoftwareIdLaunchMinter::default()));
    let request = Request::builder()
        .uri("/metadata/")
        .header("accept", "application/fhir+json")
        .body(Body::empty())
        .expect("build request");

    let (status, _, bytes) = send_raw(&router, request, "").await;

    assert_eq!(
        status,
        StatusCode::NOT_FOUND,
        "{}",
        String::from_utf8_lossy(&bytes)
    );
}
