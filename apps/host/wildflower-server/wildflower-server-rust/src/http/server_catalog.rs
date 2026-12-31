//! `GET /apps` — the server's own HALO
//! [app catalog](https://simplifier.net/guide/halo/Home/HALO-Components/App-Catalog):
//! the apps that come with a Wildflower server and that its Owner may remove,
//! the App Catalog and Server Docs, so one that was removed can be added back
//! without the App Catalog. It has the public catalog's shape, is read-only
//! and ungated, as HALO's `GET [base]/apps` is, and says nothing about this
//! server in particular.
//!
//! The authorization server's migrations set the two apps up on a new server;
//! `tests/serve.rs` holds their clients to the entries served here.

use axum::http::header;
use axum::routing::get;
use axum::Router;

/// The catalog, as served.
const SERVER_CATALOG_JSON: &str = include_str!("../../catalog/apps.json");

/// `GET /apps`, answering the catalog as committed.
pub(crate) fn router() -> Router {
    Router::new().route(
        "/apps",
        get(|| async {
            (
                [(header::CONTENT_TYPE, "application/json")],
                SERVER_CATALOG_JSON,
            )
        }),
    )
}
