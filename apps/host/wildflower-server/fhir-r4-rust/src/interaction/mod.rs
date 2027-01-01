//! MODEL SKETCH, not compiled: no `mod` line names this folder, so the crate
//! builds without it. Signatures and doc comments to agree the model; bodies
//! are `todo!()`. The model in a page: `docs/Interaction Gate Explanation.md`.
//!
//! One FHIR interaction: what a request to the FHIR API asks the server to
//! do. The cases and their names are the R4 RESTful API's
//! (<https://hl7.org/fhir/R4/http.html>) and `CapabilityStatement`'s
//! interaction codes, plus the three requests the Bulk Data Access guide
//! defines beside `$export`.
//!
//! This file owns what an interaction *is*. Four rules that could each change
//! without it changing have their own files:
//!
//! - [`classify`]: which request is which interaction (the path shapes).
//! - [`search_reach`]: which types a search's parameters reach.
//! - [`bundle_entries`]: which interactions a batch or transaction holds.
//! - [`requirement`]: what each interaction needs of its caller.

pub(crate) mod bundle_entries;
pub(crate) mod classify;
pub(crate) mod requirement;
pub(crate) mod search_reach;

use wildflowerhealthio_scopes::ResourceType;

pub use self::search_reach::SearchReach;

/// One FHIR interaction a request asks for.
///
/// A value of this type exists only for a request [`classify`] recognised, so
/// holding one says the request is among those the server offers. It says
/// nothing about the caller: that is [`requirement::InteractionRequirement`]'s.
///
/// Every `id` is a [`FhirId`] and every `resource_type` an
/// [`R4ResourceType`], so an operation name or a `_history` can never be read
/// as an id, nor an unknown word as a type.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Interaction {
    /// `GET /metadata`.
    Capabilities,
    /// `GET|HEAD /[type]/[id]`.
    Read {
        resource_type: R4ResourceType,
        id: FhirId,
    },
    /// `GET|HEAD /[type]/[id]/_history/[vid]`.
    Vread {
        resource_type: R4ResourceType,
        id: FhirId,
        version_id: FhirId,
    },
    /// `PUT /[type]/[id]`, or the conditional `PUT /[type]?[criteria]`.
    Update {
        resource_type: R4ResourceType,
        target: WriteTarget,
    },
    /// `PATCH /[type]/[id]`, or the conditional `PATCH /[type]?[criteria]`.
    Patch {
        resource_type: R4ResourceType,
        target: WriteTarget,
    },
    /// `DELETE /[type]/[id]`, or the conditional `DELETE /[type]?[criteria]`.
    Delete {
        resource_type: R4ResourceType,
        target: WriteTarget,
    },
    /// `POST /[type]`. With an `If-None-Exist` header (a bundle entry's
    /// `ifNoneExist`) it is the conditional create, and `if_none_exist` is
    /// what those criteria reach.
    Create {
        resource_type: R4ResourceType,
        if_none_exist: Option<SearchReach>,
    },
    /// `GET|HEAD /[type]?[parameters]` and `POST /[type]/_search`.
    SearchType {
        resource_type: R4ResourceType,
        reach: SearchReach,
    },
    /// `GET|HEAD /[compartment]/[id]/[type]?[parameters]`: a search of one
    /// type within one compartment.
    SearchCompartment {
        compartment_type: R4ResourceType,
        compartment_id: FhirId,
        resource_type: R4ResourceType,
        reach: SearchReach,
    },
    /// `GET|HEAD /?[parameters]` and `/_search`: a search across types.
    /// `searched` is its `_type` list, or [`ResourceType::Wildcard`] without
    /// one.
    SearchSystem {
        searched: Vec<ResourceType>,
        reach: SearchReach,
    },
    /// `GET|HEAD /[type]/[id]/_history`.
    HistoryInstance {
        resource_type: R4ResourceType,
        id: FhirId,
    },
    /// `GET|HEAD /[type]/_history`.
    HistoryType { resource_type: R4ResourceType },
    /// `GET|HEAD /_history`.
    HistorySystem,
    /// `POST /` with a `batch` Bundle: its entries, each an interaction of
    /// its own. An entry is never itself a batch or transaction
    /// ([`bundle_entries`]).
    Batch { entries: Vec<Interaction> },
    /// `POST /` with a `transaction` Bundle: its entries, and one search for
    /// each conditional reference its resources hold (a `reference` given as
    /// `[type]?[criteria]`, which R4 resolves in a transaction only). Each of
    /// `conditional_references` is a [`Interaction::SearchType`].
    Transaction {
        entries: Vec<Interaction>,
        conditional_references: Vec<Interaction>,
    },
    /// `GET|POST` of a `$[name]` at system, type or instance level, for the
    /// operations the server offers by name.
    Operation(Operation),
    /// A request of the Bulk Data Access guide about one `$export` job, at
    /// the URLs the kick-off's response hands out.
    BulkData(BulkDataRequest),
}

