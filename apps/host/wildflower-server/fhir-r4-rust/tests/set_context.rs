//! `POST /$set-context` through the real router `setup_fhir_r4` builds, with
//! HFS auth off and the caller's scope claims put on each request as the
//! host's bearer gate would. A recording [`AppLaunchMinter`] stands in for the
//! authorization server; `wildflower-server-rust`'s `serve` tests drive the
//! launch on through `/oauth/authorize`. Covers the launch answered, the
//! patient bound, every parameter refused, the scope gate, and the operation
//! listed in the CapabilityStatement.

use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};

use axum::body::{to_bytes, Body};
use axum::http::{Request, StatusCode};
use axum::Router;
use serde_json::{json, Value};
use tower::ServiceExt;
use wildflowerhealthio_fhir_r4::{
    setup_fhir_r4, ui_login_config, AppLaunchMinter, FhirR4Config, MintAppLaunchError,
};
use wildflowerhealthio_scope_capabilities::ScopeClaims;

/// The server's origin, its FHIR base.
const FHIR_BASE: &str = "https://dev1.example.com";

/// The catalog id exactly one client is registered for.
const KNOWN_APP_ID: &str = "known-app";

/// The catalog id two clients are registered for.
const SHARED_APP_ID: &str = "shared-app";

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

/// An [`AppLaunchMinter`] that records each launch it is asked for and
/// answers as the authorization server would for one client registered for
/// [`KNOWN_APP_ID`], two for [`SHARED_APP_ID`] and none for anything else.
#[derive(Default)]
struct RecordingAppLaunchMinter {
    /// Each `(app_id, patient_id)` asked for, in order.
    asked: Mutex<Vec<(String, Option<String>)>>,
}

impl AppLaunchMinter for RecordingAppLaunchMinter {
    fn mint_app_launch(
        &self,
        app_id: &str,
        patient_id: Option<&str>,
    ) -> Result<String, MintAppLaunchError> {
        self.asked
            .lock()
            .expect("lock")
            .push((app_id.to_owned(), patient_id.map(str::to_owned)));
        match app_id {
            KNOWN_APP_ID => Ok(format!("launch-for-{app_id}")),
            SHARED_APP_ID => Err(MintAppLaunchError::SeveralClients),
            _ => Err(MintAppLaunchError::NoClient),
        }
    }
}

impl RecordingAppLaunchMinter {
    /// Each `(app_id, patient_id)` asked for so far.
    fn asked(&self) -> Vec<(String, Option<String>)> {
        self.asked.lock().expect("lock").clone()
    }
}

