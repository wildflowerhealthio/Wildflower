//! A standing grant and the patient it is for. A grant holds one set of
//! scopes, for whichever patient its latest approval named: what the Owner
//! approved for one patient is what the app holds for the next. So an
//! approval naming another patient is told what the app already holds, and
//! says it was shown it:
//!
//! - the consent read carries the grant's `patient/` scopes and who they
//!   reach (`standingPatientAccess`);
//! - approving for a patient they don't reach yet takes
//!   `acknowledgedPatientChange`, and is refused without it, writing
//!   nothing;
//! - approving again for the same patient, or for no patient, takes no
//!   acknowledgement;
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
        &["patient/*.cruds", "openid", "offline_access"],
    );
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

/// The Owner's approval of `request_id`: `approved_scopes` for `patient`,
/// with or without the patient change acknowledged.
async fn approve(
    g: &AuthorizationServer,
    owner_token: &str,
    request_id: &str,
    approved_scopes: &[&str],
    patient: Option<&str>,
    acknowledged_patient_change: bool,
) -> axum::response::Response {
    approve_oauth_consent(
        g,
        owner_token,
        request_id,
        serde_json::json!({
            "approvedScopes": approved_scopes,
            "patient": patient,
            "acknowledgedRegistrationChange": false,
            "acknowledgedPatientChange": acknowledged_patient_change,
        })
        .to_string(),
    )
    .await
}

