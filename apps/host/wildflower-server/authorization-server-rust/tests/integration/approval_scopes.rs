//! The approval scopes: who may approve a request besides the Owner.
//!
//! The Owner can approve anything. A paired browser, whose browser session
//! holds less than the Owner's, may approve a code-flow or device-flow request
//! too, but only if it could create everything the approval creates. Those
//! are the request's approval scopes:
//!
//! - `wildflower/AuthorizationRequest.u`, because every approval decides a
//!   request.
//! - `wildflower/Grant.c`, because a code or device approval records a
//!   standing grant.
//! - Both `wildflower/Client.c` and `wildflower/Client.u` for a code approval
//!   for a client trusted on first use, because it creates or widens the
//!   client's registration. It takes both whatever the row looks like when the
//!   approval lands, so an approval never turns on whether the row exists yet.
//! - The resource scopes a code-flow request asks for, because the approval
//!   approves the request as asked and the approver must hold what it passes
//!   on.
//!
//! A refused approval is a `403 InsufficientScope` naming what it lacks, and
//! the request stays pending for the Owner. The same list shows in three
//! places, from one function, so they never disagree: the approve call refuses
//! on it, the consent read reports it as `missingApprovalScopes`, and
//! `/oauth/authorize` sends the browser to the consent card only when it lacks
//! none, and to the wait page otherwise. The Owner's scopes cover every one.

use crate::common::*;

/// The scopes the test client asks for.
const REQUESTED_SCOPES: &str = "patient%2FObservation.rs%20openid";

/// The scopes a paired browser holding every approval scope of the test
/// client's request holds: it reads and decides requests, creates grants,
/// creates and updates clients, and holds the resource scope the client asks
/// for.
const APPROVER_SCOPES: &[&str] = &[
    "wildflower/AuthorizationRequest.r",
    "wildflower/AuthorizationRequest.u",
    "wildflower/Grant.c",
    "wildflower/Client.c",
    "wildflower/Client.u",
    "patient/Observation.rs",
];

/// An approval of what [`REQUESTED_SCOPES`] asks, acknowledging any
/// registration warning.
const APPROVE_REQUESTED: &str = r#"{"approvedScopes":["patient/Observation.rs","openid"],"patient":"ada","patientLimit":{"kind":"patients","ids":["ada"]},"acknowledgedRegistrationChange":true,"acknowledgedPatientAccessWidening":false}"#;

/// The token of a signed-in browser whose session holds `scopes` rather than
/// the Owner's: a paired browser, as far as the gates can tell.
async fn approved_browser_token(g: &AuthorizationServer, db: &TestDb, scopes: &[&str]) -> String {
    let same_device_session_token = signed_in_same_device_session_token(g).await;
    let sid = decode_jwt_payload(&same_device_session_token)["sid"]
        .as_str()
        .expect("a browser session's token names its sid")
        .to_owned();
    mint_browser_session_token(db, &sid, scopes)
}

/// [`APPROVER_SCOPES`] but `lacking`.
fn approver_scopes_without(lacking: &str) -> Vec<&'static str> {
    APPROVER_SCOPES
        .iter()
        .copied()
        .filter(|scope| *scope != lacking)
        .collect()
}

/// A request from `test-app` for [`REQUESTED_SCOPES`], parked for the Owner.
async fn parked_request(g: &AuthorizationServer, db: &TestDb) -> String {
    parked_request_id(
        &get_authorize(
            &g.router,
            &db.paired_browser_token,
            &authorize_query("test-app", REQUESTED_SCOPES),
        )
        .await,
    )
}

/// The wait page's status poll for `request_id`.
async fn request_status(g: &AuthorizationServer, db: &TestDb, request_id: &str) -> Value {
    let res = get_authorization_status(&g.router, &db.paired_browser_token, request_id).await;
    assert_eq!(res.status(), StatusCode::OK);
    body_json(res.into_body()).await["status"].clone()
}

