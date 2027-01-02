//! A standing grant and the patients it is for. A grant holds one set of
//! scopes and one limit, who its `patient/` scopes may reach: anyone, or the
//! patients the Owner has approved. A launch names the patient, and a token
//! carries that one or, when the launch names nobody, the one named in the
//! approval; never one read from the grant. So:
//!
//! - a request for a `patient/` scope skips the Owner only when its launch
//!   names a patient in the limit; a request with none isn't held to it;
//! - an approval adds to the limit and the scopes, and removes nobody;
//! - the consent read carries the patient the launch names
//!   (`launchBoundPatient`), whom an approval must name;
//! - the consent read carries the grant's FHIR scopes and its limit
//!   (`standingPatientAccess`), and an approval that gives somebody access
//!   beyond what it names takes `acknowledgedPatientAccessWidening`, and is
//!   refused without it, writing nothing;
//! - the refresh tokens an earlier approval earned keep the patient and
//!   scopes they were issued with.

use crate::common::*;

/// The app every test here approves, allowed what the tests ask for.
const APP: &str = "test-app";

/// Register [`APP`] at the shared `https://app.example/cb` redirect.
fn seed_app(db: &TestDb) {
    seed_client_with_redirect(
        db,
        APP,
        "https://app.example/cb",
        &[
            "patient/*.cruds",
            "system/*.rs",
            "launch/patient",
            "openid",
            "offline_access",
        ],
    );
}

/// The limit admitting `ids` and nobody else, as the wire carries it.
fn patients(ids: &[&str]) -> Value {
    serde_json::json!({ "kind": "patients", "ids": ids })
}

/// The limit admitting anyone, as the wire carries it.
fn anyone() -> Value {
    serde_json::json!({ "kind": "anyone" })
}

/// `/oauth/authorize` for `scope_query` from the paired browser, which the
/// server parks for the Owner: the pending request's id.
async fn park_request(g: &AuthorizationServer, db: &TestDb, scope_query: &str) -> String {
    let res = get_authorize(
        &g.router,
        &db.paired_browser_token,
        &authorize_query(APP, scope_query),
    )
    .await;
    parked_request_id(&res)
}

/// `/oauth/authorize` for `scope_query` from the paired browser, [`APP`]
/// launched for `patient`.
async fn authorize_launched_for(
    g: &AuthorizationServer,
    db: &TestDb,
    scope_query: &str,
    patient: &str,
) -> axum::response::Response {
    let nonce = format!("launch-{}", uuid::Uuid::new_v4());
    store_handle(db)
        .write(|tx| {
            tx.insert_launch_context(&LaunchContext::for_client(
                nonce.clone(),
                APP,
                Some(patient.to_owned()),
                Utc::now(),
            ))
        })
        .expect("plant a launch");
    get_authorize(
        &g.router,
        &db.paired_browser_token,
        &format!("{}&launch={nonce}", authorize_query(APP, scope_query)),
    )
    .await
}

/// Assert that [`APP`], launched for `patient` and asking for `scope_query`,
/// is issued its code without the Owner, for that patient.
async fn assert_launch_is_covered(
    g: &AuthorizationServer,
    db: &TestDb,
    scope_query: &str,
    patient: &str,
) {
    let res = authorize_launched_for(g, db, scope_query, patient).await;
    assert_eq!(res.status(), StatusCode::FOUND);
    let token = redeem(g, &location_of(&res)).await;
    assert_eq!(token["patient"], patient);
}

/// The Owner's approval of `request_id`: `approved_scopes` under
/// `patient_limit`, its token for `patient`, with or without the widening
/// acknowledged.
async fn approve(
    g: &AuthorizationServer,
    owner_token: &str,
    request_id: &str,
    approved_scopes: &[&str],
    patient: Option<&str>,
    patient_limit: Value,
    acknowledged_patient_access_widening: bool,
) -> axum::response::Response {
    approve_oauth_consent(
        g,
        owner_token,
        request_id,
        serde_json::json!({
            "approvedScopes": approved_scopes,
            "patient": patient,
            "patientLimit": patient_limit,
            "acknowledgedRegistrationChange": false,
            "acknowledgedPatientAccessWidening": acknowledged_patient_access_widening,
        })
        .to_string(),
    )
    .await
}

