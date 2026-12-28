//! The API surface's CORS policy.

use tower_http::cors::{AllowHeaders, AllowMethods, AllowOrigin, CorsLayer};

/// The API surface's CORS policy: mirror any origin, method and request headers
/// (every gated endpoint is bearer-authenticated, so CORS is not the access
/// control), and **never** allow credentials.
///
/// Mirroring headers rather than `*` matters: the CORS spec's header wildcard
/// excludes `Authorization`, the one header the bearer clients need. Credentials
/// stay off because every other origin authenticates by `Authorization: Bearer`:
/// the server accepts two cookies, the browser session's
/// `__Host-browser_session` and the FHIR UI's `__Host-hfs_session`, only from
/// its own pages, with an Origin check on writes (`session_cookie_bearer`),
/// and turns each into a bearer token, so no other origin may read a response
/// one rode on.
pub(crate) fn api_cors_layer() -> CorsLayer {
    CorsLayer::new()
        .allow_origin(AllowOrigin::mirror_request())
        .allow_methods(AllowMethods::mirror_request())
        .allow_headers(AllowHeaders::mirror_request())
}

#[cfg(test)]
mod tests {
    use super::api_cors_layer;
    use tower::ServiceExt;

    /// A cross-origin request is never told it may send credentials: the
    /// server's cookies are for its own pages, so no other origin may read a
    /// response one rode on.
    #[tokio::test]
    async fn cross_origin_credentials_are_never_allowed() {
        let router = axum::Router::new()
            .route("/metadata", axum::routing::get(|| async { "ok" }))
            .layer(api_cors_layer());
        let preflight = axum::http::Request::options("/metadata")
            .header("origin", "https://evil.example")
            .header("access-control-request-method", "GET")
            .header("access-control-request-headers", "authorization")
            .body(axum::body::Body::empty())
            .expect("preflight request");
        let response = router.oneshot(preflight).await.expect("preflight");
        assert!(response
            .headers()
            .get("access-control-allow-credentials")
            .is_none());
        // `Authorization` is still allowed, so bearer clients keep working.
        assert_eq!(
            response
                .headers()
                .get("access-control-allow-headers")
                .and_then(|value| value.to_str().ok()),
            Some("authorization")
        );
    }

    /// This layer exposes no response header, so of a response only it covers
    /// a page on another origin reads the CORS-safelisted ones: not `ETag`,
    /// and not `Location`. (A FHIR response also carries what HFS exposes.)
    #[tokio::test]
    async fn a_cross_origin_page_is_shown_no_e_tag_header() {
        let router = axum::Router::new()
            .route(
                "/Basic/b1",
                axum::routing::get(|| async { ([("etag", "W/\"1\"")], "{}") }),
            )
            .layer(api_cors_layer());
        let read = axum::http::Request::get("/Basic/b1")
            .header("origin", "https://launcher.example")
            .body(axum::body::Body::empty())
            .expect("request");
        let response = router.oneshot(read).await.expect("response");
        assert!(response.headers().contains_key("etag"));
        assert_eq!(
            response
                .headers()
                .get("access-control-allow-origin")
                .and_then(|value| value.to_str().ok()),
            Some("https://launcher.example")
        );
        assert!(response
            .headers()
            .get("access-control-expose-headers")
            .is_none());
    }
}
