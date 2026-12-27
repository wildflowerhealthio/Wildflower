//! MODEL SKETCH, not compiled (see `interaction/mod.rs`).
//!
//! Which interactions a batch or transaction holds. This is the one place
//! that opens a Bundle.
//!
//! - **An entry is its `request`.** `request.method`, `request.url` and
//!   `request.ifNoneExist` are a [`RequestLine`], classified by
//!   [`Interaction::of_request_line`], the function a request of its own goes
//!   through. An entry's url is read as the store will read it: a relative
//!   path of exactly the shapes in [`super::classify`], so `[type]/[id]` is a
//!   read of that type and that id and nothing longer is a read.
//! - **An entry that is no interaction refuses the bundle**, as does an entry
//!   that is itself a batch or transaction.
//! - **A conditional reference is a search.** In a transaction, a `reference`
//!   anywhere in an entry's resource whose value is `[type]?[criteria]` is a
//!   [`Interaction::SearchType`] of `[type]` with those criteria. A batch
//!   resolves none, so it holds none.
//! - **A `urn:uuid:` or literal reference is not an interaction**: it reads
//!   nothing.

use bytes::Bytes;

use super::classify::NotServed;
use super::search_reach::ReferenceTargets;
use super::Interaction;

impl Interaction {
    /// The [`Interaction::Batch`] or [`Interaction::Transaction`] `body` is.
    ///
    /// # Errors
    ///
    /// [`NotServed::MalformedBody`] when `body` is not a Bundle of type
    /// `batch` or `transaction`, or holds an entry that is no interaction.
    pub fn of_bundle(
        reference_targets: &ReferenceTargets,
        body: &Bytes,
    ) -> Result<Self, NotServed> {
        todo!()
    }
}
