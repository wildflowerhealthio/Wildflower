//! One host process per data root, on the desktop.
//!
//! Every server in `servers.json` runs in the process that reads it, and each
//! one dials the relay as its own tunnel, so two processes on one data root
//! would run every server twice and rewrite `servers.json` over each other.
//! The process that claims the data root first runs it; any other, a second
//! copy of the app or another build pointed at the same root, stops before
//! reading it. A phone runs one process per app, so this module is desktop
//! only.

use std::fs::{File, OpenOptions, TryLockError};
use std::path::Path;

use tauri_plugin_log::log;

/// The file in the data root whose lock is the claim. It is never removed:
/// the lock, not the file, is the claim, and the OS releases the lock when
/// the process ends, however it ends.
const LOCK_FILE_NAME: &str = "host.lock";

/// This process's claim on the data root. While it is held no other process
/// can claim the same root; dropping it releases the claim.
#[derive(Debug)]
pub struct DataRootClaim {
    _lock_file: File,
}

/// Why the data root could not be claimed.
#[derive(Debug)]
pub enum ClaimError {
    /// Another process holds the data root.
    HeldElsewhere,
    /// The lock file could not be opened.
    Io(std::io::Error),
}

impl std::fmt::Display for ClaimError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::HeldElsewhere => formatter.write_str(
                "another Wildflower Host is already running on this data root; this one stops without starting its servers",
            ),
            Self::Io(error) => write!(formatter, "the data root's lock file can't be opened: {error}"),
        }
    }
}

impl std::error::Error for ClaimError {}

/// Claims `data_root` for this process, through an exclusive lock on its
/// [`LOCK_FILE_NAME`].
///
/// A filesystem that can't lock grants the claim unlocked, with a warning:
/// the claim guards against an accidental second start, and refusing would
/// keep the person from their own data on such a filesystem.
///
/// # Errors
///
/// [`ClaimError::HeldElsewhere`] if another process holds the claim,
/// [`ClaimError::Io`] if the lock file can't be opened.
pub fn claim_data_root(data_root: &Path) -> Result<DataRootClaim, ClaimError> {
    let lock_path = data_root.join(LOCK_FILE_NAME);
    let lock_file = OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(&lock_path)
        .map_err(ClaimError::Io)?;
    match lock_file.try_lock() {
        Ok(()) => {}
        Err(TryLockError::WouldBlock) => return Err(ClaimError::HeldElsewhere),
        Err(TryLockError::Error(error)) => log::warn!(
            "[host] {} can't be locked, so a second copy of the host would not be stopped: {error}",
            lock_path.display()
        ),
    }
    Ok(DataRootClaim {
        _lock_file: lock_file,
    })
}

#[cfg(test)]
mod tests {
    use super::{claim_data_root, ClaimError};

    #[test]
    fn a_data_root_is_claimed_by_one_holder_at_a_time() {
        let data_root = tempfile::tempdir().expect("a data root");

        let first = claim_data_root(data_root.path()).expect("the first claim");
        let second = claim_data_root(data_root.path());
        assert!(
            matches!(second, Err(ClaimError::HeldElsewhere)),
            "a second claim while the first is held: {second:?}"
        );

        drop(first);
        claim_data_root(data_root.path()).expect("a claim after the first is released");
        assert!(
            data_root.path().join(super::LOCK_FILE_NAME).exists(),
            "the lock file stays after a claim is released"
        );
    }
}
