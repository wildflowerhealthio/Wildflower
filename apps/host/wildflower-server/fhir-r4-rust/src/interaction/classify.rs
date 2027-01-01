//! MODEL SKETCH, not compiled (see `interaction/mod.rs`).
//!
//! Which request is which [`Interaction`]: the path shapes. This is the one
//! place that knows them. A shape not listed here is not an interaction, so a
//! route a later HFS release adds is not served until a case is added here.
//!
//! The shapes, for a `[type]` that is an [`R4ResourceType`] and an `[id]`
//! or `[vid]` that is a [`FhirId`]. `HEAD` is read as `GET` throughout.
//!
//! | Method | Path | Interaction |
//! | --- | --- | --- |
//! | `GET` | `/metadata` | `Capabilities` |
//! | `GET` | `/[type]/[id]` | `Read` |
//! | `GET` | `/[type]/[id]/_history/[vid]` | `Vread` |
//! | `PUT` | `/[type]/[id]` | `Update`, by id |
//! | `PUT` | `/[type]` | `Update`, by criteria |
//! | `PATCH` | `/[type]/[id]` | `Patch`, by id |
//! | `PATCH` | `/[type]` | `Patch`, by criteria |
//! | `DELETE` | `/[type]/[id]` | `Delete`, by id |
//! | `DELETE` | `/[type]` | `Delete`, by criteria |
//! | `POST` | `/[type]` | `Create` |
//! | `GET` | `/[type]` | `SearchType` |
//! | `POST` | `/[type]/_search` | `SearchType`, parameters in the form body |
//! | `GET` | `/[compartment]/[id]/[type]` | `SearchCompartment` |
//! | `GET` | `/` with a query; `GET`, `POST` `/_search` | `SearchSystem` |
//! | `GET` | `/[type]/[id]/_history` | `HistoryInstance` |
//! | `GET` | `/[type]/_history` | `HistoryType` |
//! | `GET` | `/_history` | `HistorySystem` |
//! | `POST` | `/` | `Batch` or `Transaction`, by the Bundle's `type` |
//! | `GET` | `/$versions` | `Operation::Versions` |
//! | `POST` | `/[type]/$validate` | `Operation::Validate`, the body's resource |
//! | `GET`, `POST` | `/[type]/[id]/$validate` | `Operation::Validate`, the stored one |
//! | `GET`, `POST` | `/Patient/$everything` | `Operation::PatientEverything`, every patient |
//! | `GET`, `POST` | `/Patient/[id]/$everything` | `Operation::PatientEverything`, one patient |
//! | `GET`, `POST` | `/$export`, `/Patient/$export`, `/Group/[id]/$export` | `Operation::Export` |
//! | `GET` | `/export-status/[job]` | `BulkData`, status |
//! | `DELETE` | `/export-status/[job]` | `BulkData`, delete |
//! | `GET` | `/export-file/[job]/[part]` | `BulkData`, output file |
//!
//! Anything else is `None`: HFS's own surfaces (its tenant administration,
//! console, SQL-on-FHIR, `$nl-search`, `$reindex`, `$purge`, bulk submit,
//! liveness and readiness probes), a `$[name]` at a level or on a type not
//! listed, and a path with a segment that is neither a type, an id, nor one of
//! the words above.

use axum::extract::Request;
use axum::http::Method;

use super::search_reach::ReferenceTargets;
use super::Interaction;

/// The parts of a request that say which interaction it is, apart from a
/// body. A bundle entry's `request` has exactly these, so an entry is
/// classified as a request of its own is.
#[derive(Debug, Clone, Copy)]
pub struct RequestLine<'a> {
    pub method: &'a Method,
    /// The path relative to the FHIR base, with or without a leading `/`: a
    /// request's path, or the path of an entry's `request.url`.
    pub path: &'a str,
    /// The query, without its `?`.
    pub query: Option<&'a str>,
    /// The `If-None-Exist` header, or an entry's `request.ifNoneExist`.
    pub if_none_exist: Option<&'a str>,
}

impl Interaction {
    /// The interaction `line` asks for, when the line alone says it; `None`
    /// when it asks for none, and for the three shapes whose body decides
    /// (`POST /`, `POST /[type]/_search`, and a `POST` of an operation that
    /// takes its `_type` in a `Parameters` body), which only
    /// [`InteractionRequest::classify`] reads.
    ///
    /// Bundle entries are classified with this, which is why an entry can be
    /// neither a batch nor a transaction.
    #[must_use]
    pub fn of_request_line(
        reference_targets: &ReferenceTargets,
        line: RequestLine<'_>,
    ) -> Option<Interaction> {
        todo!()
    }

    /// Whether `method` and `path` have the shape of an interaction, whatever
    /// a query or body would add. What the host's root fallback asks before it
    /// hands a request to the FHIR router (`fhir_r4_route.rs`).
    #[must_use]
    pub fn is_named_by(method: &Method, path: &str) -> bool {
        todo!()
    }
}

/// A request and the interaction it is.
///
/// Made only by [`classify`](InteractionRequest::classify), so the two cannot
/// disagree: nothing can pair one request with another's interaction. Its body
/// is held whole, read once here when the body decides the interaction.
pub struct InteractionRequest {
    interaction: Interaction,
    request: Request,
}

impl InteractionRequest {
    /// Classify `request`, reading its body when the body decides: a
    /// Bundle's `type`, entries and conditional references
    /// ([`super::bundle_entries`]), a `POST` search's form parameters
    /// ([`super::search_reach`]), an operation's `Parameters`.
    ///
    /// # Errors
    ///
    /// [`NotServed::NotAnInteraction`] for a request that is none, and
    /// [`NotServed::MalformedBody`] for one whose line names an interaction
    /// and whose body cannot be read as that interaction's.
    pub async fn classify(
        reference_targets: &ReferenceTargets,
        request: Request,
    ) -> Result<Self, NotServed> {
        todo!()
    }

    #[must_use]
    pub fn interaction(&self) -> &Interaction {
        &self.interaction
    }
}

/// Why a request is not served, before anything is asked of its caller.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum NotServed {
    /// The request is no interaction: the host's `404`.
    NotAnInteraction,
    /// The line names an interaction whose body cannot be read as one: a
    /// Bundle of another `type`, an entry that is no interaction, a nested
    /// bundle. A `400` with an `OperationOutcome` naming the entry.
    MalformedBody { diagnostics: String },
}