/// Park a request for `scope_query` and approve `approved_scopes` under
/// `patient_limit`, its token for `patient`, acknowledged; the app's callback
/// carrying the code.
async fn park_and_approve(
    g: &AuthorizationServer,
    owner_token: &str,
    db: &TestDb,
    scope_query: &str,
    approved_scopes: &[&str],
    patient: Option<&str>,
    patient_limit: Value,
) -> String {
    let request_id = park_request(g, db, scope_query).await;
    let res = approve(
        g,
        owner_token,
        &request_id,
        approved_scopes,
        patient,
        patient_limit,
        true,
    )
    .await;
    assert_eq!(res.status(), StatusCode::OK);
    body_json(res.into_body()).await["redirect"]
        .as_str()
        .expect("the app's callback")
        .to_owned()
}

/// [`park_and_approve`] for everything about `ada` alone: the grant most
/// tests here start from.
async fn approve_everything_for_ada(g: &AuthorizationServer, owner_token: &str, db: &TestDb) {
    park_and_approve(
        g,
        owner_token,
        db,
        "patient%2F*.cruds",
        &["patient/*.cruds"],
        Some("ada"),
        patients(&["ada"]),
    )
    .await;
}

/// `POST /oauth/token` with the form `body`, as JSON.
async fn token_response(g: &AuthorizationServer, body: String) -> Value {
    let res = g
        .router
        .clone()
        .oneshot(build_request(
            Request::post("/oauth/token")
                .header("content-type", "application/x-www-form-urlencoded"),
            Body::from(body),
        ))
        .await
        .expect("oneshot");
    assert_eq!(res.status(), StatusCode::OK);
    body_json(res.into_body()).await
}

/// Redeem the code the app's `callback` carries: the token response.
async fn redeem(g: &AuthorizationServer, callback: &str) -> Value {
    let code = Url::parse(callback)
        .expect("the app's callback")
        .query_pairs()
        .find(|(name, _)| name == "code")
        .map(|(_, code)| code.into_owned())
        .expect("a code");
    token_response(
        g,
        format!(
            "grant_type=authorization_code&client_id={APP}&code={code}&\
             code_verifier={CODE_VERIFIER}&redirect_uri=https%3A%2F%2Fapp.example%2Fcb"
        ),
    )
    .await
}

/// [`APP`]'s standing grant, as the Owner's grant list shows it.
async fn standing_grant(g: &AuthorizationServer, owner_token: &str) -> Value {
    let res = g
        .router
        .clone()
        .oneshot(owner_grants_probe(owner_token))
        .await
        .expect("oneshot");
    assert_eq!(res.status(), StatusCode::OK);
    body_json(res.into_body()).await[0].clone()
}

/// Approving again for a patient the limit holds already takes no
/// acknowledgement, and a launch for them that the grant covers is issued
/// its code without asking.
#[tokio::test]
async fn approving_again_for_the_same_patient_needs_no_acknowledgement() {
    let (g, owner_token, db) = spin_up();
    seed_app(&db);
    approve_everything_for_ada(&g, &owner_token, &db).await;

    // `openid` is new to the grant, so the request reaches the Owner.
    let request_id = park_request(&g, &db, "patient%2F*.cruds%20openid").await;
    let consent = get_oauth_consent(&g, &owner_token, &request_id).await;
    assert_eq!(
        consent["standingPatientAccess"],
        serde_json::json!({ "patientLimit": patients(&["ada"]), "scopes": ["patient/*.cruds"] })
    );
    let res = approve(
        &g,
        &owner_token,
        &request_id,
        &["patient/*.cruds", "openid"],
        Some("ada"),
        patients(&["ada"]),
        false,
    )
    .await;
    assert_eq!(res.status(), StatusCode::OK);
    assert_launch_is_covered(&g, &db, "patient%2F*.cruds", "ada").await;
}

/// Approving for a patient the grant's `patient/` scopes don't reach yet,
/// without the acknowledgement, is a `409` that writes nothing: the grant
/// keeps its limit and scopes, and the request stays pending.
#[tokio::test]
async fn approving_for_another_patient_unacknowledged_is_refused() {
    let (g, owner_token, db) = spin_up();
    seed_app(&db);
    approve_everything_for_ada(&g, &owner_token, &db).await;
    let grant_before = standing_grant(&g, &owner_token).await;

    let request_id = park_request(&g, &db, "patient%2FObservation.r").await;
    for widening_limit in [patients(&["grace"]), anyone()] {
        let res = approve(
            &g,
            &owner_token,
            &request_id,
            &["patient/Observation.r"],
            Some("grace"),
            widening_limit,
            false,
        )
        .await;
        assert_eq!(res.status(), StatusCode::CONFLICT);
        assert_eq!(
            body_json(res.into_body()).await,
            serde_json::json!({ "error": "PatientAccessWideningNotAcknowledged", "id": request_id })
        );
    }
    assert_eq!(standing_grant(&g, &owner_token).await, grant_before);

    // Still pending: the same approval, acknowledged, goes through.
    let res = approve(
        &g,
        &owner_token,
        &request_id,
        &["patient/Observation.r"],
        Some("grace"),
        patients(&["grace"]),
        true,
    )
    .await;
    assert_eq!(res.status(), StatusCode::OK);
}

