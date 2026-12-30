//! `GET /databases/{id}` — download a database as a consistent SQLite snapshot.

use std::pin::Pin;
use std::task::{Context, Poll};

use axum::body::{Body, Bytes};
use axum::extract::Path;
use axum::http::header::{CONTENT_DISPOSITION, CONTENT_TYPE};
use axum::http::HeaderValue;
use axum::response::{IntoResponse, Response};
use futures_core::Stream;
use tokio::fs::File;
use tokio_util::io::ReaderStream;

use crate::domain::capabilities::{DownloadSnapshot, Scoped};
use crate::domain::DatabaseError;
use crate::http::errors::DatabaseNotFoundBody;
use crate::live_bindings::LiveDatabasesReader;
use crate::ports::SnapshotFile;

/// `GET /databases/{id}` — stream the database file as `application/vnd.sqlite3`
/// (a `VACUUM INTO` snapshot, so it's internally consistent even while the
/// owning slice is writing). Unknown ids and not-yet-created databases are
/// `404 DatabaseNotFound`.
///
/// The blocking snapshot + file IO runs on a blocking thread (`spawn_blocking`),
/// and the result is streamed from the temp file rather than buffered into
/// memory, so a large database neither stalls the async runtime nor spikes RSS
/// by its full size.
///
/// The body is binary, so this endpoint is documented here (utoipa) but is
/// intentionally absent from the `databases-core-js` Effect `HttpApi`: the React
/// client downloads it through the raw `HttpClient` to get the bytes, not the
/// generated JSON client. The spec-drift test scopes only the JSON endpoints.
///
/// Gated by [`Scoped<LiveDatabasesReader>`]: the snapshot + the database's
/// `read_scope` check live in the facade, so this handler never touches the
/// store directly (a `403` on an under-scoped token, a `404` on unknown/absent).
#[utoipa::path(
    get,
    tag = "Management",
    path = "/databases/{id}",
    params(
        ("id" = String, Path, description = "Database resource id (filename), e.g. health-data.sqlite"),
    ),
    responses(
        (status = 200, description = "The database as a consistent SQLite snapshot", content_type = "application/vnd.sqlite3"),
        // The `403 InsufficientScope` is documented centrally by
        // `InsufficientScopeResponses` in `http/mod.rs` (this path is scope-gated).
        (status = 404, description = "No database has this id, or it doesn't exist yet", body = DatabaseNotFoundBody),
    ),
)]
pub(crate) async fn handle_download_database(
    reader: Scoped<LiveDatabasesReader>,
    Path(id): Path<String>,
) -> Result<Response, DatabaseError> {
    let DownloadSnapshot { filename, snapshot } = reader.download(&id).await?;

    let file = File::open(snapshot.path())
        .await
        .map_err(|error| DatabaseError::infrastructure("open snapshot", error))?;

    // The filename is a catalogue id, enforced header-safe (ASCII alphanumeric
    // plus `.-_`, non-empty) at `DatabasesState::new`, so it never needs quote
    // escaping and this `expect` documents that now-enforced invariant.
    let disposition = HeaderValue::from_str(&format!("attachment; filename=\"{filename}\""))
        .expect("catalogue id is header-safe (enforced in DatabasesState::new)");
    let headers = [
        (
            CONTENT_TYPE,
            HeaderValue::from_static("application/vnd.sqlite3"),
        ),
        (CONTENT_DISPOSITION, disposition),
    ];
    let body = Body::from_stream(SnapshotStream::new(file, snapshot));
    Ok((headers, body).into_response())
}

/// A response-body stream over the temporary snapshot file that removes it once
/// the stream is dropped — after the body drains, or when the client disconnects
/// mid-download. Lives here because [`handle_download_database`] is its only
/// consumer.
struct SnapshotStream {
    inner: Option<ReaderStream<File>>,
    /// Held, not read: dropping it removes the snapshot file.
    _snapshot: SnapshotFile,
}

impl SnapshotStream {
    fn new(file: File, snapshot: SnapshotFile) -> Self {
        Self {
            inner: Some(ReaderStream::new(file)),
            _snapshot: snapshot,
        }
    }
}

impl Stream for SnapshotStream {
    type Item = std::io::Result<Bytes>;

    fn poll_next(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        // `Self` is `Unpin` (every field is), so `get_mut` is sound.
        let this = self.get_mut();
        match this.inner.as_mut() {
            Some(inner) => Pin::new(inner).poll_next(cx),
            None => Poll::Ready(None),
        }
    }
}

impl Drop for SnapshotStream {
    fn drop(&mut self) {
        // Close the OS file handle before `_snapshot` drops and removes the
        // file — required on Windows, harmless on Unix.
        self.inner = None;
    }
}
