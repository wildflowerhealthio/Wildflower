//! One host process per data root, on the desktop.
//!
//! Every server in `servers.json` runs in the process that reads it, and each
//! one dials the relay as its own tunnel, so two processes on one data root
//! would run every server twice and rewrite `servers.json` over each other.
//! The process that claims the data root first runs it; any other, a second
//! copy of the app or another build pointed at the same root, stops before
//! reading it. A phone runs one process per app, so this module is desktop
//! only.
//!
//! An ordinary second start doesn't reach the claim: the single-instance
//! plugin, registered first in `run()`, brings the running host forward and
//! ends it. The claim stops what the plugin lets through, since the plugin
//! looks for the app's identifier within one desktop session and knows
//! nothing of the data root.

use std::fs::{File, OpenOptions, TryLockError};
use std::io;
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
#[derive(Debug, thiserror::Error)]
pub enum ClaimError {
    /// Another process holds the data root.
    #[error(
        "another Wildflower Host is already running on this data root; this one stops without starting its servers"
    )]
    HeldElsewhere,
    /// The lock file could not be opened or locked.
    #[error("the data root's lock file can't be opened or locked: {0}")]
    Io(#[source] io::Error),
}

/// How the lock on the data root stands once tried.
#[derive(Debug)]
enum Lock {
    /// This process holds it.
    Taken,
    /// The filesystem can't lock; the claim goes ahead unlocked.
    Unsupported(io::Error),
}

/// What a lock attempt means for the claim. Only a filesystem that can't
/// lock at all lets the claim go ahead unlocked: the claim guards against an
/// accidental second start, and refusing there would keep the person from
/// their own data with nothing they could change. Any other failure stops
/// the start.
fn lock_of(attempt: Result<(), TryLockError>) -> Result<Lock, ClaimError> {
    match attempt {
        Ok(()) => Ok(Lock::Taken),
        Err(TryLockError::WouldBlock) => Err(ClaimError::HeldElsewhere),
        Err(TryLockError::Error(error)) if error.kind() == io::ErrorKind::Unsupported => {
            Ok(Lock::Unsupported(error))
        }
        Err(TryLockError::Error(error)) => Err(ClaimError::Io(error)),
    }
}

/// Claims `data_root` for this process, through an exclusive lock on its
/// [`LOCK_FILE_NAME`]. On a filesystem that can't lock, the claim is granted
/// unlocked with a warning ([`lock_of`]).
///
/// # Errors
///
/// [`ClaimError::HeldElsewhere`] if another process holds the claim,
/// [`ClaimError::Io`] if the lock file can't be opened or locked.
pub fn claim_data_root(data_root: &Path) -> Result<DataRootClaim, ClaimError> {
    let lock_path = data_root.join(LOCK_FILE_NAME);
    let lock_file = OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(&lock_path)
        .map_err(ClaimError::Io)?;
    if let Lock::Unsupported(error) = lock_of(lock_file.try_lock())? {
        log::warn!(
            "[host] {} can't be locked, so a second copy of the host would not be stopped: {error}",
            lock_path.display()
        );
    }
    Ok(DataRootClaim {
        _lock_file: lock_file,
    })
}

#[cfg(test)]
mod tests {
    use std::fs::TryLockError;
    use std::io;

    use super::{claim_data_root, lock_of, ClaimError, Lock};

    #[test]
    fn only_a_filesystem_that_cannot_lock_lets_the_claim_go_ahead_unlocked() {
        assert!(matches!(lock_of(Ok(())), Ok(Lock::Taken)));
        assert!(matches!(
            lock_of(Err(TryLockError::WouldBlock)),
            Err(ClaimError::HeldElsewhere)
        ));
        let unsupported = TryLockError::Error(io::ErrorKind::Unsupported.into());
        assert!(matches!(
            lock_of(Err(unsupported)),
            Ok(Lock::Unsupported(_))
        ));
        for kind in [
            io::ErrorKind::Other,
            io::ErrorKind::Interrupted,
            io::ErrorKind::PermissionDenied,
        ] {
            let outcome = lock_of(Err(TryLockError::Error(kind.into())));
            assert!(
                matches!(outcome, Err(ClaimError::Io(ref error)) if error.kind() == kind),
                "{kind:?}: {outcome:?}"
            );
        }
    }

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
