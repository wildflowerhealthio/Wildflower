//! The device-code grant (RFC 8628) end to end: a device starts at
//! `/oauth/device_authorization`, polls `/oauth/token` while the Owner decides
//! on the device page, and redeems the approved request once (§3.4, §3.5).
//! Approving records a standing device grant, which the refresh family the
//! device earns links back to. The file also holds the refresh-token rotation
//! and client-binding tests that the device flow shares with the code flow.

use crate::common::*;

/// First poll on a still-pending request returns `authorization_pending`; an
/// immediate second poll trips the slow-down rate limit
/// (`last_polled_at` is within `DEVICE_CODE_POLL_INTERVAL`).
#[tokio::test]
async fn device_grant_pending_then_slow_down() {
    let (g, _owner_token, db) = spin_up();
    seed_test_client(&db);
    plant_device_request(
        &store_handle(&db),
        TEST_CLIENT_ID,
        "dev-pending",
        &[TEST_CLIENT_SCOPE],
        RequestStatus::Pending,
        Utc::now() + Duration::minutes(5),
    );
    let body = "grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Adevice_code&\
                client_id=integration-test-app&device_code=dev-pending";
    let first = post_form(&g.router, "/oauth/token", body).await;
    assert_eq!(first.status(), StatusCode::BAD_REQUEST);
    assert_eq!(
        body_json(first.into_body()).await,
        serde_json::json!({ "error": "authorization_pending" })
    );
    let second = post_form(&g.router, "/oauth/token", body).await;
    assert_eq!(second.status(), StatusCode::BAD_REQUEST);
    assert_eq!(
        body_json(second.into_body()).await,
        serde_json::json!({ "error": "slow_down" })
    );
}

/// An approved device request mints a token exactly once: the first exchange
/// succeeds and expires the request, so a second exchange sees `expired_token`
/// (single-use, RFC 8628 §3.4).
#[tokio::test]
async fn device_grant_single_use_then_expired_token() {
    let (g, _owner_token, db) = spin_up();
    seed_test_client(&db);
    plant_device_request(
        &store_handle(&db),
        TEST_CLIENT_ID,
        "dev-approved",
        &[TEST_CLIENT_SCOPE],
        RequestStatus::Approved,
        Utc::now() + Duration::minutes(5),
    );
    let body = "grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Adevice_code&\
                client_id=integration-test-app&device_code=dev-approved";
    let first = post_form(&g.router, "/oauth/token", body).await;
    assert_eq!(first.status(), StatusCode::OK);
    let token = body_json(first.into_body()).await;
    assert_eq!(token["token_type"], "Bearer");
    assert_eq!(token["scope"], TEST_CLIENT_SCOPE);

    let second = post_form(&g.router, "/oauth/token", body).await;
    assert_eq!(second.status(), StatusCode::BAD_REQUEST);
    assert_eq!(
        body_json(second.into_body()).await,
        serde_json::json!({ "error": "expired_token" })
    );
}

