//! `GET /apps` — the server's own HALO
//! [app catalog](https://simplifier.net/guide/halo/Home/HALO-Components/App-Catalog):
//! the apps that belong to a Wildflower server and make no sense in a public
//! catalog, Server Docs alone. It has the public catalog's shape, is read-only
//! and ungated, as HALO's `GET [base]/apps` is, and says nothing about this
//! server in particular. HALO names no way to discover a catalog, so a client
//! finds a server's at HALO's own path under its FHIR base.
//!
//! [`SERVER_CATALOG_JSON`] is the one definition of each app: it is served as
//! committed, and [`server_defined_apps`] reads out of it the registration the
//! authorization server gives the app's client. `apps-core-js`'s
//! `launcher-catalogs.test.ts` decodes the same file with the launcher's schema.

use anyhow::Context;
use axum::http::header;
use axum::routing::get;
use axum::Router;
use serde::Deserialize;
use url::Url;
use wildflowerhealthio_authorization_server::domain::client::AllowedGrantType;
use wildflowerhealthio_authorization_server::ServerDefinedApp;

/// The catalog, as served.
const SERVER_CATALOG_JSON: &str = include_str!("../../catalog/apps.json");

/// What a catalog entry says of its app's OAuth client.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CatalogEntry {
    id: String,
    name: String,
    scopes: Vec<String>,
    preassigned_credentials: PreassignedCredentials,
}

/// The registration an entry publishes for its app (HALO's
/// `preassignedCredentials`).
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PreassignedCredentials {
    client_id: String,
    redirect_uris: Vec<Url>,
    grant_types: Vec<AllowedGrantType>,
}

impl From<CatalogEntry> for ServerDefinedApp {
    fn from(entry: CatalogEntry) -> Self {
        let CatalogEntry {
            id,
            name,
            scopes,
            preassigned_credentials:
                PreassignedCredentials {
                    client_id,
                    redirect_uris,
                    grant_types,
                },
        } = entry;
        ServerDefinedApp {
            client_id,
            software_id: id,
            name,
            redirect_uris,
            allowed_scopes: scopes,
            allowed_grant_types: grant_types,
        }
    }
}

/// The registration of each app the catalog lists, for the authorization
/// server to define its client by.
///
/// # Errors
///
/// Returns an error if the committed catalog doesn't read as entries that
/// each carry their registration.
pub(crate) fn server_defined_apps() -> anyhow::Result<Vec<ServerDefinedApp>> {
    let entries: Vec<CatalogEntry> = serde_json::from_str(SERVER_CATALOG_JSON)
        .context("the server's app catalog doesn't read as catalog entries")?;
    Ok(entries.into_iter().map(ServerDefinedApp::from).collect())
}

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

#[cfg(test)]
mod tests {
    use super::*;

    /// The catalog lists Server Docs alone, and its client's registration is
    /// the entry's.
    #[test]
    fn server_docs_is_registered_as_its_entry_says() {
        let [server_docs] = server_defined_apps()
            .expect("the committed catalog reads")
            .try_into()
            .expect("the catalog lists one app");
        let entry: serde_json::Value =
            serde_json::from_str(SERVER_CATALOG_JSON).expect("the catalog is JSON");
        let entry = &entry[0];

        assert_eq!(server_docs.software_id, entry["id"]);
        assert_eq!(server_docs.name, "Wildflower Server Docs");
        // The id `apps/server-docs-web/src/smart-client.ts` compiles in.
        assert_eq!(server_docs.client_id, "664a01e8614050cd82ffe90350b81413");
        assert_eq!(
            server_docs.redirect_uris,
            [Url::parse(entry["launchUrl"].as_str().expect("a launchUrl")).expect("a URL")]
        );
        assert_eq!(
            serde_json::json!(server_docs.allowed_scopes),
            entry["scopes"]
        );
        assert_eq!(
            server_docs.allowed_grant_types,
            [
                AllowedGrantType::AuthorizationCode,
                AllowedGrantType::RefreshToken
            ]
        );
    }
}
