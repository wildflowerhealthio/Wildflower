use crate::common::*;
use wildflowerhealthio_authorization_server::domain::authorization_server_error::AuthorizationServerError;

/// The status the wait page polls for the code request `request_id`, from the
/// browser holding `session_token`.
async fn wait_page_status(g: &AuthorizationServer, session_token: &str, request_id: &str) -> Value {
    let res = get_authorization_status(&g.router, session_token, request_id).await;
    assert_eq!(res.status(), StatusCode::OK);
    body_json(res.into_body()).await
}

/// The host's in-process Deny takes the consent card's deny path: the wait
/// page ends as denied, with the client's `access_denied` callback, and the
/// request no longer counts as pending.
#[tokio::test]
async fn the_denier_denies_a_code_request_and_settles_its_wait_page() {
    let database_dir = tempfile::tempdir().expect("tempdir");
    let (g, _owner_token, db) = spin_up_over_file(&database_dir);
    seed_client_with_redirect(&db, "test-app", "https://app.example/cb", &["read"]);
    let (_sid, session_token) = paired_browser_session(&db);
    let request_id = parked_request_id(
        &get_authorize(
            &g.router,
            &session_token,
            &authorize_query("test-app", "read"),
        )
        .await,
    );

    g.pending_consent_denier
        .deny(ConsentKey::AuthorizationCode {
            id: request_id.clone(),
        })
        .await
        .expect("the deny");

    let status = wait_page_status(&g, &session_token, &request_id).await;
    assert_eq!(status["status"], "denied");
    assert_eq!(
        status["redirect"],
        "https://app.example/cb?error=access_denied&error_description=The+request+was+declined.&state=xyz"
    );
    assert_eq!(owner_prompt(&db), None);
}

/// A device request denied in-process answers its device's next poll with
/// `access_denied`.
#[tokio::test]
async fn the_denier_denies_a_device_request() {
    let database_dir = tempfile::tempdir().expect("tempdir");
    let (g, _owner_token, db) = spin_up_over_file(&database_dir);
    seed_test_client(&db);
    plant_device_request(
        &store_handle(&db),
        TEST_CLIENT_ID,
        "dev-pending",
        &[TEST_CLIENT_SCOPE],
        RequestStatus::Pending,
        Utc::now() + Duration::minutes(5),
    );

    g.pending_consent_denier
        .deny(ConsentKey::DeviceCode {
            user_code: "WILD-FLWR".to_owned(),
        })
        .await
        .expect("the deny");

    let poll = post_form(
        &g.router,
        "/oauth/token",
        "grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Adevice_code&\
         client_id=integration-test-app&device_code=dev-pending",
    )
    .await;
    assert_eq!(
        body_json(poll.into_body()).await,
        serde_json::json!({ "error": "access_denied" })
    );
}

/// A request the Owner already approved stays approved: the deny finds no
/// pending request and changes nothing.
#[tokio::test]
async fn denying_a_request_already_approved_leaves_it_approved() {
    let database_dir = tempfile::tempdir().expect("tempdir");
    let (g, owner_token, db) = spin_up_over_file(&database_dir);
    seed_client_with_redirect(&db, "test-app", "https://app.example/cb", &["read"]);
    let (_sid, session_token) = paired_browser_session(&db);
    let request_id = parked_request_id(
        &get_authorize(
            &g.router,
            &session_token,
            &authorize_query("test-app", "read"),
        )
        .await,
    );
    let approved = approve_oauth_consent(
        &g,
        &owner_token,
        &request_id,
        r#"{"approvedScopes":["read"],"patient":null,"acknowledgedRegistrationChange":true}"#
            .to_owned(),
    )
    .await;
    assert_eq!(approved.status(), StatusCode::OK);

    let denied = g
        .pending_consent_denier
        .deny(ConsentKey::AuthorizationCode {
            id: request_id.clone(),
        })
        .await;
    assert!(
        matches!(
            denied,
            Err(AuthorizationServerError::OAuthConsentNotFound { ref id }) if *id == request_id
        ),
        "{denied:?}"
    );
    assert_eq!(
        store_handle(&db)
            .read(|tx| tx.code_request_by_id(&request_id))
            .expect("query")
            .expect("the request")
            .state
            .status(),
        RequestStatus::Approved
    );
    assert_eq!(
        wait_page_status(&g, &session_token, &request_id).await["status"],
        "approved"
    );
}