/// A launch for a patient outside the limit asks the Owner. Once approved,
/// with what the grant already holds acknowledged, the limit holds both: a
/// launch for either is issued its code without asking, for its own patient
/// and with every scope the grant holds, and one for anybody else still asks.
#[tokio::test]
async fn an_acknowledged_approval_for_another_patient_adds_them_to_the_limit() {
    let (g, owner_token, db) = spin_up();
    seed_app(&db);
    approve_everything_for_ada(&g, &owner_token, &db).await;

    let request_id = parked_request_id(
        &authorize_launched_for(&g, &db, "patient%2FObservation.r", "grace").await,
    );
    let res = approve(
        &g,
        &owner_token,
        &request_id,
        &["patient/Observation.r"],
        Some("grace"),
        patients(&["grace"]),
        true,
    )
    .await;
    assert_eq!(res.status(), StatusCode::OK);
    let token = redeem(
        &g,
        body_json(res.into_body()).await["redirect"]
            .as_str()
            .expect("the app's callback"),
    )
    .await;
    assert_eq!(token["patient"], "grace");
    assert_eq!(
        token["scope"], "patient/Observation.r",
        "this approval's code carries what was ticked"
    );

    let grant = standing_grant(&g, &owner_token).await;
    assert_eq!(grant["patientLimit"], patients(&["ada", "grace"]));
    assert_eq!(grant["scopes"], serde_json::json!(["patient/*.cruds"]));

    for patient in ["ada", "grace"] {
        assert_launch_is_covered(&g, &db, "patient%2F*.cruds", patient).await;
    }
    // `parked_request_id` fails on a callback carrying a code.
    parked_request_id(&authorize_launched_for(&g, &db, "patient%2F*.cruds", "alan").await);
}

/// A limit of anyone covers a launch for a patient no approval named.
#[tokio::test]
async fn a_limit_of_anyone_covers_a_launch_for_anybody() {
    let (g, owner_token, db) = spin_up();
    seed_app(&db);
    park_and_approve(
        &g,
        &owner_token,
        &db,
        "patient%2F*.cruds",
        &["patient/*.cruds"],
        Some("ada"),
        anyone(),
    )
    .await;
    assert_eq!(
        standing_grant(&g, &owner_token).await["patientLimit"],
        anyone()
    );
    assert_launch_is_covered(&g, &db, "patient%2F*.cruds", "grace").await;

    let request_id = park_request(&g, &db, "patient%2F*.cruds%20openid").await;
    assert_eq!(
        get_oauth_consent(&g, &owner_token, &request_id).await["standingPatientAccess"],
        serde_json::json!({ "patientLimit": anyone(), "scopes": ["patient/*.cruds"] })
    );
}

/// A `patient/` scope the grant doesn't hold applies to everyone in its limit,
/// so adding one while approving for one of them takes the acknowledgement,
/// though that patient was approved before. The limit keeps everybody.
#[tokio::test]
async fn adding_a_patient_scope_for_one_of_several_patients_takes_the_acknowledgement() {
    let (g, owner_token, db) = spin_up();
    seed_app(&db);
    park_and_approve(
        &g,
        &owner_token,
        &db,
        "patient%2FObservation.r",
        &["patient/Observation.r"],
        Some("ada"),
        patients(&["ada", "grace"]),
    )
    .await;

    let request_id = park_request(&g, &db, "patient%2FCondition.r").await;
    let approve_for_ada = |acknowledged| {
        approve(
            &g,
            &owner_token,
            &request_id,
            &["patient/Condition.r"],
            Some("ada"),
            patients(&["ada"]),
            acknowledged,
        )
    };
    let res = approve_for_ada(false).await;
    assert_eq!(res.status(), StatusCode::CONFLICT);
    assert_eq!(
        body_json(res.into_body()).await["error"],
        "PatientAccessWideningNotAcknowledged"
    );
    assert_eq!(approve_for_ada(true).await.status(), StatusCode::OK);

    let grant = standing_grant(&g, &owner_token).await;
    assert_eq!(grant["patientLimit"], patients(&["ada", "grace"]));
    assert_launch_is_covered(
        &g,
        &db,
        "patient%2FObservation.r%20patient%2FCondition.r",
        "grace",
    )
    .await;
}