/// Device-flow consent clamps the granted scopes to the client's current
/// `allowed_scopes`, not just to what the request asked for: a request that
/// asked for `write` while it was permitted grants no `write` once the
/// client's registration no longer allows it.
#[tokio::test]
async fn device_consent_clamps_granted_scopes_to_client_allowed() {
    let (g, owner_token, db) = spin_up();
    // The client permits only `read`.
    seed_client_with_redirect(&db, "device-client", "https://app.example/cb", &["read"]);
    // A pending device request that asks for the disallowed `write` too.
    plant_device_request(
        &store_handle(&db),
        "device-client",
        "dev-clamp",
        &["read", "write"],
        RequestStatus::Pending,
        Utc::now() + Duration::minutes(5),
    );

    // The Owner approves both scopes; the handler must drop `write`.
    let approve = build_request(
        Request::post("/authorization/devices/WILD-FLWR/approve")
            .header("host", "127.0.0.1")
            .header("authorization", format!("Bearer {owner_token}"))
            .header("content-type", "application/json"),
        Body::from(r#"{"approvedScopes":["read","write"]}"#),
    );
    let res = g.router.clone().oneshot(approve).await.expect("oneshot");
    assert_eq!(res.status(), StatusCode::OK);
    assert_eq!(
        body_json(res.into_body()).await,
        serde_json::json!({ "status": "approved" })
    );

    // The issued token carries only the still-allowed `read`, never `write`.
    let body = "grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Adevice_code&\
                client_id=device-client&device_code=dev-clamp";
    let res = post_form(&g.router, "/oauth/token", body).await;
    assert_eq!(res.status(), StatusCode::OK);
    let token = body_json(res.into_body()).await;
    assert_eq!(token["scope"], "read");
}

/// Device-flow consent takes an optional `patient` from the approve body onto
/// the approved request, as the code flow does, so an approver that selects a
/// patient binds it to what the device is issued, and a `patientLimit` onto
/// the device's grant.
#[tokio::test]
async fn device_consent_threads_patient_onto_request() {
    let (g, owner_token, db) = spin_up();
    seed_client_with_redirect(&db, "device-client", "https://app.example/cb", &["read"]);
    plant_device_request(
        &store_handle(&db),
        "device-client",
        "dev-patient",
        &["read"],
        RequestStatus::Pending,
        Utc::now() + Duration::minutes(5),
    );

    // The Owner approves and selects a patient context.
    let approve = build_request(
        Request::post("/authorization/devices/WILD-FLWR/approve")
            .header("host", "127.0.0.1")
            .header("authorization", format!("Bearer {owner_token}"))
            .header("content-type", "application/json"),
        Body::from(
            r#"{"approvedScopes":["read"],"patient":"ada","patientLimit":{"kind":"patients","ids":["ada","grace"]}}"#,
        ),
    );
    let res = g.router.clone().oneshot(approve).await.expect("oneshot");
    assert_eq!(res.status(), StatusCode::OK);
    assert_eq!(
        body_json(res.into_body()).await,
        serde_json::json!({ "status": "approved" })
    );

    // The posted patient is persisted onto the now-approved request.
    let request = store_handle(&db)
        .read(|tx| tx.device_request_by_id("dev-patient"))
        .expect("query request")
        .expect("request present");
    assert_eq!(request.state.status(), RequestStatus::Approved);
    assert_eq!(
        request
            .state
            .approval()
            .and_then(|approval| approval.patient.as_deref()),
        Some("ada")
    );
    // The grant holds the limit, not whom the token is for.
    let grants = store_handle(&db)
        .read(|tx| tx.all_grants())
        .expect("query grants");
    assert!(
        matches!(
            grants.as_slice(),
            [Grant::DeviceCode(grant)] if grant.patient_limit
                == PatientLimit::Patients(["ada", "grace"].map(str::to_owned).into())
        ),
        "{grants:?}"
    );
}

/// Device-flow consent is expandable: the Owner approving a device may grant
/// scopes the device never requested, up to the client's `allowed_scopes`.
/// The code flow stays clamped to the requested scopes, so a third-party app
/// can't widen its own grant; `device_consent_clamps_granted_scopes_to_client_allowed`
/// holds the allowed-scopes ceiling.
#[tokio::test]
async fn device_consent_allows_expansion_beyond_requested() {
    let (g, owner_token, db) = spin_up();
    // The client is allowed both read and write.
    seed_client_with_redirect(
        &db,
        "device-client",
        "https://app.example/cb",
        &["read", "write"],
    );
    // ...but the device requested only `read`.
    plant_device_request(
        &store_handle(&db),
        "device-client",
        "dev-expand",
        &["read"],
        RequestStatus::Pending,
        Utc::now() + Duration::minutes(5),
    );

    // The Owner grants the un-requested-but-allowed `write` on top of `read`.
    let approve = build_request(
        Request::post("/authorization/devices/WILD-FLWR/approve")
            .header("host", "127.0.0.1")
            .header("authorization", format!("Bearer {owner_token}"))
            .header("content-type", "application/json"),
        Body::from(r#"{"approvedScopes":["read","write"]}"#),
    );
    let res = g.router.clone().oneshot(approve).await.expect("oneshot");
    assert_eq!(res.status(), StatusCode::OK);
    assert_eq!(
        body_json(res.into_body()).await,
        serde_json::json!({ "status": "approved" })
    );

    // The expansion is persisted onto the grant — `write` was never requested.
    let request = store_handle(&db)
        .read(|tx| tx.device_request_by_id("dev-expand"))
        .expect("query request")
        .expect("request present");
    let granted = &request
        .state
        .approval()
        .expect("granted scopes")
        .granted_scopes;
    assert!(granted.contains(&"read".to_string()));
    assert!(granted.contains(&"write".to_string()));
}

/// The device-authorization request carries the human-chosen `device_name`
/// extension end to end: minted at `/oauth/device_authorization`, stored on the
/// request, and surfaced (alongside the client's `allowedScopes` expansion
/// envelope) on the `/authorization/devices/{userCode}` consent prompt.
#[tokio::test]
async fn device_authorization_carries_device_name_to_consent() {
    let (g, owner_token, db) = spin_up();
    seed_test_client(&db);
    // Start the flow with a device name (URL-encoded, includes a space + apostrophe).
    let start = build_request(
        Request::post("/oauth/device_authorization")
            .header("content-type", "application/x-www-form-urlencoded"),
        Body::from(
            "client_id=integration-test-app&scope=system%2F*.cruds&device_name=Ada%27s%20laptop",
        ),
    );
    let res = g.router.clone().oneshot(start).await.expect("oneshot");
    assert_eq!(res.status(), StatusCode::OK);
    let user_code = body_json(res.into_body()).await["user_code"]
        .as_str()
        .expect("user_code")
        .to_string();

    // The consent prompt surfaces the device name and a non-empty expansion envelope.
    let get = build_request(
        Request::get(format!("/authorization/devices/{user_code}"))
            .header("host", "127.0.0.1")
            .header("authorization", format!("Bearer {owner_token}")),
        Body::empty(),
    );
    let res = g.router.clone().oneshot(get).await.expect("oneshot");
    assert_eq!(res.status(), StatusCode::OK);
    let consent = body_json(res.into_body()).await;
    assert_eq!(consent["deviceName"], "Ada's laptop");
    assert!(consent["allowedScopes"]
        .as_array()
        .expect("allowedScopes array")
        .iter()
        .any(|scope| scope == "system/*.cruds"));
}

/// When a device-code client doesn't name itself, a friendly name is inferred
/// from its `User-Agent` and surfaced on the consent prompt (and later keyed on
/// by the durable grant). A browser-shaped UA becomes "Browser on OS".
#[tokio::test]
async fn device_authorization_infers_device_name_from_user_agent_when_unnamed() {
    let (g, owner_token, db) = spin_up();
    seed_test_client(&db);
    // No `device_name` in the body — only a browser User-Agent.
    let start = build_request(
        Request::post("/oauth/device_authorization")
            .header("content-type", "application/x-www-form-urlencoded")
            .header("user-agent", CHROME_MAC_USER_AGENT),
        Body::from("client_id=integration-test-app&scope=system%2F*.cruds"),
    );
    let res = g.router.clone().oneshot(start).await.expect("oneshot");
    assert_eq!(res.status(), StatusCode::OK);
    let user_code = body_json(res.into_body()).await["user_code"]
        .as_str()
        .expect("user_code")
        .to_string();

    let get = build_request(
        Request::get(format!("/authorization/devices/{user_code}"))
            .header("host", "127.0.0.1")
            .header("authorization", format!("Bearer {owner_token}")),
        Body::empty(),
    );
    let res = g.router.clone().oneshot(get).await.expect("oneshot");
    assert_eq!(res.status(), StatusCode::OK);
    assert_eq!(
        body_json(res.into_body()).await["deviceName"],
        "Chrome on macOS"
    );
}

/// A client-supplied `device_name` is never overridden by the User-Agent
/// inference — the explicit name wins even when a recognizable UA is present.
#[tokio::test]
async fn explicit_device_name_wins_over_user_agent_inference() {
    let (g, owner_token, db) = spin_up();
    seed_test_client(&db);
    let start = build_request(
        Request::post("/oauth/device_authorization")
            .header("content-type", "application/x-www-form-urlencoded")
            .header("user-agent", CHROME_MAC_USER_AGENT),
        Body::from(
            "client_id=integration-test-app&scope=system%2F*.cruds&device_name=Ada%27s%20laptop",
        ),
    );
    let res = g.router.clone().oneshot(start).await.expect("oneshot");
    assert_eq!(res.status(), StatusCode::OK);
    let user_code = body_json(res.into_body()).await["user_code"]
        .as_str()
        .expect("user_code")
        .to_string();

    let get = build_request(
        Request::get(format!("/authorization/devices/{user_code}"))
            .header("host", "127.0.0.1")
            .header("authorization", format!("Bearer {owner_token}")),
        Body::empty(),
    );
    let res = g.router.clone().oneshot(get).await.expect("oneshot");
    assert_eq!(res.status(), StatusCode::OK);
    assert_eq!(
        body_json(res.into_body()).await["deviceName"],
        "Ada's laptop"
    );
}

/// The settings approver may rename the device before approving — the adjusted
/// `deviceName` on the approve body is persisted onto the request (`COALESCE`d,
/// so an omitted name leaves the stored one intact).
#[tokio::test]
async fn device_consent_approver_can_adjust_device_name() {
    let (g, owner_token, db) = spin_up();
    seed_client_with_redirect(&db, "device-client", "https://app.example/cb", &["read"]);
    plant_device_request(
        &store_handle(&db),
        "device-client",
        "dev-rename",
        &["read"],
        RequestStatus::Pending,
        Utc::now() + Duration::minutes(5),
    );

    let approve = build_request(
        Request::post("/authorization/devices/WILD-FLWR/approve")
            .header("host", "127.0.0.1")
            .header("authorization", format!("Bearer {owner_token}"))
            .header("content-type", "application/json"),
        Body::from(r#"{"approvedScopes":["read"],"deviceName":"Reception iPad"}"#),
    );
    let res = g.router.clone().oneshot(approve).await.expect("oneshot");
    assert_eq!(res.status(), StatusCode::OK);

    let request = store_handle(&db)
        .read(|tx| tx.device_request_by_id("dev-rename"))
        .expect("query request")
        .expect("request present");
    assert_eq!(request.device_name.as_deref(), Some("Reception iPad"));
}

/// Approving a device-code consent records a standing device grant, the record
/// the Owner's list of authorized devices shows, and the family the device's
/// `offline_access` token starts links back to that grant. This is the device
/// half of "a refresh family names the grant that earned it";
/// `offline_access_issues_rotating_refresh_token` is the code-flow half.
#[tokio::test]
async fn device_approval_mints_durable_grant_and_links_refresh_family() {
    let (g, owner_token, db) = spin_up();
    seed_client_with_redirect(
        &db,
        "device-client",
        "https://app.example/cb",
        &["read", "offline_access"],
    );
    plant_device_request(
        &store_handle(&db),
        "device-client",
        "dev-durable",
        &["read", "offline_access"],
        RequestStatus::Pending,
        Utc::now() + Duration::minutes(5),
    );

    // Approve, naming the device.
    let approve = build_request(
        Request::post("/authorization/devices/WILD-FLWR/approve")
            .header("host", "127.0.0.1")
            .header("authorization", format!("Bearer {owner_token}"))
            .header("content-type", "application/json"),
        Body::from(r#"{"approvedScopes":["read","offline_access"],"deviceName":"Reception iPad"}"#),
    );
    let res = g.router.clone().oneshot(approve).await.expect("oneshot");
    assert_eq!(res.status(), StatusCode::OK);

    // The standing device grant shows in the access index as the `device_code`
    // union variant, titled by its deviceName.
    let res = g
        .router
        .clone()
        .oneshot(build_request(
            Request::get("/authorization/grants")
                .header("host", "127.0.0.1")
                .header("authorization", format!("Bearer {owner_token}")),
            Body::empty(),
        ))
        .await
        .expect("oneshot");
    assert_eq!(res.status(), StatusCode::OK);
    let grants = body_json(res.into_body()).await;
    let device_grant = grants
        .as_array()
        .expect("grants array")
        .iter()
        .find(|grant| grant["grantType"] == "device_code")
        .expect("a device grant was minted");
    assert_eq!(device_grant["deviceName"], "Reception iPad");
    assert_eq!(device_grant["clientId"], "device-client");
    let scopes = device_grant["scopes"].as_array().expect("scopes array");
    assert!(scopes.iter().any(|scope| scope == "read"));
    assert!(scopes.iter().any(|scope| scope == "offline_access"));

    // Redeeming the device_code issues the offline_access refresh token, whose
    // family links back to the device grant just minted.
    let body = "grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Adevice_code&\
                client_id=device-client&device_code=dev-durable";
    let res = post_form(&g.router, "/oauth/token", body).await;
    assert_eq!(res.status(), StatusCode::OK);
    let refresh = body_json(res.into_body()).await["refresh_token"]
        .as_str()
        .expect("offline_access refresh token")
        .to_string();

    let (_, family) = store_handle(&db)
        .read(|tx| tx.refresh_token_with_family_by_hash(&token_storage_hash(&refresh)))
        .expect("family query")
        .expect("family present");
    assert_eq!(
        family.grant_id.as_deref(),
        Some(device_grant["id"].as_str().expect("grant id")),
    );
}

/// Each rotation of the refresh family a device grant earned marks the grant
/// used: the Owner's grant list shows no `lastUsedAt` once the device has
/// claimed its first tokens, and the rotation's instant after a refresh.
#[tokio::test]
async fn a_device_refresh_stamps_its_grant_s_last_use() {
    let (g, owner_token, db) = spin_up();
    seed_client_with_redirect(
        &db,
        "device-client",
        "https://app.example/cb",
        &["read", "offline_access"],
    );
    plant_device_request(
        &store_handle(&db),
        "device-client",
        "dev-used",
        &["read", "offline_access"],
        RequestStatus::Pending,
        Utc::now() + Duration::minutes(5),
    );
    let approve = build_request(
        Request::post("/authorization/devices/WILD-FLWR/approve")
            .header("host", "127.0.0.1")
            .header("authorization", format!("Bearer {owner_token}"))
            .header("content-type", "application/json"),
        Body::from(r#"{"approvedScopes":["read","offline_access"],"deviceName":"Reception iPad"}"#),
    );
    let res = g.router.clone().oneshot(approve).await.expect("oneshot");
    assert_eq!(res.status(), StatusCode::OK);
    let body = "grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Adevice_code&\
                client_id=device-client&device_code=dev-used";
    let res = post_form(&g.router, "/oauth/token", body).await;
    assert_eq!(res.status(), StatusCode::OK);
    let refresh = body_json(res.into_body()).await["refresh_token"]
        .as_str()
        .expect("offline_access refresh token")
        .to_string();
    let last_used_at = || async {
        let res = g
            .router
            .clone()
            .oneshot(owner_grants_probe(&owner_token))
            .await
            .expect("oneshot");
        assert_eq!(res.status(), StatusCode::OK);
        body_json(res.into_body())
            .await
            .as_array()
            .expect("grants array")
            .iter()
            .find(|grant| grant["grantType"] == "device_code")
            .expect("the device grant")["lastUsedAt"]
            .clone()
    };
    assert_eq!(last_used_at().await, Value::Null);

    let before = Utc::now();
    let res = g
        .router
        .clone()
        .oneshot(build_request(
            Request::post("/oauth/token")
                .header("content-type", "application/x-www-form-urlencoded"),
            Body::from(format!(
                "grant_type=refresh_token&client_id=device-client&refresh_token={refresh}"
            )),
        ))
        .await
        .expect("oneshot");
    assert_eq!(res.status(), StatusCode::OK);

    let stamped: chrono::DateTime<Utc> = last_used_at()
        .await
        .as_str()
        .expect("lastUsedAt is set")
        .parse()
        .expect("an RFC 3339 instant");
    assert!(stamped >= before && stamped <= Utc::now());
}

/// A client restricted to a grant-type subset is refused a grant outside it
/// (RFC 6749 §5.2 `unauthorized_client`). Here a code-only client is rejected
/// at the refresh-token grant before any token lookup.
#[tokio::test]
async fn token_endpoint_rejects_grant_outside_client_allow_list() {
    let (g, _owner_token, db) = spin_up();
    store_handle(&db)
        .write(|tx| {
            tx.upsert_client(&Client {
                client_id: "code-only".to_string(),
                name: "Code-only client".to_string(),
                kind: ClientKind::Public,
                redirect_uris: vec![Url::parse("https://app.example/cb").unwrap()],
                allowed_scopes: vec!["read".to_string(), "offline_access".to_string()],
                allowed_grant_types: vec![AllowedGrantType::AuthorizationCode],
                secret_hash: None,
                registered_at: Utc::now(),
                disabled_at: None,
                registration_source: RegistrationSource::TrustedOnFirstUse,
                software_id: None,
                initiate_login_uri: None,
                logo_uri: None,
                refresh_policy: CEILING_ONLY_REFRESH_POLICY,
            })
        })
        .expect("register code-only client");

    let res = post_form(
        &g.router,
        "/oauth/token",
        "grant_type=refresh_token&client_id=code-only&refresh_token=whatever",
    )
    .await;
    assert_eq!(res.status(), StatusCode::BAD_REQUEST);
    assert_eq!(
        body_json(res.into_body()).await["error"],
        "unauthorized_client"
    );
}

/// RFC 6749 §5.1/§5.2 (inherited by RFC 8628 §3.4): the
/// `/oauth/device_authorization` response suppresses caching just like the
/// token endpoint's.
#[tokio::test]
async fn device_authorization_sets_cache_suppression_headers() {
    let (g, _owner_token, db) = spin_up();
    seed_test_client(&db);
    let res = post_form(
        &g.router,
        "/oauth/device_authorization",
        "client_id=integration-test-app&scope=system%2F*.cruds",
    )
    .await;
    assert_eq!(res.status(), StatusCode::OK);
    assert_eq!(
        res.headers()
            .get("cache-control")
            .map(|v| v.to_str().unwrap()),
        Some("no-store")
    );
    assert_eq!(
        res.headers().get("pragma").map(|v| v.to_str().unwrap()),
        Some("no-cache")
    );
}

/// Granting `offline_access` issues a rotating refresh token, and the full
/// rotation contract holds: redeeming swaps generations, replaying a consumed
/// generation revokes the whole family (OAuth 2.1 rotation semantics), so the
/// rotated-to token dies with it. The family records the app's standing
/// grant.
#[tokio::test]
#[allow(clippy::too_many_lines)]
async fn offline_access_issues_rotating_refresh_token() {
    let (g, owner_token, db) = spin_up();
    seed_client_with_redirect(
        &db,
        "test-app",
        "https://app.example/cb",
        &["read", "offline_access"],
    );
    let request_id = authorize_and_approve(
        &g,
        &owner_token,
        &db.paired_browser_token,
        "test-app",
        "read%20offline_access",
        r#"{"approvedScopes":["read","offline_access"],"patientLimit":{"kind":"patients","ids":[]},"acknowledgedRegistrationChange":false,"acknowledgedPatientAccessWidening":false}"#,
    )
    .await;

    // Pull the redeemable code off the status poll, then redeem it.
    let res = get_authorization_status(&g.router, &db.paired_browser_token, &request_id).await;
    assert_eq!(res.status(), StatusCode::OK);
    let status = body_json(res.into_body()).await;
    let redirect = status["redirect"].as_str().expect("redirect");
    let code = Url::parse(redirect)
        .expect("redirect url")
        .query_pairs()
        .find(|(k, _)| k == "code")
        .map(|(_, v)| v.into_owned())
        .expect("code param");
    let body = format!(
        "grant_type=authorization_code&client_id=test-app&code={code}&\
         code_verifier={CODE_VERIFIER}&redirect_uri=https%3A%2F%2Fapp.example%2Fcb"
    );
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
    let token = body_json(res.into_body()).await;
    assert_eq!(token["scope"], "read offline_access");
    let first_refresh = token["refresh_token"]
        .as_str()
        .expect("refresh_token present with offline_access")
        .to_string();

    // The minted family records the authorization-code grant that authorized
    // it, as a device family records its device grant.
    {
        let store = store_handle(&db);
        let grant = store
            .read(|tx| {
                tx.grant_by_client_and_redirect(
                    "test-app",
                    &Url::parse("https://app.example/cb").unwrap(),
                )
            })
            .expect("grant query")
            .expect("code grant minted at approval");
        let (_, family) = store
            .read(|tx| tx.refresh_token_with_family_by_hash(&token_storage_hash(&first_refresh)))
            .expect("family query")
            .expect("family present");
        assert_eq!(family.grant_id.as_deref(), Some(grant.id.as_str()));
    }

    // Redeem the refresh token: fresh access token + the next generation.
    let body = format!("grant_type=refresh_token&client_id=test-app&refresh_token={first_refresh}");
    let res = g
        .router
        .clone()
        .oneshot(build_request(
            Request::post("/oauth/token")
                .header("content-type", "application/x-www-form-urlencoded"),
            Body::from(body.clone()),
        ))
        .await
        .expect("oneshot");
    assert_eq!(res.status(), StatusCode::OK);
    let refreshed = body_json(res.into_body()).await;
    assert_eq!(refreshed["token_type"], "Bearer");
    assert_eq!(refreshed["scope"], "read offline_access");
    assert!(!refreshed["access_token"]
        .as_str()
        .expect("access_token")
        .is_empty());
    let second_refresh = refreshed["refresh_token"]
        .as_str()
        .expect("rotated refresh_token")
        .to_string();
    assert_ne!(second_refresh, first_refresh);

    // Replaying the consumed generation is treated as theft …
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
    assert_eq!(res.status(), StatusCode::BAD_REQUEST);
    assert_eq!(
        body_json(res.into_body()).await,
        serde_json::json!({
            "error": "invalid_grant",
            "error_description": "Refresh token has been revoked",
        })
    );

    // … which kills the whole family: the rotated-to token is dead too. The
    // family is expired in place (not deleted), so it reports as expired.
    let body =
        format!("grant_type=refresh_token&client_id=test-app&refresh_token={second_refresh}");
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
    assert_eq!(res.status(), StatusCode::BAD_REQUEST);
    assert_eq!(
        body_json(res.into_body()).await,
        serde_json::json!({
            "error": "invalid_grant",
            "error_description": "Refresh token has expired",
        })
    );
}

/// A refresh token past its family's absolute deadline is `invalid_grant`.
/// The rows survive the attempt — natural deadline passage writes nothing.
#[tokio::test]
async fn expired_refresh_token_family_is_rejected() {
    let (g, _owner_token, db) = spin_up();
    seed_client_with_redirect(
        &db,
        "test-app",
        "https://app.example/cb",
        &["read", "offline_access"],
    );
    let store = store_handle(&db);
    plant_refresh_token(
        &store,
        "stale-token",
        "test-app",
        Utc::now() - Duration::days(1),
    );

    let res = post_form(
        &g.router,
        "/oauth/token",
        "grant_type=refresh_token&client_id=test-app&refresh_token=stale-token",
    )
    .await;
    assert_eq!(res.status(), StatusCode::BAD_REQUEST);
    assert_eq!(
        body_json(res.into_body()).await,
        serde_json::json!({
            "error": "invalid_grant",
            "error_description": "Refresh token has expired",
        })
    );
    let (row, _family) = store
        .read(|tx| tx.refresh_token_with_family_by_hash(&token_storage_hash("stale-token")))
        .expect("query")
        .expect("row kept");
    assert_eq!(row.consumed_at, None);
}

/// A refresh token presented by a different registered client is rejected
/// exactly like an unknown token (RFC 6749 §6 client binding) — and the
/// mismatch does NOT revoke the rightful owner's family.
#[tokio::test]
async fn refresh_token_is_bound_to_issuing_client() {
    let (g, _owner_token, db) = spin_up();
    seed_client_with_redirect(&db, "owner-app", "https://app.example/cb", &["read"]);
    seed_client_with_redirect(&db, "other-app", "https://other.example/cb", &["read"]);
    let store = store_handle(&db);
    plant_refresh_token(
        &store,
        "owned-token",
        "owner-app",
        Utc::now() + Duration::days(30),
    );

    let res = post_form(
        &g.router,
        "/oauth/token",
        "grant_type=refresh_token&client_id=other-app&refresh_token=owned-token",
    )
    .await;
    assert_eq!(res.status(), StatusCode::BAD_REQUEST);
    assert_eq!(
        body_json(res.into_body()).await,
        serde_json::json!({
            "error": "invalid_grant",
            "error_description": "Invalid refresh_token parameter",
        })
    );
    // The rightful owner's token is untouched — still live.
    let (row, _family) = store
        .read(|tx| tx.refresh_token_with_family_by_hash(&token_storage_hash("owned-token")))
        .expect("query")
        .expect("row present");
    assert_eq!(row.consumed_at, None);
}

/// Revoking a grant on the Owner surface also kills the client's refresh
/// tokens: every refresh family of that client has its deadline pulled back
/// to the revocation and its live token stamped consumed, and the rows stay
/// for the audit trail.
#[tokio::test]
async fn revoking_grant_revokes_refresh_tokens() {
    let (g, owner_token, db) = spin_up();
    seed_client_with_redirect(
        &db,
        "test-app",
        "https://app.example/cb",
        &["read", "offline_access"],
    );
    authorize_and_approve(
        &g,
        &owner_token,
        &db.paired_browser_token,
        "test-app",
        "read",
        r#"{"approvedScopes":["read"],"patientLimit":{"kind":"patients","ids":[]},"acknowledgedRegistrationChange":false,"acknowledgedPatientAccessWidening":false}"#,
    )
    .await;
    let store = store_handle(&db);
    plant_refresh_token(
        &store,
        "standing-token",
        "test-app",
        Utc::now() + Duration::days(30),
    );

    // Find the grant id on the Owner surface, then revoke it.
    let res = g
        .router
        .clone()
        .oneshot(build_request(
            Request::get("/authorization/grants")
                .header("host", "127.0.0.1")
                .header("authorization", format!("Bearer {owner_token}")),
            Body::empty(),
        ))
        .await
        .expect("oneshot");
    let grants = body_json(res.into_body()).await;
    let grant_id = grants[0]["id"].as_str().expect("grant id").to_string();
    let res = g
        .router
        .clone()
        .oneshot(build_request(
            Request::delete(format!("/authorization/grants/{grant_id}"))
                .header("host", "127.0.0.1")
                .header("authorization", format!("Bearer {owner_token}")),
            Body::empty(),
        ))
        .await
        .expect("oneshot");
    assert_eq!(res.status(), StatusCode::NO_CONTENT);

    // Soft-revoked: the rows survive for audit, but the family's deadline is
    // pulled back and the live token is stamped consumed — and redeeming it
    // reports the family as expired.
    let (token, family) = store
        .read(|tx| tx.refresh_token_with_family_by_hash(&token_storage_hash("standing-token")))
        .expect("query")
        .expect("rows kept");
    assert!(family.expires_at <= Utc::now());
    assert!(token.consumed_at.is_some());
    let res = post_form(
        &g.router,
        "/oauth/token",
        "grant_type=refresh_token&client_id=test-app&refresh_token=standing-token",
    )
    .await;
    assert_eq!(res.status(), StatusCode::BAD_REQUEST);
    assert_eq!(
        body_json(res.into_body()).await,
        serde_json::json!({
            "error": "invalid_grant",
            "error_description": "Refresh token has expired",
        })
    );
}
