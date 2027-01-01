//! Resetting the server's access (`POST /authorization/resets`), end to end:
//! what the Authorization app holds is enough to start it, and afterwards no
//! token issued before it is accepted or refreshed, the caller's own
//! included, no other browser stays signed in, and an app that held a
//! standing grant is asked about again, from the browser that asked for the
//! reset. Resetting the apps too leaves only the clients the server keeps.

use crate::common::*;

/// What the Authorization app asks for (its `AUTHORIZATION_SCOPE`).
const AUTHORIZATION_APP_SCOPES: &[&str] = &[
    "openid",
    "wildflower/Grant.rd",
    "wildflower/Client.rud",
    "wildflower/Token.d",
    "wildflower/BrowserSession.rd",
];

/// The approval body the standing grant of `test-app` is made with.
const APPROVE_READ: &str = r#"{"approvedScopes":["read"],"patientLimit":{"kind":"patients","ids":[]},"acknowledgedRegistrationChange":false,"acknowledgedPatientAccessWidening":false}"#;

/// `POST /authorization/resets` with `reset` as `token`.
async fn post_reset(g: &AuthorizationServer, token: &str, reset: &str) -> StatusCode {
    g.router
        .clone()
        .oneshot(build_request(
            Request::post("/authorization/resets")
                .header("host", "127.0.0.1")
                .header("authorization", format!("Bearer {token}"))
                .header("content-type", "application/json"),
            Body::from(serde_json::json!({ "reset": reset }).to_string()),
        ))
        .await
        .expect("oneshot")
        .status()
}

/// The status `token` gets from the `/authorization` bearer gate.
async fn gate_status(g: &AuthorizationServer, token: &str) -> StatusCode {
    g.router
        .clone()
        .oneshot(owner_grants_probe(token))
        .await
        .expect("oneshot")
        .status()
}

/// A browser signed in as the Owner on the server's own device, and the
/// Authorization app's token minted under its session: the caller of a
/// reset, as the app is. Returns the session's token, its `sid` and the app's
/// token.
async fn authorization_app_signed_in(
    g: &AuthorizationServer,
    db: &TestDb,
) -> (String, String, String) {
    let session_token = signed_in_same_device_session_token(g).await;
    let sid = decode_jwt_payload(&session_token)["sid"]
        .as_str()
        .expect("a browser session's token names its sid")
        .to_owned();
    let app_token = mint_token_under_session(
        db,
        AUTHORIZATION_APP_CLIENT_ID,
        AUTHORIZATION_APP_SCOPES,
        Some(&sid),
    );
    (session_token, sid, app_token)
}

/// After the Authorization app resets the approvals, its own bearer and an
/// app's access token are refused at the gate, the app's refresh token at
/// `/oauth/token`, the paired browser's session is revoked and the Owner's
/// kept, and the app's next sign-in from the Owner's browser shows the Owner
/// the consent card instead of taking the standing grant the paired browser's
/// approval made. The app stays registered.
#[tokio::test]
async fn a_reset_refuses_every_old_token_and_asks_the_owner_again() {
    let (g, owner_token, db) = spin_up();
    seed_client_with_redirect(&db, "test-app", "https://app.example/cb", &["read"]);
    let (owner_session_token, owner_sid, app_token) = authorization_app_signed_in(&g, &db).await;
    authorize_and_approve(
        &g,
        &owner_token,
        &db.paired_browser_token,
        "test-app",
        "read",
        APPROVE_READ,
    )
    .await;
    let test_app_token = mint_client_token(&db, "test-app", &["read"]);
    plant_refresh_token(
        &store_handle(&db),
        "old-refresh",
        "test-app",
        Utc::now() + Duration::days(1),
    );
    assert_eq!(gate_status(&g, &app_token).await, StatusCode::OK);
    assert_eq!(
        gate_status(&g, &test_app_token).await,
        StatusCode::FORBIDDEN,
        "live, though it reaches no admin scope"
    );

    assert_eq!(
        post_reset(&g, &app_token, "approvals").await,
        StatusCode::NO_CONTENT
    );

    assert_eq!(gate_status(&g, &app_token).await, StatusCode::UNAUTHORIZED);
    assert_eq!(
        gate_status(&g, &test_app_token).await,
        StatusCode::UNAUTHORIZED
    );
    let res = post_form(
        &g.router,
        "/oauth/token",
        "grant_type=refresh_token&client_id=test-app&refresh_token=old-refresh",
    )
    .await;
    assert_eq!(res.status(), StatusCode::BAD_REQUEST);
    assert_eq!(body_json(res.into_body()).await["error"], "invalid_grant");
    let store = store_handle(&db);
    assert!(store
        .read(|tx| tx.is_browser_session_revoked(&db.paired_browser_sid))
        .unwrap());
    assert!(!store
        .read(|tx| tx.is_browser_session_revoked(&owner_sid))
        .unwrap());
    assert!(store.read(|tx| tx.all_grants()).unwrap().is_empty());
    assert!(store
        .read(|tx| tx.client_by_id("test-app"))
        .unwrap()
        .is_some());
    let res = get_authorize(
        &g.router,
        &owner_session_token,
        &authorize_query("test-app", "read"),
    )
    .await;
    assert_eq!(res.status(), StatusCode::FOUND);
    let location = location_of(&res);
    assert!(
        location.ends_with("/consent"),
        "the Owner's browser is shown the consent card, not sent back to the app: {location}"
    );
}

/// After the Authorization app resets the approvals and apps, every client
/// left is one the server keeps, the Launcher's and the Authorization app's
/// among them, and an app the Owner added is gone.
#[tokio::test]
async fn resetting_the_apps_too_leaves_only_the_clients_the_server_keeps() {
    let (g, owner_token, db) = spin_up();
    seed_client_with_redirect(&db, "test-app", "https://app.example/cb", &["read"]);
    let (_owner_session_token, _owner_sid, app_token) = authorization_app_signed_in(&g, &db).await;

    assert_eq!(
        post_reset(&g, &app_token, "approvals_and_apps").await,
        StatusCode::NO_CONTENT
    );

    let clients = listed_clients(&g, &owner_token).await;
    assert!(find_client(&clients, "test-app").is_none());
    for client_id in [LAUNCHER_CLIENT_ID, AUTHORIZATION_APP_CLIENT_ID] {
        assert!(find_client(&clients, client_id).is_some(), "{client_id}");
    }
    for client in &clients {
        assert!(!client["kept"].is_null(), "{client}");
    }
}

/// A token without every scope a reset's parts need is refused with the
/// shared insufficient-scope `403`, and nothing is reset.
#[tokio::test]
async fn a_reset_needs_every_scope_its_parts_need() {
    let (g, _owner_token, db) = spin_up();
    let token = mint_client_token(
        &db,
        "integration-test-admin",
        &[
            "wildflower/Grant.d",
            "wildflower/Token.d",
            "wildflower/BrowserSession.d",
        ],
    );

    assert_eq!(
        post_reset(&g, &token, "approvals").await,
        StatusCode::FORBIDDEN
    );

    assert!(!store_handle(&db)
        .read(|tx| tx.is_browser_session_revoked(&db.paired_browser_sid))
        .unwrap());
}