/// A covered request for a `patient/` scope whose launch names nobody asks
/// the Owner, who names whom it is for. The launcher's sign-in, which asks
/// for `launch/patient` with `system/` scopes and is launched by nothing,
/// is issued its code without asking, for no patient though the grant's
/// limit holds one.
#[tokio::test]
async fn only_a_patient_scope_asks_who_an_unlaunched_sign_in_is_for() {
    let (g, owner_token, db) = spin_up();
    seed_app(&db);
    let signed_in_for = park_and_approve(
        &g,
        &owner_token,
        &db,
        "patient%2F*.cruds%20system%2F*.rs%20launch%2Fpatient",
        &["patient/*.cruds", "system/*.rs", "launch/patient"],
        Some("ada"),
        patients(&["ada"]),
    )
    .await;
    assert_eq!(redeem(&g, &signed_in_for).await["patient"], "ada");

    park_request(&g, &db, "patient%2F*.cruds%20launch%2Fpatient").await;

    let res = get_authorize(
        &g.router,
        &db.paired_browser_token,
        &authorize_query(APP, "system%2F*.rs%20launch%2Fpatient"),
    )
    .await;
    assert_eq!(res.status(), StatusCode::FOUND);
    let token = redeem(&g, &location_of(&res)).await;
    assert_eq!(token.get("patient"), None, "{token}");
}

/// An approval of a `patient/` scope that names no patient for its token, or
/// one outside the limit it approves, is a `409` saying so, and writes
/// nothing.
#[tokio::test]
async fn an_approval_whose_patients_do_not_hold_together_is_refused() {
    let (g, owner_token, db) = spin_up();
    seed_app(&db);
    let request_id = park_request(&g, &db, "patient%2FObservation.r").await;
    let not_named = serde_json::json!({ "error": "PatientNotNamed", "patientScopes": ["patient/Observation.r"] });
    for (patient, patient_limit, refusal) in [
        (None, patients(&[]), not_named.clone()),
        // An empty id names nobody.
        (Some(""), patients(&[""]), not_named.clone()),
        (None, anyone(), not_named),
        (
            Some("ada"),
            patients(&["grace"]),
            serde_json::json!({ "error": "PatientOutsideApprovedLimit", "patient": "ada" }),
        ),
    ] {
        let res = approve(
            &g,
            &owner_token,
            &request_id,
            &["patient/Observation.r"],
            patient,
            patient_limit,
            true,
        )
        .await;
        assert_eq!(res.status(), StatusCode::CONFLICT);
        assert_eq!(body_json(res.into_body()).await, refusal);
    }
    assert_eq!(standing_grant(&g, &owner_token).await, Value::Null);
}

/// The consent read names the patient a launch names, and nobody for a
/// request no launch names. An approval naming anybody else is a `409`, and
/// writes nothing.
#[tokio::test]
async fn the_consent_read_names_the_launch_s_patient_whom_an_approval_must_name() {
    let (g, owner_token, db) = spin_up();
    seed_app(&db);
    let unlaunched = park_request(&g, &db, "patient%2FObservation.r").await;
    assert_eq!(
        get_oauth_consent(&g, &owner_token, &unlaunched)
            .await
            .get("launchBoundPatient"),
        Some(&Value::Null)
    );

    let launched = parked_request_id(
        &authorize_launched_for(&g, &db, "patient%2FObservation.r", "grace").await,
    );
    assert_eq!(
        get_oauth_consent(&g, &owner_token, &launched).await["launchBoundPatient"],
        "grace"
    );
    let res = approve(
        &g,
        &owner_token,
        &launched,
        &["patient/Observation.r"],
        Some("ada"),
        patients(&["ada"]),
        true,
    )
    .await;
    assert_eq!(res.status(), StatusCode::CONFLICT);
    assert_eq!(
        body_json(res.into_body()).await,
        serde_json::json!({ "error": "LaunchPatientMismatch", "id": launched })
    );
    assert_eq!(standing_grant(&g, &owner_token).await, Value::Null);
}

