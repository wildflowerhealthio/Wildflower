//! `databases-rust` — the host-side data-management slice.
//!
//! A small, resource-focused HTTP surface over the host's SQLite databases.
//! Where the other `-rust` slices each own a store, this one is deliberately
//! storeless: it operates at the *file* level on databases that other slices
//! own (`health-data.sqlite` is managed by `fhir-r4-rust`, `wildflower.sqlite` by
//! the authorization server / apps / request-log slices), so the host hands
//! it only the data directory.
//!
//! The slice has no built-in knowledge of which databases exist: the host
//! supplies the catalogue (id/label/description) via [`DatabasesConfig`], so
//! adding a new database is a build-time change in the composing app alone.
//! Matching an incoming id against that catalogue both resolves the file and
//! closes path traversal (only catalogued filenames ever reach the filesystem).
//!
//! Layered like `request-log-rust`:
//!
//!  - [`config`] — the host-supplied [`DatabaseDescriptor`] catalogue.
//!  - [`domain`] — the failure vocabulary ([`domain::DatabaseError`]), the wire
//!    metadata shape, and the scope-gated `capabilities`. Pure, `http`-free, and
//!    adapter-free: it operates through the [`DatabaseFiles`](ports) port, never
//!    `std::fs` directly, so it's stubbable in tests.
//!  - `ports` — the [`DatabaseFiles`](ports) port abstracting the
//!    filesystem/SQLite side-effects the capabilities call out through.
//!  - `adapters` — the production `FilesystemDatabaseFiles` adapter over the data
//!    directory, built by [`setup_databases`].
//!  - `live_bindings` — the composition seam: `DatabasesState` (the router state,
//!    holding the catalogue + the concrete adapter) plus the per-capability
//!    `Live…` bindings that monomorphize the generic domain capabilities over the
//!    adapter.
//!  - [`files`] — the file-level primitives the adapter uses: a consistent export
//!    snapshot (`VACUUM INTO`) and an on-disk delete (main file plus journal
//!    sidecars).
//!  - [`http`] — the `/databases` wire contract.
//!
//! ## Surface
//!
//!  - `GET /databases` — metadata for every catalogued database.
//!  - `GET /databases/{id}` — download the database as a consistent SQLite
//!    snapshot (`application/vnd.sqlite3`), streamed off the async runtime.
//!  - `DELETE /databases/{id}` — schedule the database for deletion. The file
//!    is held open by the owning slice for the app's lifetime, so it can't be
//!    removed reliably at runtime; the delete drops a marker and the host calls
//!    [`purge_pending_deletions`] at startup (before opening any connection) to
//!    remove it. The settings UI tells the Owner to restart to finish. A host
//!    that keeps other files made from a database asks [`is_deletion_pending`]
//!    first, to remove them with it. The same purge removes any download
//!    snapshot an earlier process left behind.
//!
//! The router carries no middleware of its own. The host layers it with the
//! authorization server bearer gate (`wildflowerhealthio_authorization_server::authorization_server_auth_middleware`)
//! for authN; authZ is per-database: download/delete require the descriptor's
//! declared `read_scope`/`delete_scope` (see [`domain::capabilities`]), while the
//! metadata list is authenticated-only.

pub mod config;
pub mod domain;

mod adapters;
mod files;
pub mod http;
mod live_bindings;
mod ports;

use std::sync::Arc;

use axum::Router;

pub use config::{DatabaseDescriptor, DatabasesConfig};
pub use files::{is_deletion_pending, purge_pending_deletions};
pub use live_bindings::state::DatabasesState;

/// Build the `/databases` router over the server's folder. The server passes its folder; the slice
/// resolves each catalogued database beneath it on demand.
///
/// The returned router carries no middleware — the consumer wraps it with its
/// own authN gate (the Tauri host applies the authorization server bearer gate); the
/// per-database scope checks live inside the router's facades.
pub fn setup_databases(config: &DatabasesConfig) -> Router {
    let files = adapters::FilesystemDatabaseFiles::new(config.data_dir.clone());
    let state = Arc::new(DatabasesState::new(config.databases.clone(), files));
    http::router(state)
}
