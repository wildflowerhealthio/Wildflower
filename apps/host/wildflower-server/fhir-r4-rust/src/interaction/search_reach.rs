//! MODEL SKETCH, not compiled (see `interaction/mod.rs`).
//!
//! Which resource types a search's parameters reach beyond the type searched.
//! This is the one place that reads search parameter syntax.
//!
//! | Parameter | Reaches | As |
//! | --- | --- | --- |
//! | `_include=[source]:[parameter]:[target]` | `[target]` | returned |
//! | `_include=[source]:[parameter]` | every type the parameter may point at | returned |
//! | `_include=*` | every type | returned |
//! | `_revinclude=[source]:[parameter]` | `[source]` | returned |
//! | `_revinclude=*` | every type | returned |
//! | `[parameter]:[type].[rest]` | `[type]`, then what `[rest]` reaches from it | matched through |
//! | `[parameter].[rest]` | every type the parameter may point at, then `[rest]` from each | matched through |
//! | `_has:[type]:[reference]:[rest]` | `[type]`, then what `[rest]` reaches from it | matched through |
//! | `_list=[id]` | `List` | matched through |
//! | a plain parameter, and `_id`, `_lastUpdated`, `_tag`, `_profile`, `_security`, `_text`, `_content`, `_count`, `_sort`, `_summary`, `_elements`, `_total`, `_format`, `_pretty`, the paging cursor | nothing | |
//! | any other parameter starting with `_` | every type | both |
//!
//! `:iterate` and `:recurse` on an include change nothing here: the include
//! names its own source type.
//!
//! The last row is the allowlist: a special parameter this file has no rule
//! for is taken to reach everything, so only a caller who may see everything
//! can use it.

use wildflowerhealthio_scopes::ResourceType;

use super::R4ResourceType;

/// The types a search touches beyond the type it searches.
///
/// The two lists need different things of the caller
/// ([`super::requirement`]), which is why they are kept apart. A
/// [`ResourceType::Wildcard`] in either says the parameters name no bound.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SearchReach {
    /// Types whose resources come back beside the matches: `_include` and
    /// `_revinclude`.
    pub returned: Vec<ResourceType>,
    /// Types whose content decides which resources match: each hop of a
    /// chained parameter, `_has`, `_list`.
    pub matched_through: Vec<ResourceType>,
}

impl SearchReach {
    /// What a search of `searched` with `parameters` (a query string or a
    /// form body, decoded to pairs) reaches.
    #[must_use]
    pub fn of_parameters(
        reference_targets: &ReferenceTargets,
        searched: &R4ResourceType,
        parameters: &[(String, String)],
    ) -> Self {
        todo!()
    }
}

/// For each resource type and reference search parameter, the types the
/// parameter may point at: `Observation` `subject` → `Patient`, `Group`,
/// `Device`, `Location`.
///
/// Read once at setup from the R4 `SearchParameter` bundle the host already
/// deploys for HFS (`FhirR4Config::search_parameter_data_dir`), each
/// parameter's `base` and `target`. A parameter the bundle does not define
/// points at every type.
pub struct ReferenceTargets {/* (base type, code) → target types */}

impl ReferenceTargets {
    /// # Errors
    ///
    /// When the bundle at `search_parameter_bundle` cannot be read.
    pub fn load(search_parameter_bundle: &std::path::Path) -> anyhow::Result<Self> {
        todo!()
    }

    /// The types `parameter` of `resource_type` may point at.
    #[must_use]
    pub fn targets_of(&self, resource_type: &R4ResourceType, parameter: &str) -> Vec<ResourceType> {
        todo!()
    }
}
