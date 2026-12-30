//! The site's axum router: every route the relay serves on its local
//! hostnames.

use std::sync::Arc;
use std::time::Duration;

use axum::extract::{Request, State};
use axum::http::{header, HeaderValue, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::Json;
use wildflowerhealthio_rathole_settings::{PublicRatholeSettings, TunnelHost};
use wildflowerhealthio_shared_structures::health_check::{health_router, AlwaysHealthy};

use super::signature::{require_signature, SignedBy, Verifier};
use super::{admin, admin_ui, claim};
use crate::live_bindings::state::TunnelRegistry;

/// `GET /rathole` changes only when the relay restarts with a new
/// environment, so clients may reuse it for a minute.
const RATHOLE_CACHE_CONTROL: &str = "public, max-age=60";

/// The site's `Strict-Transport-Security`; see
/// [`with_strict_transport_security`].
const STRICT_TRANSPORT_SECURITY: &str = "max-age=31536000";

/// How long the site waits for a request's body and its answer, once the
/// head has arrived.
const REQUEST_DEADLINE: Duration = Duration::from_secs(30);

/// - `GET /health`: `200 {"status":"pass"}` while the relay is up to answer.
/// - `GET /rathole`: `rathole_settings` as JSON, without authentication.
/// - `GET /me`: the signing tunnel's [`TunnelHost`], for a request signed
///   with a tunnel's token (see [`super::signature`]); `401` otherwise.
/// - With `admin`, the admin API on `admin.<domain>` (see [`super::admin`]),
///   and the admin UI that calls it, at `/` there (see [`super::admin_ui`]).
///   The UI's catch-all path loses to every route above. Also `POST /claim`,
///   which redeems a claim code the admin API issued for a tunnel's name,
///   token and `rathole_settings`, the tunnel's it names or a new one's,
///   without authentication (see [`super::claim`]).
///
/// Every route produces its answer within [`REQUEST_DEADLINE`] of the
/// request head arriving, or the answer is `408`, and every answer carries
/// `Strict-Transport-Security`.
pub(super) fn router(
    rathole_settings: PublicRatholeSettings,
    verifier: Arc<Verifier>,
    admin: Option<Arc<TunnelRegistry>>,
) -> axum::Router {
    let router = axum::Router::new()
        .route("/me", get(me))
        .route_layer(middleware::from_fn_with_state(
            Arc::clone(&verifier),
            require_signature,
        ))
        .route("/rathole", get(rathole))
        .with_state(Arc::new(rathole_settings.clone()))
        .merge(health_router(Arc::new(AlwaysHealthy)));
    let router = match admin {
        Some(tunnels) => {
            let admin_hostname: Arc<str> = tunnels.admin_hostname().into();
            router
                .merge(claim::router(&tunnels, rathole_settings))
                .merge(admin::router(tunnels, verifier))
                .merge(admin_ui::router(admin_hostname))
        }
        None => router,
    };
    router
        .layer(middleware::from_fn(within_request_deadline))
        .layer(middleware::map_response(with_strict_transport_security))
}

/// Tell the browser to reach the site's hostnames over HTTPS only, for a
/// year. Not `includeSubDomains`: the subdomains are the tunnels, other
/// people's servers, which serve what they choose.
async fn with_strict_transport_security(mut response: Response) -> Response {
    response.headers_mut().insert(
        header::STRICT_TRANSPORT_SECURITY,
        HeaderValue::from_static(STRICT_TRANSPORT_SECURITY),
    );
    response
}

/// Answer `request` within [`REQUEST_DEADLINE`], or `408` and close the
/// connection. hyper's own timer covers only the request head, so this is
/// what bounds reading the body, for every route that reads one. It bounds
/// the route's own work too, so a route that ran that long would also be
/// answered `408`; none comes close. It ends when the route returns its
/// response: writing the response to the client is not bounded, since
/// hyper's HTTP/1 server has no write timeout.
async fn within_request_deadline(request: Request, next: Next) -> Response {
    match tokio::time::timeout(REQUEST_DEADLINE, next.run(request)).await {
        Ok(response) => response,
        Err(_) => (StatusCode::REQUEST_TIMEOUT, [(header::CONNECTION, "close")]).into_response(),
    }
}

async fn rathole(State(rathole_settings): State<Arc<PublicRatholeSettings>>) -> impl IntoResponse {
    (
        [(header::CACHE_CONTROL, RATHOLE_CACHE_CONTROL)],
        Json(PublicRatholeSettings::clone(&rathole_settings)),
    )
}

async fn me(
    State(rathole_settings): State<Arc<PublicRatholeSettings>>,
    signed_by: SignedBy,
) -> Response {
    match signed_by {
        SignedBy::Tunnel(tunnel_name) => Json(TunnelHost {
            public_host: format!("{tunnel_name}.{}", rathole_settings.domain),
            tunnel_name,
        })
        .into_response(),
        SignedBy::Admin => StatusCode::UNAUTHORIZED.into_response(),
    }
}

#[cfg(test)]
mod tests {
    use axum::body::Body;
    use axum::http::{Request, StatusCode};
    use http_body_util::BodyExt;
    use tower::ServiceExt;

    use super::*;
    use crate::domain::Tunnel;
    use crate::live_bindings::{LiveTunnelTokensReissuer, LiveTunnelsCreator, LiveTunnelsDeleter};
    use crate::served::ServedTunnels;
    use crate::settings::{RelaySettings, Secret};
    use crate::site::signature::tests::signed_request;
    use crate::site::signature::unix_now;
    use crate::test_support::{admin, registry};

    #[tokio::test]
    async fn rathole_serves_the_settings_from_the_environment() {
        let env = [
            ("WILDFLOWER_RELAY_DOMAIN", "relay.example.com"),
            (
                "WILDFLOWER_RELAY_NOISE_PRIVATE_KEY",
                // From `rathole --genkey` (rathole 0.5.0).
                "HY1kqeX1WAAysgpriYop7NW/Yw7KAO//EdEBs8qxv7I=",
            ),
            ("WILDFLOWER_RELAY_CONTROL_ADDR", "0.0.0.0:7000"),
        ];
        let settings = RelaySettings::from_lookup(|name| {
            env.iter()
                .find(|(key, _)| *key == name)
                .map(|(_, value)| (*value).to_owned())
        })
        .expect("settings");

        let response = router(
            settings.public_rathole_settings(),
            Arc::new(Verifier::new(Arc::default(), None)),
            None,
        )
        .oneshot(
            Request::builder()
                .uri("/rathole")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let headers = response.headers();
        assert_eq!(headers[header::CONTENT_TYPE], "application/json");
        assert_eq!(headers[header::CACHE_CONTROL], RATHOLE_CACHE_CONTROL);
        let body = response.into_body().collect().await.unwrap().to_bytes();
        let served: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(
            served,
            serde_json::json!({
                "remote_addr": "relay.example.com:7000",
                "transport": "noise",
                "noise_pattern": "Noise_NK_25519_ChaChaPoly_BLAKE2s",
                "public_key": "24cva5FBfzidZjaSQl4dyqGfuzDspKWe+koxXAVIQkM=",
                "domain": "relay.example.com",
            })
        );
    }

    fn rathole_settings() -> PublicRatholeSettings {
        PublicRatholeSettings {
            remote_addr: "relay.example.com:2333".to_owned(),
            transport: wildflowerhealthio_rathole_settings::Transport::Noise,
            noise_pattern:
                wildflowerhealthio_rathole_settings::NoisePattern::Nk25519ChaChaPolyBlake2s,
            public_key: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=".to_owned(),
            domain: "relay.example.com".to_owned(),
        }
    }

    fn signing_router() -> axum::Router {
        router(
            rathole_settings(),
            Arc::new(Verifier::new(
                Arc::new(ServedTunnels::new(&[Tunnel {
                    name: "alice".to_owned(),
                    token: Secret::new("alice-token"),
                }])),
                Some(Secret::new("admin-key")),
            )),
            None,
        )
    }

    #[tokio::test]
    async fn me_names_the_signing_tunnel_and_its_public_host() {
        let request = signed_request(
            "GET",
            "https://relay.example.com/me",
            b"",
            "alice",
            "alice-token",
            unix_now().unwrap(),
            "me-round-trip",
        );
        let response = signing_router().oneshot(request).await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let body = response.into_body().collect().await.unwrap().to_bytes();
        let served: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(
            served,
            serde_json::json!({
                "tunnel_name": "alice",
                "public_host": "alice.relay.example.com",
            })
        );
    }

    #[tokio::test]
    async fn me_refuses_unsigned_wrongly_signed_and_admin_requests() {
        let now = unix_now().unwrap();
        let unsigned = Request::builder()
            .uri("/me")
            .header(header::HOST, "relay.example.com")
            .body(Body::empty())
            .unwrap();
        let uri = "https://relay.example.com/me";
        for request in [
            unsigned,
            signed_request("GET", uri, b"", "alice", "wrong-token", now, "a"),
            signed_request("GET", uri, b"", "admin", "admin-key", now, "b"),
        ] {
            let response = signing_router().oneshot(request).await.unwrap();
            assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
            let body = response.into_body().collect().await.unwrap().to_bytes();
            assert!(body.is_empty(), "a 401 carries no detail");
        }
    }

    /// A body over the buffering limit is refused before it is verified.
    #[tokio::test]
    async fn me_refuses_a_body_over_the_limit() {
        let body = vec![b'x'; 64 * 1024 + 1];
        let request = signed_request(
            "GET",
            "https://relay.example.com/me",
            &body,
            "alice",
            "alice-token",
            unix_now().unwrap(),
            "too-big",
        );
        let response = signing_router().oneshot(request).await.unwrap();
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    }

    /// Unknown paths still 404 rather than demanding a signature.
    #[tokio::test]
    async fn unsigned_routes_are_unaffected_by_the_signature_layer() {
        let router = signing_router();
        for (uri, status) in [
            ("/rathole", StatusCode::OK),
            ("/nothing", StatusCode::NOT_FOUND),
        ] {
            let request = Request::builder().uri(uri).body(Body::empty()).unwrap();
            let response = router.clone().oneshot(request).await.unwrap();
            assert_eq!(response.status(), status, "{uri}");
        }
    }

    fn me(token: &str, nonce: &str) -> Request<Body> {
        signed_request(
            "GET",
            "https://relay.example.com/me",
            b"",
            "bob",
            token,
            unix_now().unwrap(),
            nonce,
        )
    }

    /// A created tunnel signs `GET /me` at once, and a deleted one stops
    /// verifying at once, without a restart.
    #[tokio::test]
    async fn created_tunnels_sign_at_once_and_deleted_ones_stop() {
        let (tunnels, _fixture) = registry(Some("an-admin-key-of-thirty-two-bytes")).await;
        let router = router(
            rathole_settings(),
            tunnels.verifier(),
            Some(Arc::clone(&tunnels)),
        );
        let creator: LiveTunnelsCreator = admin(&tunnels);
        let created = creator
            .create("bob@example.com".to_owned(), Some("bob".to_owned()))
            .await
            .unwrap();
        let token = created.tunnel.token.expose();
        let response = router.clone().oneshot(me(token, "1")).await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);

        let deleter: LiveTunnelsDeleter = admin(&tunnels);
        deleter.delete("bob".to_owned()).await.unwrap();
        let response = router.oneshot(me(token, "2")).await.unwrap();
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    }

    /// A reissued token signs `GET /me` at once, and the token it replaced
    /// stops verifying at once.
    #[tokio::test]
    async fn a_reissued_token_signs_at_once_and_the_old_one_stops() {
        let (tunnels, _fixture) = registry(Some("an-admin-key-of-thirty-two-bytes")).await;
        let router = router(
            rathole_settings(),
            tunnels.verifier(),
            Some(Arc::clone(&tunnels)),
        );
        let creator: LiveTunnelsCreator = admin(&tunnels);
        let created = creator
            .create("bob@example.com".to_owned(), Some("bob".to_owned()))
            .await
            .unwrap();
        let old_token = created.tunnel.token.expose();
        let response = router.clone().oneshot(me(old_token, "1")).await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);

        let reissuer: LiveTunnelTokensReissuer = admin(&tunnels);
        let reissued = reissuer.reissue("bob".to_owned()).await.unwrap();
        let response = router.clone().oneshot(me(old_token, "2")).await.unwrap();
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
        let new_token = reissued.tunnel.token.expose();
        let response = router.oneshot(me(new_token, "3")).await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
    }

    /// With the admin API on, `admin.<domain>` also serves the admin UI at
    /// `/`, and every route the site had still answers as before: the UI's
    /// catch-all takes no path another route has. Every answer tells the
    /// browser to use HTTPS only.
    #[tokio::test]
    async fn the_admin_ui_sits_beside_the_api_on_the_admin_host_only() {
        let (tunnels, _fixture) = registry(Some("an-admin-key-of-thirty-two-bytes")).await;
        let router = router(
            rathole_settings(),
            tunnels.verifier(),
            Some(Arc::clone(&tunnels)),
        );
        let get = |host: &str, uri: &str| {
            Request::builder()
                .uri(uri)
                .header(header::HOST, host)
                .body(Body::empty())
                .unwrap()
        };
        let admin = "admin.relay.example.com";
        for (host, uri, status) in [
            (admin, "/", StatusCode::OK),
            (admin, "/api/tunnels", StatusCode::UNAUTHORIZED),
            (admin, "/api/tunnels/alice", StatusCode::UNAUTHORIZED),
            (admin, "/me", StatusCode::UNAUTHORIZED),
            (admin, "/health", StatusCode::OK),
            (admin, "/rathole", StatusCode::OK),
            (admin, "/claim", StatusCode::METHOD_NOT_ALLOWED),
            (
                "relay.example.com",
                "/claim",
                StatusCode::METHOD_NOT_ALLOWED,
            ),
            ("relay.example.com", "/", StatusCode::NOT_FOUND),
            ("relay.example.com", "/api/tunnels", StatusCode::NOT_FOUND),
            ("relay.example.com", "/rathole", StatusCode::OK),
        ] {
            let response = router.clone().oneshot(get(host, uri)).await.unwrap();
            assert_eq!(response.status(), status, "{host}{uri}");
            assert_eq!(
                response.headers()[header::STRICT_TRANSPORT_SECURITY],
                "max-age=31536000",
                "{host}{uri}"
            );
        }
        let page = router.oneshot(get(admin, "/")).await.unwrap();
        assert_eq!(
            page.headers()[header::CONTENT_TYPE],
            "text/html; charset=utf-8"
        );
        assert!(page.headers().contains_key(header::CONTENT_SECURITY_POLICY));
    }

    /// A request whose body never arrives is answered `408` at the request
    /// deadline, on a route that decodes the body and on one that buffers
    /// it to check a signature.
    #[tokio::test]
    async fn a_request_body_that_never_arrives_is_answered_at_the_deadline() {
        let (tunnels, _fixture) = registry(Some("an-admin-key-of-thirty-two-bytes")).await;
        let router = router(
            rathole_settings(),
            tunnels.verifier(),
            Some(Arc::clone(&tunnels)),
        );
        tokio::time::pause();
        for (method, uri) in [("POST", "/claim"), ("GET", "/me")] {
            let mut request = Request::builder()
                .method(method)
                .uri(uri)
                .header(header::HOST, "relay.example.com")
                .header(header::CONTENT_TYPE, "application/json")
                .header(header::CONTENT_LENGTH, "100")
                .body(Body::from_stream(futures_util::stream::pending::<
                    Result<axum::body::Bytes, std::io::Error>,
                >()))
                .unwrap();
            request.extensions_mut().insert(axum::extract::ConnectInfo(
                std::net::SocketAddr::from(([203, 0, 113, 7], 50_000)),
            ));
            let started = tokio::time::Instant::now();
            let response =
                tokio::time::timeout(REQUEST_DEADLINE * 2, router.clone().oneshot(request))
                    .await
                    .expect("the site should answer within its deadline")
                    .unwrap();
            assert_eq!(response.status(), StatusCode::REQUEST_TIMEOUT, "{uri}");
            let waited = started.elapsed();
            assert!(
                waited >= REQUEST_DEADLINE,
                "{uri} answered after {waited:?}"
            );
        }
    }

    /// Without an admin key nothing can sign as admin, and the admin API is
    /// not mounted at all, nor `POST /claim`, since no code can be issued.
    #[tokio::test]
    async fn without_an_admin_key_the_admin_api_is_absent() {
        let router = signing_router();
        let request = signed_request(
            "GET",
            "https://admin.relay.example.com/api/tunnels",
            b"",
            "admin",
            "admin-key",
            unix_now().unwrap(),
            "absent",
        );
        let response = router.clone().oneshot(request).await.unwrap();
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
        let claim = Request::post("/claim")
            .header(header::HOST, "relay.example.com")
            .body(Body::empty())
            .unwrap();
        let response = router.oneshot(claim).await.unwrap();
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
    }
}