/// Assert `res` is the `403 InsufficientScope` naming exactly `missing_scopes`.
async fn assert_refused_for_lacking(res: axum::response::Response, missing_scopes: &[&str]) {
    assert_eq!(res.status(), StatusCode::FORBIDDEN);
    let body = body_json(res.into_body()).await;
    assert_eq!(body["error"], "InsufficientScope");
    assert_eq!(body["missingScopes"], serde_json::json!(missing_scopes));
}

/// A paired browser holding every approval scope approves like the Owner: the
/// consent read lacks nothing, and the approval lands.
#[tokio::test]
async fn an_approved_browser_approves_a_registered_app_within_its_own_scopes() {
    let (g, _owner_token, db) = spin_up();
    seed_client_with_redirect(
        &db,
        "test-app",
        "https://app.example/cb",
        &["patient/Observation.rs", "openid"],
    );
    let approver = approved_browser_token(&g, &db, APPROVER_SCOPES).await;
    let request_id = parked_request(&g, &db).await;

    let consent = get_oauth_consent(&g, &approver, &request_id).await;
    assert_eq!(consent["missingApprovalScopes"], serde_json::json!([]));
    let res = approve_oauth_consent(&g, &approver, &request_id, APPROVE_REQUESTED.to_owned()).await;
    assert_eq!(res.status(), StatusCode::OK);
    assert_eq!(body_json(res.into_body()).await["status"], "approved");
}

/// Registering a new app takes both client scopes: `wildflower/Client.c`
/// alone is refused, and the refused approval registers nothing. A browser
/// holding both then approves the same request.
#[tokio::test]
async fn an_approved_browser_without_client_update_cannot_register_a_new_app() {
    let (g, _owner_token, db) = spin_up();
    // `test-app` is registered nowhere: the request is `new`.
    let approver =
        approved_browser_token(&g, &db, &approver_scopes_without("wildflower/Client.u")).await;
    let request_id = parked_request(&g, &db).await;

    let consent = get_oauth_consent(&g, &approver, &request_id).await;
    assert_eq!(
        consent["missingApprovalScopes"],
        serde_json::json!(["wildflower/Client.u"])
    );
    let res = approve_oauth_consent(&g, &approver, &request_id, APPROVE_REQUESTED.to_owned()).await;
    assert_refused_for_lacking(res, &["wildflower/Client.u"]).await;
    assert_eq!(request_status(&g, &db, &request_id).await, "pending");
    assert!(
        store_handle(&db)
            .read(|tx| tx.client_by_id("test-app"))
            .expect("read")
            .is_none(),
        "the refused approval registered nothing"
    );

    let registering_approver = approved_browser_token(&g, &db, APPROVER_SCOPES).await;
    let res = approve_oauth_consent(
        &g,
        &registering_approver,
        &request_id,
        APPROVE_REQUESTED.to_owned(),
    )
    .await;
    assert_eq!(res.status(), StatusCode::OK);
    assert_eq!(body_json(res.into_body()).await["status"], "approved");
}

/// Widening an app takes both client scopes: `wildflower/Client.u` alone
/// isn't enough, so an approval never turns on which of the two the row
/// calls for when it lands.
#[tokio::test]
async fn an_approved_browser_without_client_create_cannot_widen_an_app() {
    let (g, _owner_token, db) = spin_up();
    // Registered for `openid` alone, so asking for `patient/Observation.rs`
    // would widen it.
    seed_client_with_redirect(&db, "test-app", "https://app.example/cb", &["openid"]);
    let approver =
        approved_browser_token(&g, &db, &approver_scopes_without("wildflower/Client.c")).await;
    let request_id = parked_request(&g, &db).await;

    let consent = get_oauth_consent(&g, &approver, &request_id).await;
    assert_eq!(
        consent["missingApprovalScopes"],
        serde_json::json!(["wildflower/Client.c"])
    );
    let res = approve_oauth_consent(&g, &approver, &request_id, APPROVE_REQUESTED.to_owned()).await;
    assert_refused_for_lacking(res, &["wildflower/Client.c"]).await;
    assert_eq!(request_status(&g, &db, &request_id).await, "pending");

    let widening_approver = approved_browser_token(&g, &db, APPROVER_SCOPES).await;
    let res = approve_oauth_consent(
        &g,
        &widening_approver,
        &request_id,
        APPROVE_REQUESTED.to_owned(),
    )
    .await;
    assert_eq!(res.status(), StatusCode::OK);
}

