//! [`RequestedLaunch`] — the launch a `$set-context` request asks for, read
//! from its `Parameters`, and the [`ParametersRefusal`] naming what this
//! server won't take.

use helios_fhir::r4::{Parameters, ParametersParameter, ParametersParameterValue};

/// The name of HALO's app id input parameter, as its parameter table and
/// `OperationDefinition` spell it.
pub(crate) const APP_ID: &str = "appID";

/// The same parameter as HALO's own request examples spell it.
const APP_ID_AS_EXAMPLED: &str = "appId";

/// HALO's `patient` input parameter, which this server doesn't serve yet.
const PATIENT: &str = "patient";

/// The launch a `$set-context` request asks for.
#[derive(Debug, PartialEq, Eq)]
pub(crate) struct RequestedLaunch {
    /// The app's HALO catalog entry id, which names the OAuth client the
    /// launch is for: the one registered under it as its `software_id`.
    pub(crate) software_id: String,
}

/// Why a `$set-context` request's parameters were refused. Nothing is minted
/// on any of them.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum ParametersRefusal {
    /// No app id. HALO makes it optional, but without it there is no client
    /// to bind the launch to, and this server mints no unbound launch.
    MissingAppId,
    /// A parameter this server doesn't serve, named as it was sent: every
    /// HALO input but the app id, and any other name.
    NotServed(String),
    /// `patient`, which this server doesn't serve yet: nothing here checks
    /// that the reference names a patient on this server, or reduces it to
    /// the bare id a launch binds, so no launch is minted bound to one.
    PatientNotServedYet,
    /// The app id given more than once, under either spelling; the name is
    /// the second one, as it was sent.
    Repeated(String),
    /// An app id that isn't a non-empty `valueString` alone, named as it was
    /// sent.
    AppIdNotAString(String),
}

impl RequestedLaunch {
    /// Read the launch `parameters` asks for.
    ///
    /// # Errors
    ///
    /// The first [`ParametersRefusal`] the parameters meet, in their order.
    pub(crate) fn try_from_parameters(parameters: &Parameters) -> Result<Self, ParametersRefusal> {
        let mut software_id = None;
        for parameter in parameters.parameter.iter().flatten() {
            let name = parameter.name.value.as_deref().unwrap_or_default();
            match name {
                APP_ID | APP_ID_AS_EXAMPLED => {
                    let value = string_value_of(parameter)
                        .ok_or_else(|| ParametersRefusal::AppIdNotAString(name.to_owned()))?;
                    if software_id.replace(value).is_some() {
                        return Err(ParametersRefusal::Repeated(name.to_owned()));
                    }
                }
                PATIENT => return Err(ParametersRefusal::PatientNotServedYet),
                name => return Err(ParametersRefusal::NotServed(name.to_owned())),
            }
        }
        Ok(RequestedLaunch {
            software_id: software_id.ok_or(ParametersRefusal::MissingAppId)?,
        })
    }
}

impl ParametersRefusal {
    /// The FHIR `IssueType` code of the refusal's `OperationOutcome` issue.
    pub(crate) fn issue_code(&self) -> &'static str {
        match self {
            ParametersRefusal::MissingAppId => "required",
            ParametersRefusal::NotServed(_) | ParametersRefusal::PatientNotServedYet => {
                "not-supported"
            }
            ParametersRefusal::Repeated(_) | ParametersRefusal::AppIdNotAString(_) => "invalid",
        }
    }

    /// The refusal, for the caller's developer.
    pub(crate) fn text(&self) -> String {
        match self {
            ParametersRefusal::MissingAppId => {
                format!("`{APP_ID}` is required: a launch here is always for the app's own client.")
            }
            ParametersRefusal::NotServed(name) => {
                format!("This server doesn't take the `{name}` parameter.")
            }
            ParametersRefusal::PatientNotServedYet => format!(
                "This server can't set a `{PATIENT}` yet: the app chooses its patient \
                 itself."
            ),
            ParametersRefusal::Repeated(name) => format!(
                "`{name}` repeats the app id: give `{APP_ID}` (or `{APP_ID_AS_EXAMPLED}`) once."
            ),
            ParametersRefusal::AppIdNotAString(name) => {
                format!("`{name}` must be a non-empty `valueString`, with no `part` or `resource`.")
            }
        }
    }
}

/// The text of `parameter`'s `valueString`, if that is all it carries: no
/// `part`, no `resource`, and a non-empty value.
fn string_value_of(parameter: &ParametersParameter) -> Option<String> {
    if parameter.part.is_some() || parameter.resource.is_some() {
        return None;
    }
    match &parameter.value {
        Some(ParametersParameterValue::String(value)) => value.value.clone(),
        _ => None,
    }
    .filter(|value| !value.is_empty())
}
