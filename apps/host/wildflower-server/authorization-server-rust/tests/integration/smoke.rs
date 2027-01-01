//! Smoke tests: the JWKS publishes the seeded key's public half, the layerable
//! bearer gate exempts exactly the paths it is given, and the `/authorization`
//! surface answers `401` without a bearer and the Owner's data with one.

use crate::common::*;

/// The JWKS publishes the seeded key's public half, for verifying only, and
/// no private component.
#[tokio::test]
async fn jwks_endpoint_returns_seeded_key() {
    let (g, _owner_token, _db) = spin_up();
    let req = build_request(Request::get("/.well-known/jwks.json"), Body::empty());
    let res = g.router.oneshot(req).await.expect("oneshot");
    assert_eq!(res.status(), StatusCode::OK);
    let body = body_json(res.into_body()).await;
    // The kid/n/e are key-material-derived, so thread them through from the
    // actual key; everything else (kty/alg/key_ops and — crucially — the
    // *absence* of any private field like d/p/q) is pinned by comparing the
    // entire body against one literal.
    let key = &body["keys"][0];
    let kid = key["kid"].clone();
    let n = key["n"].clone();
    let e = key["e"].clone();
    assert_eq!(
        body,
        serde_json::json!({
            "keys": [{
                "kid": kid,
                "kty": "RSA",
                "alg": "RS256",
                "key_ops": ["verify"],
                "n": n,
                "e": e,
            }]
        })
    );
}

/// The bearer gate serves an exempt path without a token, and gates a path
/// that only shares its prefix and every other path.
#[tokio::test]
async fn bearer_gate_exempts_listed_paths_but_gates_the_rest() {
    use axum::routing::get;
    use axum::Router;
    use wildflowerhealthio_authorization_server::authorization_server_auth_middleware;

    let (g, _owner_token, _db) = spin_up();
    // A trivial downstream router wrapped in the bearer gate with only the
    // discovery path exempted — exercises the real middleware wiring (full path,
    // exact match) rather than just the `is_exempt` helper.
    let inner = Router::new()
        .route("/metadata", get(|| async { "ok" }))
        .route("/metadata-x", get(|| async { "ok" }))
        .route("/Patient", get(|| async { "ok" }));
    let gated = inner.layer(authorization_server_auth_middleware(
        g.state.clone(),
        &["/metadata"],
    ));

    let status = |path: &'static str| {
        let gated = gated.clone();
        async move {
            gated
                .oneshot(Request::get(path).body(Body::empty()).unwrap())
                .await
                .expect("oneshot")
                .status()
        }
    };

    // Exempt path: served without any bearer token.
    assert_eq!(status("/metadata").await, StatusCode::OK);
    // A path that merely shares a prefix is NOT exempt — still gated.
    assert_eq!(status("/metadata-x").await, StatusCode::UNAUTHORIZED);
    // A normal resource path is gated — 401 without a token.
    assert_eq!(status("/Patient").await, StatusCode::UNAUTHORIZED);
}

/// Listing grants without a bearer is `401`.
#[tokio::test]
async fn access_grants_without_auth_returns_401() {
    let (g, _owner_token, _db) = spin_up();
    let req = build_request(Request::get("/authorization/grants"), Body::empty());
    let res = g.router.oneshot(req).await.expect("oneshot");
    assert_eq!(res.status(), StatusCode::UNAUTHORIZED);
}

/// A `401` from the session gate carries RFC 6750 §3's `WWW-Authenticate`
/// challenge: a bare one for a request with no token, and `invalid_token` for
/// one whose token is refused.
#[tokio::test]
async fn a_401_carries_a_bearer_challenge() {
    let (g, _owner_token, _db) = spin_up();
    for (request, challenge) in [
        (
            build_request(Request::get("/authorization/grants"), Body::empty()),
            r#"Bearer realm="wildflower-authorization""#,
        ),
        (
            owner_grants_probe("not-a-token"),
            r#"Bearer realm="wildflower-authorization", error="invalid_token""#,
        ),
    ] {
        let res = g.router.clone().oneshot(request).await.expect("oneshot");
        assert_eq!(res.status(), StatusCode::UNAUTHORIZED);
        assert_eq!(res.headers()["www-authenticate"], challenge);
    }
}

/// The Owner's token lists the grants: none, on a fresh server.
#[tokio::test]
async fn access_grants_with_owner_token_returns_empty_list() {
    let (g, owner_token, _db) = spin_up();
    let req = build_request(
        Request::get("/authorization/grants")
            .header("host", "127.0.0.1")
            .header("authorization", format!("Bearer {owner_token}")),
        Body::empty(),
    );
    let res = g.router.oneshot(req).await.expect("oneshot");
    assert_eq!(res.status(), StatusCode::OK);
    let body = body_json(res.into_body()).await;
    assert_eq!(body, serde_json::json!([]));
}

/// `GET /authorization/grants` with `token`.
async fn access_grants_status(g: &AuthorizationServer, token: &str) -> StatusCode {
    let req = build_request(
        Request::get("/authorization/grants")
            .header("host", "127.0.0.1")
            .header("authorization", format!("Bearer {token}")),
        Body::empty(),
    );
    g.router
        .clone()
        .oneshot(req)
        .await
        .expect("oneshot")
        .status()
}

/// A token minted for this server is accepted.
#[tokio::test]
async fn a_token_for_this_server_passes() {
    let (g, _owner_token, db) = spin_up();
    let owner_scopes: Vec<String> = wildflowerhealthio_authorization_server::owner_scopes();
    let owner_scopes: Vec<&str> = owner_scopes.iter().map(String::as_str).collect();
    let token = mint_scoped_token(&db, &owner_scopes);
    assert_eq!(access_grants_status(&g, &token).await, StatusCode::OK);
}

/// A token another server minted is refused, owner scopes and all, even signed
/// with a key this server holds: its `iss` and `aud` name the other server.
/// So is a token naming another server as only one of the two, and one whose
/// `aud` is a path under this server's origin.
#[tokio::test]
async fn a_token_not_naming_this_server_as_iss_and_aud_is_rejected() {
    let (g, _owner_token, db) = spin_up();
    let other_server = "https://lab.relay.example";
    let path_under_origin = format!("{SERVER_ORIGIN}/fhir-r4");
    let owner_scopes: Vec<String> = wildflowerhealthio_authorization_server::owner_scopes();
    let owner_scopes: Vec<&str> = owner_scopes.iter().map(String::as_str).collect();
    for (issuer, audience) in [
        (other_server, other_server),
        (other_server, SERVER_ORIGIN),
        (SERVER_ORIGIN, other_server),
        (SERVER_ORIGIN, path_under_origin.as_str()),
    ] {
        let token = mint_token_naming(&db, &owner_scopes, issuer, audience);
        assert_eq!(
            access_grants_status(&g, &token).await,
            StatusCode::UNAUTHORIZED,
            "iss {issuer}, aud {audience}"
        );
    }
}

/// Reading a grant id that names no grant is `404 GrantNotFound`.
#[tokio::test]
async fn get_unknown_grant_returns_404() {
    let (g, owner_token, _db) = spin_up();
    let req = build_request(
        Request::get("/authorization/grants/nope")
            .header("host", "127.0.0.1")
            .header("authorization", format!("Bearer {owner_token}")),
        Body::empty(),
    );
    let res = g.router.oneshot(req).await.expect("oneshot");
    assert_eq!(res.status(), StatusCode::NOT_FOUND);
    let body = body_json(res.into_body()).await;
    assert_eq!(body["error"], "GrantNotFound");
}
