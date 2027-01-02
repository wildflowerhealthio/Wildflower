//! Resetting the server's access (`POST /authorization/resets`), end to end:
//! what the Authorization app holds is enough to start it, and afterwards no
//! token issued to a client before it is accepted or refreshed, the calling
//! app's own included, no other browser stays signed in, and an app that
//! held a standing grant is asked about again, from the browser that asked
//! for the reset, whose session and its own token are kept. Resetting the
//! apps too leaves only the clients the server keeps.

use wildflowerhealthio_authorization_server::domain::grant::DeviceGrant;

use crate::common::*;

/// The approval body the standing grant of `test-app` is made with.
const APPROVE_READ: &str = r#"{"approvedScopes":["read"],"patientLimit":{"kind":"patients","ids":[]},"acknowledgedRegistrationChange":false,"acknowledgedPatientAccessWidening":false}"#;

/// `POST /authorization/resets` with `reset` as `token`.
async fn post_reset(g: &AuthorizationServer, token: &str, reset: &str) -> StatusCode {
    post_reset_body(g, token, &serde_json::json!({ "reset": reset }).to_string()).await
}

/// `POST /authorization/resets` with the raw JSON `body` as `token`.
async fn post_reset_body(g: &AuthorizationServer, token: &str, body: &str) -> StatusCode {
    g.router
        .clone()
        .oneshot(build_request(
            Request::post("/authorization/resets")
                .header("host", "127.0.0.1")
                .header("authorization", format!("Bearer {token}"))
                .header("content-type", "application/json"),
            Body::from(body.to_owned()),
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
/// Authorization app's token minted under its session, holding the scopes
/// the server's own row for the app allows: the caller of a reset, as the
/// app is. Returns the session's token, its `sid` and the app's token.
async fn authorization_app_signed_in(
    g: &AuthorizationServer,
    db: &TestDb,
) -> (String, String, String) {
    let session_token = signed_in_same_device_session_token(g).await;
    let sid = decode_jwt_payload(&session_token)["sid"]
        .as_str()
        .expect("a browser session's token names its sid")
        .to_owned();
    let app_scopes = store_handle(db)
        .read(|tx| tx.client_by_id(AUTHORIZATION_APP_CLIENT_ID))
        .unwrap()
        .expect("the host ensures the Authorization app's client")
        .allowed_scopes;
    let app_scopes: Vec<&str> = app_scopes.iter().map(String::as_str).collect();
    let app_token =
        mint_token_under_session(db, AUTHORIZATION_APP_CLIENT_ID, &app_scopes, Some(&sid));
    (session_token, sid, app_token)
}

/// After the Authorization app resets the approvals, its own bearer and an
/// app's access token are refused at the gate while the Owner's browser
/// session's own token still works, the app's refresh token at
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
        gate_status(&g, &owner_session_token).await,
        StatusCode::OK,
        "the caller's browser session keeps what it holds"
    );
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

/// The four delete scopes a reset takes.
const RESET_SCOPES: [&str; 4] = [
    "wildflower/Grant.d",
    "wildflower/Token.d",
    "wildflower/BrowserSession.d",
    "wildflower/Client.d",
];

/// Whether the paired browser's session is still live: nothing was reset.
fn paired_browser_still_signed_in(db: &TestDb) -> bool {
    !store_handle(db)
        .read(|tx| tx.is_browser_session_revoked(&db.paired_browser_sid))
        .unwrap()
}

/// A token lacking any one of the four delete scopes a reset is made of is
/// refused with the shared insufficient-scope `403`, and nothing is reset.
#[tokio::test]
async fn a_reset_needs_every_scope_its_parts_need() {
    let (g, _owner_token, db) = spin_up();
    for dropped in RESET_SCOPES {
        let scopes: Vec<&str> = RESET_SCOPES
            .into_iter()
            .filter(|scope| *scope != dropped)
            .collect();
        let token = mint_client_token(&db, "integration-test-admin", &scopes);

        assert_eq!(
            post_reset(&g, &token, "approvals").await,
            StatusCode::FORBIDDEN,
            "without {dropped}"
        );
        assert!(paired_browser_still_signed_in(&db), "without {dropped}");
    }
}

/// A body that isn't JSON is a `400`, and one naming no reset or a reset
/// that doesn't exist a `422`; neither resets anything.
#[tokio::test]
async fn a_reset_with_a_bad_body_is_refused_and_resets_nothing() {
    let (g, _owner_token, db) = spin_up();
    let token = mint_client_token(&db, "integration-test-admin", &RESET_SCOPES);
    for (body, status) in [
        ("not json", StatusCode::BAD_REQUEST),
        ("{}", StatusCode::UNPROCESSABLE_ENTITY),
        (
            r#"{"reset":"everything"}"#,
            StatusCode::UNPROCESSABLE_ENTITY,
        ),
    ] {
        assert_eq!(post_reset_body(&g, &token, body).await, status, "{body}");
        assert!(paired_browser_still_signed_in(&db), "{body}");
    }
}

/// After the Authorization app resets the approvals and apps, an app the
/// Owner added is gone, its access token is refused at the gate, and its
/// refresh token at `/oauth/token`, as an unknown client's.
#[tokio::test]
async fn resetting_the_apps_refuses_a_removed_app_s_old_tokens() {
    let (g, _owner_token, db) = spin_up();
    seed_client_with_redirect(
        &db,
        "test-app",
        "https://app.example/cb",
        &["read", "offline_access"],
    );
    let (_owner_session_token, _owner_sid, app_token) = authorization_app_signed_in(&g, &db).await;
    let test_app_token = mint_client_token(&db, "test-app", &["read"]);
    plant_refresh_token(
        &store_handle(&db),
        "old-refresh",
        "test-app",
        Utc::now() + Duration::days(1),
    );
    let refreshed = refresh(&g, "test-app", "old-refresh").await;
    assert_eq!(refreshed.status(), StatusCode::OK, "live before the reset");
    let refresh_token = body_json(refreshed.into_body()).await["refresh_token"]
        .as_str()
        .expect("a rotated refresh token")
        .to_owned();

    assert_eq!(
        post_reset(&g, &app_token, "approvals_and_apps").await,
        StatusCode::NO_CONTENT
    );

    assert_eq!(
        gate_status(&g, &test_app_token).await,
        StatusCode::UNAUTHORIZED
    );
    let res = refresh(&g, "test-app", &refresh_token).await;
    assert_eq!(
        res.status(),
        StatusCode::UNAUTHORIZED,
        "the client is unknown now"
    );
    assert_eq!(body_json(res.into_body()).await["error"], "invalid_client");
    assert!(store_handle(&db)
        .read(|tx| tx.client_by_id("test-app"))
        .unwrap()
        .is_none());
}

/// After a reset, a paired device's grant is gone and the access token and
/// refresh token it held are refused.
#[tokio::test]
async fn a_reset_refuses_a_paired_device_s_old_tokens() {
    let (g, _owner_token, db) = spin_up();
    seed_client_with_redirect(
        &db,
        "watch-app",
        "https://app.example/cb",
        &["read", "offline_access"],
    );
    let store = store_handle(&db);
    store
        .write(|tx| {
            tx.create_device_grant(&DeviceGrant {
                id: "device-grant".to_owned(),
                client_id: "watch-app".to_owned(),
                scopes: vec!["read".to_owned(), "offline_access".to_owned()],
                granted_at: Utc::now(),
                last_used_at: None,
                patient_limit: PatientLimit::nobody(),
                device_name: "Watch".to_owned(),
            })?;
            tx.insert_refresh_token_family_row(&RefreshTokenFamily {
                family_id: "device-family".to_owned(),
                client_id: "watch-app".to_owned(),
                scopes: vec!["read".to_owned(), "offline_access".to_owned()],
                patient: None,
                issued_at: Utc::now(),
                expires_at: Utc::now() + Duration::days(30),
                authorization_code_hash: None,
                grant_id: Some("device-grant".to_owned()),
                sid: None,
            })?;
            tx.insert_refresh_token(&RefreshToken {
                token_hash: token_storage_hash("device-refresh"),
                family_id: "device-family".to_owned(),
                issued_at: Utc::now(),
                consumed_at: None,
            })
        })
        .expect("pair the device");
    let (_owner_session_token, _owner_sid, app_token) = authorization_app_signed_in(&g, &db).await;
    let device_token = mint_client_token(&db, "watch-app", &["read"]);
    let refreshed = refresh(&g, "watch-app", "device-refresh").await;
    assert_eq!(refreshed.status(), StatusCode::OK, "live before the reset");
    let refresh_token = body_json(refreshed.into_body()).await["refresh_token"]
        .as_str()
        .expect("a rotated refresh token")
        .to_owned();

    assert_eq!(
        post_reset(&g, &app_token, "approvals").await,
        StatusCode::NO_CONTENT
    );

    assert_eq!(
        gate_status(&g, &device_token).await,
        StatusCode::UNAUTHORIZED
    );
    let res = refresh(&g, "watch-app", &refresh_token).await;
    assert_eq!(res.status(), StatusCode::BAD_REQUEST);
    assert_eq!(body_json(res.into_body()).await["error"], "invalid_grant");
    assert!(store.read(|tx| tx.all_grants()).unwrap().is_empty());
}

/// Redeem `refresh_token` as the public client `client_id`.
async fn refresh(
    g: &AuthorizationServer,
    client_id: &str,
    refresh_token: &str,
) -> axum::response::Response {
    g.router
        .clone()
        .oneshot(build_request(
            Request::post("/oauth/token")
                .header("content-type", "application/x-www-form-urlencoded"),
            Body::from(format!(
                "grant_type=refresh_token&client_id={client_id}&refresh_token={refresh_token}"
            )),
        ))
        .await
        .expect("oneshot")
}
