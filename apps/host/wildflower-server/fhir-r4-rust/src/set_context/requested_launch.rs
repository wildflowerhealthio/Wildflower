//! [`RequestedLaunch`] — the launch a `$set-context` request asks for, read
//! from its `Parameters`, and the [`ParametersRefusal`] naming what this
//! server won't take.

use helios_fhir::r4::{Parameters, ParametersParameter, ParametersParameterValue, Reference};
use wildflowerhealthio_shared_structures::fhir_id::is_fhir_id;

/// The name of HALO's app id input parameter, as its parameter table and
/// `OperationDefinition` spell it.
pub(crate) const APP_ID: &str = "appID";

/// The same parameter as HALO's own request examples spell it.
const APP_ID_AS_EXAMPLED: &str = "appId";

/// HALO's `patient` input parameter: a `valueReference` to the patient the
/// launch is for.
const PATIENT: &str = "patient";

/// The resource type a `patient` reference must name.
const PATIENT_TYPE: &str = "Patient";

/// The launch a `$set-context` request asks for.
#[derive(Debug, PartialEq, Eq)]
pub(crate) struct RequestedLaunch {
    /// The app's HALO catalog entry id, which names the OAuth client the
    /// launch is for: the one registered under it as its `software_id`.
    pub(crate) software_id: String,
    /// The bare id (`pat-1`) of the patient the launch binds, read from a
    /// `patient` reference to a `Patient` on this server; `None` when the
    /// request names no patient. Nothing checks that the patient exists:
    /// binding one grants nothing until the Owner approves it or a grant's
    /// patient limit admits it.
    pub(crate) patient: Option<String>,
}

/// Why a `$set-context` request's parameters were refused. Nothing is minted
/// on any of them.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum ParametersRefusal {
    /// No app id. HALO makes it optional, but without it there is no client
    /// to bind the launch to, and this server mints no unbound launch.
    MissingAppId,
    /// A parameter this server doesn't serve, named as it was sent: every
    /// HALO input but the app id and `patient`, and any other name.
    NotServed(String),
    /// `patient` that isn't a `valueReference` with a `reference` alone: no
    /// `part` or `resource`, and a `type`, if given, of `Patient`.
    PatientNotAReference,
    /// A `patient` reference, as it was sent, that isn't `Patient/<id>` or
    /// that path under this server's FHIR base: another server's, another
    /// resource type's, a versioned one, an id outside FHIR's grammar, or one
    /// of dots alone.
    PatientNotOnThisServer(String),
    /// `patient` given more than once.
    PatientRepeated,
    /// The app id given more than once, under either spelling; the name is
    /// the second one, as it was sent.
    Repeated(String),
    /// An app id that isn't a non-empty `valueString` alone, named as it was
    /// sent.
    AppIdNotAString(String),
}

impl RequestedLaunch {
    /// Read the launch `parameters` asks for, of a server whose FHIR base is
    /// `fhir_base` (its origin, with no trailing slash).
    ///
    /// # Errors
    ///
    /// The first [`ParametersRefusal`] the parameters meet, in their order.
    pub(crate) fn try_from_parameters(
        fhir_base: &str,
        parameters: &Parameters,
    ) -> Result<Self, ParametersRefusal> {
        let mut software_id = None;
        let mut patient = None;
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
                PATIENT => {
                    let patient_id = patient_id_under(fhir_base, parameter)?;
                    if patient.replace(patient_id).is_some() {
                        return Err(ParametersRefusal::PatientRepeated);
                    }
                }
                name => return Err(ParametersRefusal::NotServed(name.to_owned())),
            }
        }
        Ok(RequestedLaunch {
            software_id: software_id.ok_or(ParametersRefusal::MissingAppId)?,
            patient,
        })
    }
}

impl ParametersRefusal {
    /// The FHIR `IssueType` code of the refusal's `OperationOutcome` issue.
    pub(crate) fn issue_code(&self) -> &'static str {
        match self {
            ParametersRefusal::MissingAppId => "required",
            ParametersRefusal::NotServed(_) => "not-supported",
            ParametersRefusal::PatientNotAReference
            | ParametersRefusal::PatientNotOnThisServer(_)
            | ParametersRefusal::PatientRepeated
            | ParametersRefusal::Repeated(_)
            | ParametersRefusal::AppIdNotAString(_) => "invalid",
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
            ParametersRefusal::PatientNotAReference => format!(
                "`{PATIENT}` must be a `valueReference` with a `reference`, and no `part` or \
                 `resource`; its `type`, if given, must be `{PATIENT_TYPE}`."
            ),
            ParametersRefusal::PatientNotOnThisServer(reference) => format!(
                "`{PATIENT}` must reference a patient on this server as \
                 `{PATIENT_TYPE}/<id>`, or that path under this server's FHIR base, with no \
                 version: `{reference}` doesn't."
            ),
            ParametersRefusal::PatientRepeated => {
                format!("`{PATIENT}` is given more than once: a launch is for one patient.")
            }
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

/// The bare id of the patient `parameter` references under `fhir_base`: its
/// `valueReference`'s `reference`, `Patient/<id>` or that path under
/// `fhir_base`, with `<id>` in FHIR's id grammar and not made of dots alone
/// (`.` and `..` are path segments a URL folds away). A versioned reference
/// (`…/_history/<version>`) leaves a `/` in `<id>`, so it is refused with the
/// rest.
fn patient_id_under(
    fhir_base: &str,
    parameter: &ParametersParameter,
) -> Result<String, ParametersRefusal> {
    let reference_text = match parameter {
        ParametersParameter {
            value: Some(ParametersParameterValue::Reference(reference)),
            part: None,
            resource: None,
            ..
        } if names_patient_type(reference) => reference
            .reference
            .as_ref()
            .and_then(|text| text.value.clone()),
        _ => None,
    }
    .ok_or(ParametersRefusal::PatientNotAReference)?;
    let relative_reference = reference_text
        .strip_prefix(fhir_base)
        .and_then(|path| path.strip_prefix('/'))
        .unwrap_or(&reference_text);
    relative_reference
        .strip_prefix(PATIENT_TYPE)
        .and_then(|path| path.strip_prefix('/'))
        .filter(|id| is_fhir_id(id) && !id.bytes().all(|byte| byte == b'.'))
        .map(str::to_owned)
        .ok_or_else(|| ParametersRefusal::PatientNotOnThisServer(reference_text.clone()))
}

/// Whether `reference`'s `type` is `Patient`, or it gives none.
fn names_patient_type(reference: &Reference) -> bool {
    reference
        .r#type
        .as_ref()
        .and_then(|reference_type| reference_type.value.as_deref())
        .is_none_or(|reference_type| reference_type == PATIENT_TYPE)
}
