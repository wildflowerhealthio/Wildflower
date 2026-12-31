//! File-level operations on a database: a consistent export snapshot and a
//! cross-platform delete. Both take an already-resolved path (the caller matched
//! the resource id against the catalogue first), so neither trusts client input.
//!
//! ## Why deletion is scheduled, not immediate
//!
//! The owning slice holds a single long-lived `Connection` opened at startup, so
//! the database file is in use for the app's whole lifetime. Deleting it *now*
//! is unreliable cross-platform:
//!
//!  - On Windows the SQLite handle is opened without `FILE_SHARE_DELETE`, so
//!    `remove_file` fails with a sharing violation (an opaque 500).
//!  - On Unix the unlink succeeds but the open inode lives on, so the slice
//!    keeps reading/writing the now-anonymous file and a rollback-journal
//!    recovery can even recreate it at the original path.
//!
//! So [`schedule_deletion`] instead drops a marker file beside the database
//! (creating a *new* sibling is allowed even while the database is locked), and
//! the host calls [`purge_pending_deletions`] once at startup — before any
//! connection opens — to actually remove the file. The settings UI tells the
//! Owner to restart the app to finish.
//!
//! ## Snapshot files
//!
//! A download's snapshot is a whole copy of the database. SQLite needs a name to
//! write it to, so it is written to a temporary file beside the database; then
//! the name is removed and only the open [`File`] is kept. The operating system
//! frees the copy when that handle closes, whichever way the download ends. If
//! the process is killed while SQLite is writing, or the name can't be removed,
//! the same startup purge removes what was left.

use std::fs::File;
use std::path::{Path, PathBuf};
use std::time::Duration;

use rusqlite::Connection;
use tempfile::NamedTempFile;

use crate::domain::DatabaseError;

/// How long the export connection waits on a lock held by the live writer
/// before giving up — generous enough to ride out the brief per-statement
/// locks the owning slice takes.
const EXPORT_BUSY_TIMEOUT: Duration = Duration::from_secs(5);

/// Suffix of the "delete me at next startup" marker, appended to the database
/// filename (e.g. `health-data.sqlite.pending-delete`).
const MARKER_SUFFIX: &str = ".pending-delete";

/// What follows the database's stem in a snapshot file's name
/// (`health-data.export-<random>.tmp`).
const SNAPSHOT_INFIX: &str = ".export-";

/// The end of a snapshot file's name.
const SNAPSHOT_SUFFIX: &str = ".tmp";

/// Take a consistent snapshot of the database at `path`, as an open file at its
/// start. The file no longer has a name on disk, so closing it is all the
/// cleanup there is.
///
/// Uses `VACUUM INTO` rather than a raw file read: the source database has a
/// live writer (the slice that owns it), and a plain read could capture a torn
/// page mid-transaction. `VACUUM INTO` writes a fresh, internally-consistent
/// copy. This is blocking work — run it on a blocking thread, not the async
/// runtime.
///
/// # Errors
///
/// [`DatabaseError::Infrastructure`] if the source can't be opened or the snapshot
/// can't be written — an opaque infrastructure failure the HTTP layer renders as
/// a logged 500.
pub(crate) fn snapshot_database(path: &Path) -> Result<File, DatabaseError> {
    let conn = Connection::open(path)
        .map_err(|error| DatabaseError::infrastructure("open database for export", error))?;
    conn.busy_timeout(EXPORT_BUSY_TIMEOUT)
        .map_err(|error| DatabaseError::infrastructure("set export busy_timeout", error))?;

    let snapshot = create_snapshot_file(path)
        .map_err(|error| DatabaseError::infrastructure("create snapshot file", error))?;
    // `VACUUM INTO` accepts a file that exists as long as it is empty, and
    // writes into it, so `snapshot`'s own handle reads the finished copy.
    conn.execute("VACUUM INTO ?1", [snapshot.path().to_string_lossy()])
        .map_err(|error| DatabaseError::infrastructure("VACUUM INTO snapshot", error))?;
    let (snapshot_file, snapshot_path) = snapshot.into_parts();
    if let Err(error) = snapshot_path.close() {
        tracing::warn!(%error, "a snapshot file could not be removed; the next start removes it");
    }
    Ok(snapshot_file)
}

/// Create the empty, uniquely named file a snapshot of the database at `path`
/// is written to, beside it. [`is_snapshot_file_name`] recognises its name.
fn create_snapshot_file(path: &Path) -> std::io::Result<NamedTempFile> {
    let mut prefix = path.file_stem().unwrap_or_default().to_owned();
    prefix.push(SNAPSHOT_INFIX);
    tempfile::Builder::new()
        .prefix(&prefix)
        .suffix(SNAPSHOT_SUFFIX)
        .tempfile_in(path.parent().unwrap_or(Path::new("")))
}

/// Whether `name` is a snapshot file's, `<stem>.export-<anything>.tmp`, or that
/// of the `-journal` SQLite keeps beside it while writing. No database, marker
/// or database's own sidecar has that shape.
fn is_snapshot_file_name(name: &str) -> bool {
    let snapshot_name = name.strip_suffix("-journal").unwrap_or(name);
    snapshot_name.contains(SNAPSHOT_INFIX) && snapshot_name.ends_with(SNAPSHOT_SUFFIX)
}

/// Schedule the database at `path` for deletion at the next startup by writing
/// its marker file. Idempotent — a second call just rewrites the empty marker.
///
/// # Errors
///
/// [`DatabaseError::Infrastructure`] if the marker file can't be written — an opaque
/// infrastructure failure the HTTP layer renders as a logged 500.
pub(crate) fn schedule_deletion(path: &Path) -> Result<(), DatabaseError> {
    std::fs::write(marker_path(path), b"")
        .map_err(|error| DatabaseError::infrastructure("write pending-deletion marker", error))
}