/// Park a request for `scope_query` and approve all of `approved_scopes` for
/// `patient`, acknowledged; the app's callback carrying the code.
async fn park_and_approve(
    g: &AuthorizationServer,
    owner_token: &str,
    db: &TestDb,
    scope_query: &str,
    approved_scopes: &[&str],
    patient: Option<&str>,
) -> String {
    let request_id = park_request(g, db, scope_query).await;
    let res = approve(g, owner_token, &request_id, approved_scopes, patient, true).await;
    assert_eq!(res.status(), StatusCode::OK);
    body_json(res.into_body()).await["redirect"]
        .as_str()
        .expect("the app's callback")
        .to_owned()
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

/// Approving again for the grant's own patient takes no acknowledgement,
/// and the app's next request the grant covers is issued its code without
/// asking, for that patient.
#[tokio::test]
async fn approving_again_for_the_same_patient_needs_no_acknowledgement() {
    let (g, owner_token, db) = spin_up();
    seed_app(&db);
    park_and_approve(
        &g,
        &owner_token,
        &db,
        "patient%2F*.cruds",
        &["patient/*.cruds"],
        Some("ada"),
    )
    .await;

    // `openid` is new to the grant, so the request reaches the Owner.
    let request_id = park_request(&g, &db, "patient%2F*.cruds%20openid").await;
    let consent = get_oauth_consent(&g, &owner_token, &request_id).await;
    assert_eq!(
        consent["standingPatientAccess"],
        serde_json::json!({ "patients": ["ada"], "scopes": ["patient/*.cruds"] })
    );
    let res = approve(
        &g,
        &owner_token,
        &request_id,
        &["patient/*.cruds", "openid"],
        Some("ada"),
        false,
    )
    .await;
    assert_eq!(res.status(), StatusCode::OK);

    let res = get_authorize(
        &g.router,
        &db.paired_browser_token,
        &authorize_query(APP, "patient%2F*.cruds"),
    )
    .await;
    assert_eq!(res.status(), StatusCode::FOUND);
    let token = redeem(&g, &location_of(&res)).await;
    assert_eq!(token["patient"], "ada");
    assert_eq!(token["scope"], "patient/*.cruds");
}

/// Approving for a patient the grant's `patient/` scopes don't reach yet,
/// without the acknowledgement, is a `409` that writes nothing: the grant
/// keeps its patient and scopes, and the request stays pending.
#[tokio::test]
async fn approving_for_another_patient_unacknowledged_is_refused() {
    let (g, owner_token, db) = spin_up();
    seed_app(&db);
    park_and_approve(
        &g,
        &owner_token,
        &db,
        "patient%2F*.cruds",
        &["patient/*.cruds"],
        Some("ada"),
    )
    .await;
    let grant_before = standing_grant(&g, &owner_token).await;

    let request_id = park_request(&g, &db, "patient%2FObservation.r%20openid").await;
    let res = approve(
        &g,
        &owner_token,
        &request_id,
        &["patient/Observation.r"],
        Some("grace"),
        false,
    )
    .await;
    assert_eq!(res.status(), StatusCode::CONFLICT);
    assert_eq!(
        body_json(res.into_body()).await,
        serde_json::json!({ "error": "PatientChangeNotAcknowledged", "id": request_id })
    );
    assert_eq!(standing_grant(&g, &owner_token).await, grant_before);

    // Still pending: the same approval, acknowledged, goes through.
    let res = approve(
        &g,
        &owner_token,
        &request_id,
        &["patient/Observation.r"],
        Some("grace"),
        true,
    )
    .await;
    assert_eq!(res.status(), StatusCode::OK);
}

/// The consent read says what the app already holds and for whom; an
/// acknowledged approval for another patient moves the grant, whole, to that
/// patient, and the app's next request the grant covers is issued its code
/// without asking, for the patient just named.
#[tokio::test]
async fn an_acknowledged_approval_for_another_patient_brings_them_what_the_grant_holds() {
    let (g, owner_token, db) = spin_up();
    seed_app(&db);
    park_and_approve(
        &g,
        &owner_token,
        &db,
        "patient%2F*.cruds",
        &["patient/*.cruds"],
        Some("ada"),
    )
    .await;

    let request_id = park_request(&g, &db, "patient%2FObservation.r%20openid").await;
    let consent = get_oauth_consent(&g, &owner_token, &request_id).await;
    assert_eq!(
        consent["standingPatientAccess"],
        serde_json::json!({ "patients": ["ada"], "scopes": ["patient/*.cruds"] })
    );
    let res = approve(
        &g,
        &owner_token,
        &request_id,
        &["patient/Observation.r"],
        Some("grace"),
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
    assert_eq!(grant["patient"], "grace");
    assert_eq!(grant["scopes"], serde_json::json!(["patient/*.cruds"]));

    let res = get_authorize(
        &g.router,
        &db.paired_browser_token,
        &authorize_query(APP, "patient%2F*.cruds"),
    )
    .await;
    assert_eq!(res.status(), StatusCode::FOUND);
    let token = redeem(&g, &location_of(&res)).await;
    assert_eq!(token["patient"], "grace");
    assert_eq!(token["scope"], "patient/*.cruds");
}

/// An approval naming no patient brings the grant's `patient/` scopes to
/// nobody, so it takes no acknowledgement; the grant is then for no patient,
/// and the next approval naming one is told so and takes it.
#[tokio::test]
async fn an_approval_naming_no_patient_needs_no_acknowledgement() {
    let (g, owner_token, db) = spin_up();
    seed_app(&db);
    park_and_approve(
        &g,
        &owner_token,
        &db,
        "patient%2F*.cruds",
        &["patient/*.cruds"],
        Some("ada"),
    )
    .await;

    let request_id = park_request(&g, &db, "openid").await;
    let res = approve(&g, &owner_token, &request_id, &["openid"], None, false).await;
    assert_eq!(res.status(), StatusCode::OK);
    let grant = standing_grant(&g, &owner_token).await;
    assert_eq!(grant["patient"], Value::Null);
    assert_eq!(
        grant["scopes"],
        serde_json::json!(["patient/*.cruds", "openid"])
    );

    let request_id = park_request(&g, &db, "patient%2F*.cruds%20offline_access").await;
    let consent = get_oauth_consent(&g, &owner_token, &request_id).await;
    assert_eq!(
        consent["standingPatientAccess"],
        serde_json::json!({ "patients": [], "scopes": ["patient/*.cruds"] })
    );
    let res = approve(
        &g,
        &owner_token,
        &request_id,
        &["patient/*.cruds", "offline_access"],
        Some("grace"),
        false,
    )
    .await;
    assert_eq!(res.status(), StatusCode::CONFLICT);
}

/// An app with no standing grant, or one holding no `patient/` scope, has
/// nothing to bring to a patient: the consent read carries no standing
/// patient access, and a first approval naming a patient takes no
/// acknowledgement.
#[tokio::test]
async fn a_grant_holding_no_patient_scope_asks_for_no_acknowledgement() {
    let (g, owner_token, db) = spin_up();
    seed_app(&db);
    let request_id = park_request(&g, &db, "openid").await;
    let consent = get_oauth_consent(&g, &owner_token, &request_id).await;
    assert_eq!(consent["standingPatientAccess"], Value::Null);
    let res = approve(&g, &owner_token, &request_id, &["openid"], None, false).await;
    assert_eq!(res.status(), StatusCode::OK);

    let request_id = park_request(&g, &db, "patient%2FObservation.r").await;
    let consent = get_oauth_consent(&g, &owner_token, &request_id).await;
    assert_eq!(consent["standingPatientAccess"], Value::Null);
    let res = approve(
        &g,
        &owner_token,
        &request_id,
        &["patient/Observation.r"],
        Some("grace"),
        false,
    )
    .await;
    assert_eq!(res.status(), StatusCode::OK);
}

/// A refresh token keeps the patient and scopes it was issued with: the one
/// an approval for the first patient earned still refreshes for that patient
/// after the grant has moved to another.
#[tokio::test]
async fn an_earlier_refresh_token_keeps_its_patient_after_the_grant_moves() {
    let (g, owner_token, db) = spin_up();
    seed_app(&db);
    let callback = park_and_approve(
        &g,
        &owner_token,
        &db,
        "patient%2F*.cruds%20offline_access",
        &["patient/*.cruds", "offline_access"],
        Some("ada"),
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
    )
    .await;
    assert_eq!(standing_grant(&g, &owner_token).await["patient"], "grace");

    let refreshed = token_response(
        &g,
        format!("grant_type=refresh_token&client_id={APP}&refresh_token={refresh_token}"),
    )
    .await;
    assert_eq!(refreshed["patient"], "ada");
    assert_eq!(refreshed["scope"], "patient/*.cruds offline_access");
}