/// A launch `$set-context` mints for a patient, through the minter it mints
/// with, binds that patient: the consent read names them, an approval naming
/// anybody else is refused, and the approval naming them is issued a token
/// that carries them.
#[tokio::test]
async fn a_launch_minted_for_a_patient_is_approved_for_them_alone() {
    let (g, owner_token, db) = spin_up();
    seed_app(&db);
    store_handle(&db)
        .write(|tx| {
            let app = tx.client_by_id(APP)?.expect("the app is registered");
            tx.delete_client(APP)?;
            tx.insert_client(&Client {
                software_id: Some("catalog-entry".to_owned()),
                ..app
            })
        })
        .expect("give the app its catalog id");
    let launch = g
        .launch_context_minter
        .mint_for_software_id("catalog-entry", Some("ada"))
        .expect("store")
        .expect("one client has the catalog id");

    let request_id = parked_request_id(
        &get_authorize(
            &g.router,
            &db.paired_browser_token,
            &format!(
                "{}&launch={launch}",
                authorize_query(APP, "patient%2FObservation.r")
            ),
        )
        .await,
    );
    assert_eq!(
        get_oauth_consent(&g, &owner_token, &request_id).await["launchBoundPatient"],
        "ada"
    );
    let for_grace = approve(
        &g,
        &owner_token,
        &request_id,
        &["patient/Observation.r"],
        Some("grace"),
        patients(&["grace"]),
        true,
    )
    .await;
    assert_eq!(
        (for_grace.status(), body_json(for_grace.into_body()).await),
        (
            StatusCode::CONFLICT,
            serde_json::json!({ "error": "LaunchPatientMismatch", "id": request_id })
        )
    );

    let for_ada = approve(
        &g,
        &owner_token,
        &request_id,
        &["patient/Observation.r"],
        Some("ada"),
        patients(&["ada"]),
        true,
    )
    .await;
    assert_eq!(for_ada.status(), StatusCode::OK);
    let callback = body_json(for_ada.into_body()).await["redirect"]
        .as_str()
        .expect("the app's callback")
        .to_owned();
    assert_eq!(redeem(&g, &callback).await["patient"], "ada");
}

/// An app with no standing grant has no standing patient access to show, and
/// one whose grant holds no `patient/` scope and admits nobody has none to
/// bring to a patient: a first approval naming one takes no acknowledgement.
#[tokio::test]
async fn a_grant_holding_no_patient_scope_asks_for_no_acknowledgement() {
    let (g, owner_token, db) = spin_up();
    seed_app(&db);
    let request_id = park_request(&g, &db, "openid%20system%2FObservation.rs").await;
    let consent = get_oauth_consent(&g, &owner_token, &request_id).await;
    assert_eq!(consent["standingPatientAccess"], Value::Null);
    let res = approve(
        &g,
        &owner_token,
        &request_id,
        &["openid", "system/Observation.rs"],
        None,
        patients(&[]),
        false,
    )
    .await;
    assert_eq!(res.status(), StatusCode::OK);

    let request_id = park_request(&g, &db, "patient%2FObservation.r").await;
    let consent = get_oauth_consent(&g, &owner_token, &request_id).await;
    assert_eq!(
        consent["standingPatientAccess"],
        serde_json::json!({ "patientLimit": patients(&[]), "scopes": ["system/Observation.rs"] })
    );
    let res = approve(
        &g,
        &owner_token,
        &request_id,
        &["patient/Observation.r"],
        Some("grace"),
        patients(&["grace"]),
        false,
    )
    .await;
    assert_eq!(res.status(), StatusCode::OK);
}

/// A refresh token keeps the patient and scopes it was issued with: the one
/// an approval for the first patient earned still refreshes for that patient
/// after another is approved.
#[tokio::test]
async fn an_earlier_refresh_token_keeps_its_patient_after_another_is_approved() {
    let (g, owner_token, db) = spin_up();
    seed_app(&db);
    let callback = park_and_approve(
        &g,
        &owner_token,
        &db,
        "patient%2F*.cruds%20offline_access",
        &["patient/*.cruds", "offline_access"],
        Some("ada"),
        patients(&["ada"]),
    )
    .await;
    let for_ada = redeem(&g, &callback).await;
    assert_eq!(for_ada["patient"], "ada");
    let refresh_token = for_ada["refresh_token"]
        .as_str()
        .expect("offline_access earns a refresh token");

    park_and_approve(
        &g,
        &owner_token,
        &db,
        "patient%2FObservation.r%20openid",
        &["patient/Observation.r"],
        Some("grace"),
        patients(&["grace"]),
    )
    .await;

    let refreshed = token_response(
        &g,
        format!("grant_type=refresh_token&client_id={APP}&refresh_token={refresh_token}"),
    )
    .await;
    assert_eq!(refreshed["patient"], "ada");
    assert_eq!(refreshed["scope"], "patient/*.cruds offline_access");
}
