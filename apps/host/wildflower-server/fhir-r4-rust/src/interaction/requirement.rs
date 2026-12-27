//! MODEL SKETCH, not compiled (see `interaction/mod.rs`).
//!
//! What each interaction needs of its caller. This is the one place that maps
//! an interaction to permissions, and the one place that says which scope
//! contexts count.
//!
//! The letters are SMART App Launch 2's ("Scopes for requesting FHIR
//! Resources"): `c` type-level create; `r` instance-level read, vread and
//! history; `u` instance-level update and patch (an update that creates is
//! within it); `d` instance-level delete; `s` type- and system-level search
//! and history. SMART defines none for a batch or transaction and has them
//! judged by the requests within, which is [`Interaction::Batch`]'s rule here.
//! Where SMART is silent (included types, chained types, operations) the rule
//! is this file's own, in the table below.
//!
//! | Interaction | Needs |
//! | --- | --- |
//! | `Capabilities`, `Operation::Versions` | nothing: public |
//! | `Read`, `Vread`, `HistoryInstance` | `r` on the type |
//! | `Update`, `Patch` by id | `u` on the type |
//! | `Delete` by id | `d` on the type |
//! | `Create` | `c` on the type |
//! | `Create` with `If-None-Exist`; `Update`, `Patch`, `Delete` by criteria | the write's letter and `s` on the type, and what the criteria reach |
//! | `SearchType`, `SearchCompartment` | `s` on the type searched, and what the parameters reach |
//! | `SearchSystem` | `s` on each type searched (every type without `_type`), and what the parameters reach |
//! | what a search reaches | `r` on each type returned beside the matches; `s` on each type matched through |
//! | `HistoryType` | `s` on the type |
//! | `HistorySystem` | `s` on every type |
//! | `Batch` | what each entry needs |
//! | `Transaction` | what each entry needs, and what each conditional reference's search needs |
//! | `Operation::Validate` | `c` on the type for a resource in the body; `r` for the stored one |
//! | `Operation::PatientEverything`, every patient | `r` on `Patient` and on each type returned (every type without `_type`) |
//! | `Operation::PatientEverything`, one patient | `r` on `Patient`; each other type is a search of its own, left out when the caller may not make it |
//! | `Operation::Export` | `r` on each type exported (every type without `_type`), and on `Group` for a group's |
//! | `BulkData` | `r` on every type |
//!
//! "Every type" is the wildcard: only a grant holding `*` at that letter
//! covers it, never a list of types however long.

use wildflowerhealthio_scopes::{Permission, ResourceType, Scope};

use super::Interaction;

/// What an interaction needs of its caller.
///
/// Two cases, so that an interaction nobody wrote a rule for cannot pass for
/// one that deliberately asks nothing: [`Interaction::requirement`] is an
/// exhaustive match, and `Public` is written out for the two interactions that
/// are.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum InteractionRequirement {
    /// Served to anyone, with no token: what a client reads before it holds
    /// one.
    Public,
    /// Served to a verified caller whose grant covers every one of these.
    /// Empty only for a bundle with no entry that needs any.
    Scopes(Vec<Scope>),
}

impl Interaction {
    /// What this interaction needs, by the table above. A bundle's is the
    /// concatenation of its entries', so its refusal names every scope any
    /// entry lacks.
    #[must_use]
    pub fn requirement(&self) -> InteractionRequirement {
        todo!()
    }
}

/// `permission` on `resource`, as a scope a grant is asked to cover.
///
/// Stated in the `user` context, and that choice is the whole context rule,
/// carried by `scopes-rust`'s own `ContextLevel::covers`:
///
/// - a `system/` scope covers it: the client may reach every record of the
///   type;
/// - a `user/` scope covers it: the server has one Owner and no per-user
///   record rules, so what a user may reach is every record of the type;
/// - a `patient/` scope does not: it grants one patient's compartment, the
///   server's tokens name no patient, and the gate confines nothing to a
///   compartment. A grant holding only `patient/` scopes is refused every
///   interaction that is not public.
///
/// When a token can name its patient, a requirement gains a second form
/// (this permission within that patient's compartment) and this function is
/// where it is added.
fn access_to(resource: ResourceType, permission: Permission) -> Scope {
    todo!("Scope::FhirResource in ContextLevel::User")
}