/// No `wildflower/Grant.c`, no code approval: approving an app's request
/// records a standing grant, so a browser that can't create grants is refused,
/// and the request stays pending.
#[tokio::test]
async fn an_approved_browser_without_grant_create_cannot_approve_a_code_request() {
    let (g, _owner_token, db) = spin_up();
    seed_client_with_redirect(
        &db,
        "test-app",
        "https://app.example/cb",
        &["patient/Observation.rs", "openid"],
    );
    let approver =
        approved_browser_token(&g, &db, &approver_scopes_without("wildflower/Grant.c")).await;
    let request_id = parked_request(&g, &db).await;

    let consent = get_oauth_consent(&g, &approver, &request_id).await;
    assert_eq!(
        consent["missingApprovalScopes"],
        serde_json::json!(["wildflower/Grant.c"])
    );
    let res = approve_oauth_consent(&g, &approver, &request_id, APPROVE_REQUESTED.to_owned()).await;
    assert_refused_for_lacking(res, &["wildflower/Grant.c"]).await;
    assert_eq!(request_status(&g, &db, &request_id).await, "pending");
}

/// The same holds for a device: a browser that can read and decide requests,
/// but not create grants, is refused a device approval, because it records a
/// standing device grant. The request stays pending.
#[tokio::test]
async fn an_approved_browser_without_grant_create_cannot_approve_a_device_request() {
    let (g, _owner_token, db) = spin_up();
    seed_client_with_redirect(&db, "device-client", "https://app.example/cb", &["read"]);
    plant_device_request(
        &store_handle(&db),
        "device-client",
        "dev-1",
        &["read"],
        RequestStatus::Pending,
        Utc::now() + Duration::minutes(5),
    );
    let approver = approved_browser_token(
        &g,
        &db,
        &[
            "wildflower/AuthorizationRequest.r",
            "wildflower/AuthorizationRequest.u",
        ],
    )
    .await;

    let res = g
        .router
        .clone()
        .oneshot(build_request(
            Request::post("/authorization/devices/WILD-FLWR/approve")
                .header("authorization", format!("Bearer {approver}"))
                .header("content-type", "application/json"),
            Body::from(r#"{"approvedScopes":["read"]}"#),
        ))
        .await
        .expect("oneshot");
    assert_refused_for_lacking(res, &["wildflower/Grant.c"]).await;
    assert_eq!(
        store_handle(&db)
            .read(|tx| tx.authorization_request_by_id("dev-1"))
            .expect("read")
            .expect("the request")
            .status(),
        RequestStatus::Pending,
    );
}

/// The Owner's scopes cover every approval scope, so a same-device session lacks
/// none and registers a new app on approval.
#[tokio::test]
async fn a_same_device_session_lacks_no_approval_scope() {
    let (g, _owner_token, db) = spin_up();
    let same_device_session_token = signed_in_same_device_session_token(&g).await;
    // `test-app` is registered nowhere: the request is `new`.
    let request_id = parked_request(&g, &db).await;

    let consent = get_oauth_consent(&g, &same_device_session_token, &request_id).await;
    assert_eq!(consent["missingApprovalScopes"], serde_json::json!([]));
    let res = approve_oauth_consent(
        &g,
        &same_device_session_token,
        &request_id,
        APPROVE_REQUESTED.to_owned(),
    )
    .await;
    assert_eq!(res.status(), StatusCode::OK);
    assert_eq!(body_json(res.into_body()).await["status"], "approved");
}

/// A browser whose session can't create grants can't approve anything it
/// starts, so `/oauth/authorize` sends it to the wait page, not the consent
/// card.
#[tokio::test]
async fn a_browser_session_without_grant_create_goes_to_the_wait_page() {
    let (g, _owner_token, db) = spin_up();
    seed_client_with_redirect(
        &db,
        "test-app",
        "https://app.example/cb",
        &["patient/Observation.rs", "openid"],
    );
    let cookie_for = |token: &str| format!("__Host-browser_session={token}");
    let authorize_with = |cookie: String| {
        let router = g.router.clone();
        async move {
            router
                .oneshot(build_request(
                    Request::get(format!(
                        "/oauth/authorize?{}",
                        authorize_query("test-app", REQUESTED_SCOPES)
                    ))
                    .header("cookie", cookie),
                    Body::empty(),
                ))
                .await
                .expect("oneshot")
        }
    };

    let without_grant_create =
        approved_browser_token(&g, &db, &approver_scopes_without("wildflower/Grant.c")).await;
    let location = location_of(&authorize_with(cookie_for(&without_grant_create)).await);
    assert!(location.ends_with("/wait"), "{location}");

    let with_grant_create = approved_browser_token(&g, &db, APPROVER_SCOPES).await;
    let location = location_of(&authorize_with(cookie_for(&with_grant_create)).await);
    assert!(location.ends_with("/consent"), "{location}");
}

/// A browser that can create grants but not update a client can't approve
/// a new app's request, so `/oauth/authorize` sends it to the wait page and
/// raises the request for the Owner (it isn't decidable in that browser); with
/// both client scopes it decides on the consent card.
#[tokio::test]
async fn a_browser_session_without_client_update_starting_a_new_app_s_request_waits_for_the_owner()
{
    let (g, _owner_token, db) = spin_up();
    let authorize_with = |token: String| {
        let router = g.router.clone();
        async move {
            router
                .oneshot(build_request(
                    Request::get(format!(
                        "/oauth/authorize?{}",
                        authorize_query("new-app", REQUESTED_SCOPES)
                    ))
                    .header("cookie", format!("__Host-browser_session={token}")),
                    Body::empty(),
                ))
                .await
                .expect("oneshot")
        }
    };

    let without_client_update =
        approved_browser_token(&g, &db, &approver_scopes_without("wildflower/Client.u")).await;
    let location = location_of(&authorize_with(without_client_update).await);
    assert!(location.ends_with("/wait"), "{location}");
    assert!(matches!(
        owner_prompt(&db),
        Some(OwnerPrompt::AuthorizationCode {
            decidable_in_requesting_browser: false,
            ..
        })
    ));

    let with_client_scopes = approved_browser_token(&g, &db, APPROVER_SCOPES).await;
    let location = location_of(&authorize_with(with_client_scopes).await);
    assert!(location.ends_with("/consent"), "{location}");
    assert!(matches!(
        owner_prompt(&db),
        Some(OwnerPrompt::AuthorizationCode {
            decidable_in_requesting_browser: true,
            ..
        })
    ));
}

/// A browser holding every approval scope but the resource scope a
/// registered app asks for can't approve it as asked. Its session falls short
/// of the request too, so `/oauth/authorize` sends it to the limited page
/// first, and the Owner hears nothing yet. Continuing sends it to the wait
/// page and raises the request for the Owner, and the consent read names the
/// scope it lacks.
#[tokio::test]
async fn a_browser_session_lacking_a_requested_resource_scope_waits_for_the_owner() {
    let (g, _owner_token, db) = spin_up();
    seed_client_with_redirect(
        &db,
        "test-app",
        "https://app.example/cb",
        &["patient/Observation.rs", "openid"],
    );
    let scopes_without_resource_scope = approver_scopes_without("patient/Observation.rs");
    let without_resource_scope =
        approved_browser_token(&g, &db, &scopes_without_resource_scope).await;
    narrow_browser_session_of(&db, &without_resource_scope, &scopes_without_resource_scope);
    let res = get_authorize(
        &g.router,
        &without_resource_scope,
        &authorize_query("test-app", REQUESTED_SCOPES),
    )
    .await;
    let request_id = limited_request_id(&res);
    assert_eq!(owner_prompt(&db), None);

    let location =
        continue_past_session_shortfall(&g.router, &without_resource_scope, &request_id).await;
    assert_eq!(location, format!("/oauth/authorize/{request_id}/wait"));
    assert!(matches!(
        owner_prompt(&db),
        Some(OwnerPrompt::AuthorizationCode {
            decidable_in_requesting_browser: false,
            ..
        })
    ));

    let consent = get_oauth_consent(&g, &without_resource_scope, &request_id).await;
    assert_eq!(
        consent["missingApprovalScopes"],
        serde_json::json!(["patient/Observation.rs"])
    );
}

/// `POST /authorization/oauth-consents/{id}/ask-owner` from `token`.
async fn ask_owner(g: &AuthorizationServer, token: &str, request_id: &str) -> StatusCode {
    g.router
        .clone()
        .oneshot(build_request(
            Request::post(format!(
                "/authorization/oauth-consents/{request_id}/ask-owner"
            ))
            .header("authorization", format!("Bearer {token}")),
            Body::empty(),
        ))
        .await
        .expect("oneshot")
        .status()
}

/// "Ask the server's owner" really raises the request: one made by a browser
/// that could decide it there stops counting as decidable in that browser, so
/// the host notifies the Owner, and it stays pending. A browser that can only
/// read requests may ask; once decided, there's nothing to ask about.
#[tokio::test]
async fn asking_the_owner_raises_a_request_decidable_in_the_requesting_browser() {
    let (g, owner_token, db) = spin_up();
    let deciding_browser = approved_browser_token(&g, &db, APPROVER_SCOPES).await;
    let res = g
        .router
        .clone()
        .oneshot(build_request(
            Request::get(format!(
                "/oauth/authorize?{}",
                authorize_query("new-app", REQUESTED_SCOPES)
            ))
            .header(
                "cookie",
                format!("__Host-browser_session={deciding_browser}"),
            ),
            Body::empty(),
        ))
        .await
        .expect("oneshot");
    let location = location_of(&res);
    assert!(location.ends_with("/consent"), "{location}");
    let request_id = location
        .trim_start_matches("authorize/")
        .trim_end_matches("/consent")
        .to_owned();
    assert!(matches!(
        owner_prompt(&db),
        Some(OwnerPrompt::AuthorizationCode {
            decidable_in_requesting_browser: true,
            ..
        })
    ));

    let reading_browser =
        approved_browser_token(&g, &db, &["wildflower/AuthorizationRequest.r"]).await;
    assert_eq!(
        ask_owner(&g, &reading_browser, &request_id).await,
        StatusCode::NO_CONTENT
    );
    assert!(matches!(
        owner_prompt(&db),
        Some(OwnerPrompt::AuthorizationCode {
            decidable_in_requesting_browser: false,
            ..
        })
    ));
    let res = get_authorization_status(&g.router, &deciding_browser, &request_id).await;
    assert_eq!(res.status(), StatusCode::OK);
    assert_eq!(body_json(res.into_body()).await["status"], "pending");

    let res =
        approve_oauth_consent(&g, &owner_token, &request_id, APPROVE_REQUESTED.to_owned()).await;
    assert_eq!(res.status(), StatusCode::OK);
    assert_eq!(
        ask_owner(&g, &reading_browser, &request_id).await,
        StatusCode::NOT_FOUND
    );
}
