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
//! A download's snapshot is a whole copy of the database, written beside it.
//! The [`SnapshotFile`] that names it removes it when dropped, whichever way
//! the download ends; a snapshot a crashed process left behind is removed by
//! the same startup purge.

use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use rusqlite::Connection;

use crate::domain::DatabaseError;

/// How long the export connection waits on a lock held by the live writer
/// before giving up — generous enough to ride out the brief per-statement
/// locks the owning slice takes.
const EXPORT_BUSY_TIMEOUT: Duration = Duration::from_secs(5);

/// Suffix of the "delete me at next startup" marker, appended to the database
/// filename (e.g. `health-data.sqlite.pending-delete`).
const MARKER_SUFFIX: &str = ".pending-delete";

/// The tag after the database's stem in a snapshot file's name
/// (`health-data.export-<pid>-<nanos>.tmp`).
const SNAPSHOT_TAG: &str = "export";

/// The extension of a snapshot file's name.
const SNAPSHOT_EXTENSION: &str = "tmp";

/// A snapshot file this process created. Dropping it removes the file, so the
/// copy goes when its download ends, fails, or is abandoned.
#[derive(Debug)]
pub(crate) struct SnapshotFile {
    path: PathBuf,
}

impl SnapshotFile {
    /// Create an empty file at `path` and own it: dropping the value removes
    /// it. Fails if a file is already there, so a snapshot never owns a file
    /// another download created.
    pub(crate) fn create(path: PathBuf) -> std::io::Result<Self> {
        std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)?;
        Ok(Self { path })
    }

    /// Where the snapshot is on disk.
    pub(crate) fn path(&self) -> &Path {
        &self.path
    }
}

impl Drop for SnapshotFile {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.path);
    }
}

/// Write a consistent byte-for-byte snapshot of the database at `path` to a
/// fresh temporary sibling file. The caller streams the file to the client;
/// dropping the returned [`SnapshotFile`] removes it.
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
pub(crate) fn snapshot_to_temp(path: &Path) -> Result<SnapshotFile, DatabaseError> {
    let conn = Connection::open(path)
        .map_err(|error| DatabaseError::infrastructure("open database for export", error))?;
    conn.busy_timeout(EXPORT_BUSY_TIMEOUT)
        .map_err(|error| DatabaseError::infrastructure("set export busy_timeout", error))?;

    // Created and owned before `VACUUM INTO` writes into it, so a snapshot
    // that fails part-way is removed too.
    let snapshot = SnapshotFile::create(snapshot_path(path))
        .map_err(|error| DatabaseError::infrastructure("create snapshot file", error))?;
    // The snapshot path is an internally-generated sibling (process id +
    // nanos), so there is no untrusted input in this statement; escape quotes
    // anyway as a belt-and-braces measure.
    let escaped = snapshot.path().to_string_lossy().replace('\'', "''");
    conn.execute_batch(&format!("VACUUM INTO '{escaped}'"))
        .map_err(|error| DatabaseError::infrastructure("VACUUM INTO snapshot", error))?;
    Ok(snapshot)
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
#[must_use]
pub fn is_deletion_pending(path: &Path) -> bool {
    marker_path(path).exists()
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
/// Returns an error if the directory can't be read or a present file can't be
/// removed.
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
            remove_if_present(&entry.path())?;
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

/// A snapshot path beside the database at `path`, tagged with the process id
/// and a nanosecond timestamp. Two downloads within the clock's resolution can
/// get the same path; [`SnapshotFile::create`] then fails the second.
/// [`is_snapshot_file_name`] recognises exactly these names.
fn snapshot_path(path: &Path) -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_nanos());
    path.with_extension(format!(
        "{SNAPSHOT_TAG}-{}-{nanos}.{SNAPSHOT_EXTENSION}",
        std::process::id()
    ))
}

/// Whether `name` is a file name [`snapshot_path`] makes:
/// `<stem>.export-<digits>-<digits>.tmp`. A database id or a sidecar never
/// has that shape.
fn is_snapshot_file_name(name: &str) -> bool {
    name.strip_suffix(&format!(".{SNAPSHOT_EXTENSION}"))
        .and_then(|rest| rest.rsplit_once(&format!(".{SNAPSHOT_TAG}-")))
        .and_then(|(stem, stamp)| (!stem.is_empty()).then_some(stamp))
        .and_then(|stamp| stamp.split_once('-'))
        .is_some_and(|(pid, nanos)| is_digits(pid) && is_digits(nanos))
}

fn is_digits(text: &str) -> bool {
    !text.is_empty() && text.bytes().all(|b| b.is_ascii_digit())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A snapshot an earlier process left behind is removed by the startup
    /// purge; the databases and their sidecars beside it are not touched.
    #[test]
    fn the_startup_purge_removes_leftover_snapshots() {
        let dir = tempfile::tempdir().expect("tempdir");
        let leftover = dir.path().join("health-data.export-1-2.tmp");
        std::fs::write(&leftover, b"a full copy").expect("write leftover");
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
        for path in &kept {
            assert!(path.exists(), "{} is kept", path.display());
        }
    }

    /// A snapshot owns only a file it created: a second claim of the same
    /// path fails and leaves the first snapshot's file where it is.
    #[test]
    fn a_snapshot_path_is_claimed_once() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("health-data.export-1-2.tmp");

        let first = SnapshotFile::create(path.clone()).expect("the first claim");
        let second = SnapshotFile::create(path.clone());

        assert!(second.is_err(), "the second claim fails");
        drop(second);
        assert!(path.exists(), "the first snapshot's file is kept");
        drop(first);
        assert!(!path.exists(), "the first snapshot removes its file");
    }

    /// Dropping a snapshot removes its file, and its name is one the startup
    /// purge recognises.
    #[test]
    fn a_snapshot_removes_its_file_when_dropped() {
        let dir = tempfile::tempdir().expect("tempdir");
        let database = dir.path().join("health-data.sqlite");
        Connection::open(&database)
            .and_then(|conn| conn.execute_batch("CREATE TABLE t (id INTEGER PRIMARY KEY);"))
            .expect("seed database");

        let snapshot = snapshot_to_temp(&database).expect("snapshot");
        let snapshot_path = snapshot.path().to_owned();
        assert!(snapshot_path.exists(), "the snapshot is written");
        let snapshot_name = snapshot_path
            .file_name()
            .and_then(|name| name.to_str())
            .expect("a file name");
        assert!(
            is_snapshot_file_name(snapshot_name),
            "the startup purge recognises {snapshot_name}"
        );

        drop(snapshot);

        assert!(!snapshot_path.exists(), "the snapshot is removed");
        assert!(database.exists(), "the database is kept");
    }
}