/// A FHIR router over a throwaway sqlite db, minting through `minter`.
fn build_router(minter: Arc<RecordingAppLaunchMinter>) -> (Router, TempDb) {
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

/// Send `request` with the scope claims `scope`, returning the status and the
/// JSON body.
async fn send(router: &Router, mut request: Request<Body>, scope: &str) -> (StatusCode, Value) {
    request
        .extensions_mut()
        .insert(ScopeClaims::new(Some(scope.to_owned())));
    let response = router
        .clone()
        .oneshot(request)
        .await
        .expect("router is infallible");
    let status = response.status();
    let bytes = to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("read response body");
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

/// The `appID` input parameter.
fn app_id(app_id: &str) -> Value {
    json!({ "name": "appID", "valueString": app_id })
}

/// The `patient` input parameter, referencing `reference`.
fn patient(reference: &str) -> Value {
    json!({ "name": "patient", "valueReference": { "reference": reference } })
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

/// A known `appID` answers its `launchID` and an informational `outcome`,
/// and the launch is minted for that app, bound to no patient.
#[tokio::test]
async fn a_known_app_id_answers_its_launch_id() {
    let minter = Arc::new(RecordingAppLaunchMinter::default());
    let (router, _db) = build_router(minter.clone());

    let answered = set_context(&router, &parameters(&[app_id(KNOWN_APP_ID)]), LAUNCH_SCOPE).await;

    assert_eq!(
        answered,
        (
            StatusCode::OK,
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
        )
    );
    assert_eq!(minter.asked(), [(KNOWN_APP_ID.to_owned(), None)]);
}

/// A `patient` given as `Patient/<id>` or as an absolute reference into this
/// server, typed or not, binds the launch to that Patient's id.
#[tokio::test]
async fn a_patient_on_this_server_is_bound_to_the_launch() {
    let minter = Arc::new(RecordingAppLaunchMinter::default());
    let (router, _db) = build_router(minter.clone());

    for patient_parameter in [
        patient("Patient/p1"),
        patient(&format!("{FHIR_BASE}/Patient/p1")),
        json!({ "name": "patient", "valueReference": { "reference": "Patient/p1", "type": "Patient" } }),
    ] {
        let (status, _) = set_context(
            &router,
            &parameters(&[patient_parameter.clone(), app_id(KNOWN_APP_ID)]),
            LAUNCH_SCOPE,
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{patient_parameter}");
    }
    assert_eq!(
        minter.asked(),
        vec![(KNOWN_APP_ID.to_owned(), Some("p1".to_owned())); 3]
    );
}

/// An `appID` no client is registered for, or several are, mints nothing
/// and answers an error `outcome` saying which.
#[tokio::test]
async fn an_app_id_without_exactly_one_client_is_refused() {
    let minter = Arc::new(RecordingAppLaunchMinter::default());
    let (router, _db) = build_router(minter);

    assert_eq!(
        set_context(&router, &parameters(&[app_id("unknown-app")]), LAUNCH_SCOPE).await,
        (
            StatusCode::BAD_REQUEST,
            refusal(
                "not-found",
                "No app with this `appID` is registered on this server."
            )
        )
    );
    assert_eq!(
        set_context(&router, &parameters(&[app_id(SHARED_APP_ID)]), LAUNCH_SCOPE).await,
        (
            StatusCode::BAD_REQUEST,
            refusal(
                "multiple-matches",
                "More than one client is registered for this `appID`, so the launch can't be bound to one."
            )
        )
    );
}

/// Every parameter but `appID` and `patient` is refused by name, HALO's own
/// and unknown ones alike, as are a missing or repeated `appID`, a repeated
/// `patient`, values of the wrong type, a patient off this server, and a
/// body that isn't a `Parameters`. None asks the minter for a launch.
#[tokio::test]
async fn refused_parameters_mint_nothing() {
    let minter = Arc::new(RecordingAppLaunchMinter::default());
    let (router, _db) = build_router(minter.clone());
    let patient_not_on_this_server = refusal(
        "invalid",
        "`patient` must be a `valueReference` to a Patient on this server: \
         `Patient/<id>`, or that after this server's FHIR base.",
    );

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
        "appId",
        "somethingElse",
    ] {
        refused.push((
            parameters(&[
                app_id(KNOWN_APP_ID),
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
            parameters(&[]),
            refusal(
                "required",
                "`appID` is required: a launch here is always for the app's own client.",
            ),
        ),
        (
            parameters(&[patient("Patient/p1")]),
            refusal(
                "required",
                "`appID` is required: a launch here is always for the app's own client.",
            ),
        ),
        (
            parameters(&[app_id(KNOWN_APP_ID), app_id(KNOWN_APP_ID)]),
            refusal("invalid", "`appID` may be given only once."),
        ),
        (
            parameters(&[
                app_id(KNOWN_APP_ID),
                patient("Patient/p1"),
                patient("Patient/p2"),
            ]),
            refusal("invalid", "`patient` may be given only once."),
        ),
        (
            parameters(&[json!({ "name": "appID", "valueUri": KNOWN_APP_ID })]),
            refusal("invalid", "`appID` must be a `valueString`."),
        ),
        (
            parameters(&[
                app_id(KNOWN_APP_ID),
                json!({ "name": "patient", "valueString": "Patient/p1" }),
            ]),
            patient_not_on_this_server.clone(),
        ),
    ]);
    for reference in [
        "Encounter/e1",
        "https://elsewhere.example.com/Patient/p1",
        "https://dev1.example.com.elsewhere.example/Patient/p1",
        "Patient/p1/_history/2",
        "Patient/",
        "urn:uuid:d12004a7-5ed5-41ab-a8f2-0de5f0c98847",
    ] {
        refused.push((
            parameters(&[app_id(KNOWN_APP_ID), patient(reference)]),
            patient_not_on_this_server.clone(),
        ));
    }
    refused.push((
        parameters(&[
            app_id(KNOWN_APP_ID),
            json!({ "name": "patient", "valueReference": { "reference": "Patient/p1", "type": "Group" } }),
        ]),
        patient_not_on_this_server,
    ));

    for (body, outcome) in refused {
        assert_eq!(
            set_context(&router, &body, LAUNCH_SCOPE).await,
            (StatusCode::BAD_REQUEST, outcome),
            "{body}"
        );
    }

    let (status, answered) = set_context(
        &router,
        &json!({ "resourceType": "Patient", "id": "p1" }),
        LAUNCH_SCOPE,
    )
    .await;
    assert_eq!(
        (status, answered),
        (
            StatusCode::BAD_REQUEST,
            refusal(
                "structure",
                "The body must be a FHIR `Parameters` resource."
            )
        )
    );

    assert_eq!(minter.asked(), [], "no launch was asked for");
}

/// A caller whose token doesn't cover `wildflower/launch`, even one holding
/// every `wildflower/` resource scope, is `403`d naming only that scope,
/// whatever the `appID`, and no launch is asked for.
#[tokio::test]
async fn a_caller_without_the_launch_scope_learns_nothing() {
    let minter = Arc::new(RecordingAppLaunchMinter::default());
    let (router, _db) = build_router(minter.clone());

    for body in [
        parameters(&[app_id(KNOWN_APP_ID)]),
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
    assert_eq!(minter.asked(), [], "no launch was asked for");
}

/// The CapabilityStatement lists `$set-context` among the system-level
/// operations, citing HALO's definition, beside HFS's own.
#[tokio::test]
async fn the_capability_statement_lists_set_context() {
    let (router, _db) = build_router(Arc::new(RecordingAppLaunchMinter::default()));
    let request = Request::builder()
        .uri("/metadata")
        .header("accept", "application/fhir+json")
        .body(Body::empty())
        .expect("build request");

    let (status, statement) = send(&router, request, "").await;

    assert_eq!(status, StatusCode::OK);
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
