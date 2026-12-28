//! [`RequestedLaunch`] — the launch a `$set-context` request asks for, read
//! from its `Parameters`, and the [`ParametersRefusal`] naming what this
//! server won't take.

use helios_fhir::r4::{Parameters, ParametersParameter, ParametersParameterValue, Reference};

/// The `appID` input parameter: the HALO catalog entry id of the app to launch.
const APP_ID: &str = "appID";

/// The `patient` input parameter: a reference to the Patient the launch binds.
const PATIENT: &str = "patient";

/// The launch a `$set-context` request asks for.
#[derive(Debug, PartialEq, Eq)]
pub(crate) struct RequestedLaunch {
    /// The app's HALO catalog entry id: the `software_id` of the OAuth client
    /// the launch is for.
    pub(crate) app_id: String,
    /// The id of the Patient the launch binds, if any.
    pub(crate) patient_id: Option<String>,
}

/// Why a `$set-context` request's parameters were refused. Nothing is minted
/// on any of them.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum ParametersRefusal {
    /// No `appID`. HALO makes it optional, but without it there is no client
    /// to bind the launch to, and this server mints no unbound launch.
    MissingAppId,
    /// A parameter this server doesn't serve, named as it was sent: every
    /// HALO input but `appID` and `patient`, and any other name.
    NotServed(String),
    /// `appID` or `patient` given more than once.
    Repeated(&'static str),
    /// An `appID` with no `valueString`.
    AppIdNotAString,
    /// A `patient` that isn't a `valueReference` to a Patient on this server.
    PatientNotOnThisServer,
}

impl RequestedLaunch {
    /// Read the launch `parameters` asks for. `fhir_base` is this server's
    /// FHIR base, which an absolute `patient` reference must start with.
    ///
    /// # Errors
    ///
    /// The first [`ParametersRefusal`] the parameters meet, in their order.
    pub(crate) fn try_from_parameters(
        parameters: &Parameters,
        fhir_base: &str,
    ) -> Result<Self, ParametersRefusal> {
        let mut app_id = None;
        let mut patient_id = None;
        for parameter in parameters.parameter.iter().flatten() {
            match parameter.name.value.as_deref().unwrap_or_default() {
                APP_ID => set_once(&mut app_id, APP_ID, app_id_of(parameter)?)?,
                PATIENT => set_once(
                    &mut patient_id,
                    PATIENT,
                    patient_id_of(parameter, fhir_base)?,
                )?,
                name => return Err(ParametersRefusal::NotServed(name.to_owned())),
            }
        }
        Ok(RequestedLaunch {
            app_id: app_id.ok_or(ParametersRefusal::MissingAppId)?,
            patient_id,
        })
    }
}

impl ParametersRefusal {
    /// The FHIR `IssueType` code of the refusal's `OperationOutcome` issue.
    pub(crate) fn issue_code(&self) -> &'static str {
        match self {
            ParametersRefusal::MissingAppId => "required",
            ParametersRefusal::NotServed(_) => "not-supported",
            ParametersRefusal::Repeated(_)
            | ParametersRefusal::AppIdNotAString
            | ParametersRefusal::PatientNotOnThisServer => "invalid",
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
            ParametersRefusal::Repeated(name) => format!("`{name}` may be given only once."),
            ParametersRefusal::AppIdNotAString => {
                format!("`{APP_ID}` must be a `valueString`.")
            }
            ParametersRefusal::PatientNotOnThisServer => format!(
                "`{PATIENT}` must be a `valueReference` to a Patient on this server: \
                 `Patient/<id>`, or that after this server's FHIR base."
            ),
        }
    }
}

/// Fill `slot` with `value`, the value of the parameter `name`, refusing a
/// second one.
fn set_once(
    slot: &mut Option<String>,
    name: &'static str,
    value: String,
) -> Result<(), ParametersRefusal> {
    match slot.replace(value) {
        None => Ok(()),
        Some(_) => Err(ParametersRefusal::Repeated(name)),
    }
}

/// The app id an `appID` parameter carries.
fn app_id_of(parameter: &ParametersParameter) -> Result<String, ParametersRefusal> {
    match &parameter.value {
        Some(ParametersParameterValue::String(app_id)) => app_id.value.clone(),
        _ => None,
    }
    .ok_or(ParametersRefusal::AppIdNotAString)
}

/// The id of the Patient a `patient` parameter references on this server,
/// whose FHIR base is `fhir_base`.
fn patient_id_of(
    parameter: &ParametersParameter,
    fhir_base: &str,
) -> Result<String, ParametersRefusal> {
    match &parameter.value {
        Some(ParametersParameterValue::Reference(reference)) => {
            patient_id_on_this_server(reference, fhir_base)
        }
        _ => None,
    }
    .ok_or(ParametersRefusal::PatientNotOnThisServer)
}

/// The id of the Patient `reference` names on this server: its `reference`
/// is `Patient/<id>`, or that after `fhir_base` and a `/`, with no version,
/// and its `type`, when given, is `Patient`. `None` for anything else.
fn patient_id_on_this_server(reference: &Reference, fhir_base: &str) -> Option<String> {
    let typed_as_patient = reference
        .r#type
        .as_ref()
        .is_none_or(|resource_type| resource_type.value.as_deref() == Some("Patient"));
    let literal = reference.reference.as_ref()?.value.as_deref()?;
    let relative = literal
        .strip_prefix(fhir_base)
        .and_then(|after_base| after_base.strip_prefix('/'))
        .unwrap_or(literal);
    let id = relative.strip_prefix("Patient/")?;
    (typed_as_patient && is_fhir_id(id)).then(|| id.to_owned())
}

/// Whether `id` matches the FHIR `id` grammar `[A-Za-z0-9\-\.]{1,64}`, which
/// also keeps a version (`/_history/…`) or a query out of a reference.
fn is_fhir_id(id: &str) -> bool {
    (1..=64).contains(&id.len())
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'.')
}