/// An operation the server offers, by name. One case for each name, holding
/// what that operation is asked about: a `$[name]` with no case here is not an
/// interaction.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Operation {
    /// `GET /$versions`.
    Versions,
    /// `POST /[type]/$validate` (a resource in the body) or
    /// `GET|POST /[type]/[id]/$validate` (the stored one).
    Validate {
        resource_type: R4ResourceType,
        stored: Option<FhirId>,
    },
    /// `GET|POST /Patient/$everything` or `/Patient/[id]/$everything`.
    /// `returned` is its `_type` list, or [`ResourceType::Wildcard`] without
    /// one.
    PatientEverything {
        patients: EverythingPatients,
        returned: Vec<ResourceType>,
    },
    /// `GET|POST /$export`, `/Patient/$export` or `/Group/[id]/$export`: the
    /// kick-off of an export job. `exported` is its `_type` list, or
    /// [`ResourceType::Wildcard`] without one.
    Export {
        of: ExportedPopulation,
        exported: Vec<ResourceType>,
    },
}

/// Whose record a `$everything` gathers.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum EverythingPatients {
    /// `/Patient/$everything`: every patient's.
    Every,
    /// `/Patient/[id]/$everything`: one patient's. Served by this crate's own
    /// handler, which performs a read and a search for each type as
    /// interactions of their own.
    One(FhirId),
}

/// Whose data a `$export` exports.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ExportedPopulation {
    /// `/$export`.
    System,
    /// `/Patient/$export`.
    AllPatients,
    /// `/Group/[id]/$export`.
    Group(FhirId),
}

/// A Bulk Data request about an export job already kicked off.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum BulkDataRequest {
    /// `GET /export-status/[job]`.
    Status { job_id: String },
    /// `DELETE /export-status/[job]`.
    Delete { job_id: String },
    /// `GET /export-file/[job]/[part]`.
    OutputFile { job_id: String, part: String },
}

/// The resource a write names: by its id, or, in the conditional form, by
/// criteria the server searches its type with.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WriteTarget {
    /// `/[type]/[id]`.
    Instance(FhirId),
    /// `/[type]?[criteria]`, with what the criteria reach beyond the type.
    Matching(SearchReach),
}

/// A FHIR logical id: `[A-Za-z0-9\-\.]{1,64}`, the R4 `id` datatype.
///
/// `$export`, `_history` and `a/b` are not ids, so no path segment that means
/// something else can be carried where an id is expected.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct FhirId(String);

impl FhirId {
    /// `segment` as an id, or `None` when it is outside the grammar.
    #[must_use]
    pub fn parse(segment: &str) -> Option<Self> {
        todo!("the grammar; a property test generates ids and non-ids")
    }

    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

/// The name of a resource type FHIR R4 defines, case-sensitive: `Observation`,
/// never `observation` or `*`.
///
/// Decided by `helios_rest::fhir_types::is_valid_resource_type`, the list HFS
/// itself routes by.
#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct R4ResourceType(String);

impl R4ResourceType {
    /// `segment` as a resource type, or `None` when R4 defines none of that
    /// name.
    #[must_use]
    pub fn parse(segment: &str) -> Option<Self> {
        todo!()
    }

    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

/// The scope grammar's word for the same type, for stating a requirement.
impl From<&R4ResourceType> for ResourceType {
    fn from(resource_type: &R4ResourceType) -> Self {
        ResourceType::Known(resource_type.0.clone())
    }
}