/// Whether the database at `path` has a pending-deletion marker.
///
/// # Errors
///
/// Returns an error if the marker can't be looked for, so "can't tell" is never
/// read as "not pending".
pub fn is_deletion_pending(path: &Path) -> std::io::Result<bool> {
    marker_path(path).try_exists()
}

/// Process every pending-deletion marker in `data_dir`: remove the database it
/// points at (plus journal sidecars) and then the marker. Also remove every
/// snapshot file an earlier process left behind. The host calls this once at
/// startup, *before* opening any database connection or serving a download, so
/// the files are not in use and the removal succeeds on every platform. A
/// missing `data_dir` (fresh install) is a no-op.
///
/// # Errors
///
/// Returns an error if the directory can't be read or a file scheduled for
/// deletion can't be removed. A leftover snapshot that can't be removed is
/// logged and left for the next start.
pub fn purge_pending_deletions(data_dir: &Path) -> std::io::Result<()> {
    let entries = match std::fs::read_dir(data_dir) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(error),
    };
    for entry in entries {
        let entry = entry?;
        let file_name = entry.file_name();
        let Some(name) = file_name.to_str() else {
            continue;
        };
        if is_snapshot_file_name(name) {
            if let Err(error) = remove_if_present(&entry.path()) {
                tracing::warn!(%error, name, "a leftover snapshot file could not be removed; the next start tries again");
            }
            continue;
        }
        let Some(db_name) = name.strip_suffix(MARKER_SUFFIX) else {
            continue;
        };
        delete_database_files(&data_dir.join(db_name))?;
        remove_if_present(&entry.path())?;
    }
    Ok(())
}

/// Delete the database at `path` on disk, including any rollback-journal
/// sidecars. Persistence runs in rollback-journal mode (WAL is deliberately
/// off — see `persistence-rust`), so `-journal` is the only sidecar normally
/// present; `-wal` / `-shm` are removed defensively. A missing file is not an
/// error.
fn delete_database_files(path: &Path) -> std::io::Result<()> {
    remove_if_present(path)?;
    for suffix in ["-journal", "-wal", "-shm"] {
        remove_if_present(&sidecar(path, suffix))?;
    }
    Ok(())
}

/// The pending-deletion marker path for a database file.
fn marker_path(path: &Path) -> PathBuf {
    sidecar(path, MARKER_SUFFIX)
}

/// `path` with `suffix` appended to the filename, e.g.
/// `health-data.sqlite` + `-journal` → `health-data.sqlite-journal`.
fn sidecar(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(suffix);
    PathBuf::from(name)
}

/// Remove a file, treating "already gone" as success.
fn remove_if_present(path: &Path) -> std::io::Result<()> {
    match std::fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error),
    }
}

#[cfg(test)]
mod tests {
    use std::io::Read;

    use super::*;

    fn file_names_in(dir: &Path) -> Vec<String> {
        std::fs::read_dir(dir)
            .expect("read dir")
            .map(|entry| entry.expect("entry").file_name().into_string().unwrap())
            .collect()
    }

    /// A snapshot an earlier process was killed while writing is removed by the
    /// startup purge; the databases and their sidecars beside it are not touched.
    #[test]
    fn the_startup_purge_removes_leftover_snapshots() {
        let dir = tempfile::tempdir().expect("tempdir");
        let (_, leftover) = create_snapshot_file(&dir.path().join("health-data.sqlite"))
            .expect("create snapshot file")
            .keep()
            .expect("leave the snapshot file behind");
        let leftover_journal = sidecar(&leftover, "-journal");
        std::fs::write(&leftover_journal, b"").expect("write leftover journal");
        let kept = [
            dir.path().join("health-data.sqlite"),
            dir.path().join("health-data.sqlite-journal"),
            dir.path().join("wildflower.sqlite"),
        ];
        for path in &kept {
            std::fs::write(path, b"").expect("write kept file");
        }

        purge_pending_deletions(dir.path()).expect("purge");

        assert!(!leftover.exists(), "the leftover snapshot is removed");
        assert!(!leftover_journal.exists(), "its journal is removed");
        for path in &kept {
            assert!(path.exists(), "{} is kept", path.display());
        }
    }

    /// The snapshot is readable from its start and has no name on disk, so
    /// there is no file for a download to leave behind.
    #[test]
    fn a_snapshot_leaves_nothing_beside_the_database() {
        let dir = tempfile::tempdir().expect("tempdir");
        let database = dir.path().join("health-data.sqlite");
        Connection::open(&database)
            .and_then(|conn| conn.execute_batch("CREATE TABLE t (id INTEGER PRIMARY KEY);"))
            .expect("seed database");

        let mut snapshot = snapshot_database(&database).expect("snapshot");

        assert_eq!(file_names_in(dir.path()), ["health-data.sqlite"]);
        let mut contents = Vec::new();
        snapshot.read_to_end(&mut contents).expect("read snapshot");
        assert!(contents.starts_with(b"SQLite format 3\0"));
    }

    /// A snapshot that fails once its file exists removes that file.
    #[test]
    fn a_failed_snapshot_leaves_nothing_beside_the_database() {
        let dir = tempfile::tempdir().expect("tempdir");
        let database = dir.path().join("health-data.sqlite");
        std::fs::write(&database, b"not a database, so VACUUM INTO fails").expect("write");

        snapshot_database(&database).expect_err("the snapshot fails");

        assert_eq!(file_names_in(dir.path()), ["health-data.sqlite"]);
    }
}
