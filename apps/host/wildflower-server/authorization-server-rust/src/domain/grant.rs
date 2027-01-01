//! Durable consent records — one concrete struct per grant kind, each owning
//! ALL of its fields (shared and payload alike) and diesel-mapped straight to
//! its own table:
//!
//! - [`AuthorizationCodeGrant`] carries the exact `redirect_uri` it covers, so
//!   `/authorize` can issue a code without asking the Owner when a returning
//!   `(client_id, redirect_uri)` pair meets that grant's conditions;
//! - [`DeviceGrant`] carries the paired `device_name`, so an owner can see
//!   which devices they've authorized in Settings.
//!
//! Each holds one set of scopes and one [`PatientLimit`], who the `patient/`
//! scopes among them may reach.
//!
//! The kinds share **behaviour**, not structure: [`CumulativeConsent`] is the
//! re-approval rule (an approval only adds, to the scopes and to the limit,
//! so approving a narrower request never withdraws earlier consent), and the
//! thin [`Grant`] enum is the wire/list seam — its internally-tagged serde writes the `grantType`-tagged JSON the
//! `access-management` `GrantSchema` decodes. Single-kind operations (upserts, keyed
//! lookups) never touch the enum; cross-kind reads come off the `grants` SQL
//! VIEW in [`crate::db`].
//!
//! A grant is the Owner's standing yes, and lasts until the Owner revokes it:
//! nothing about it expires. Revoking one revokes every access token its
//! client holds, deletes the row, and expires every refresh family issued to
//! the client.

use std::collections::BTreeSet;

use chrono::{DateTime, Utc};
use diesel::prelude::{Insertable, Queryable, Selectable};
use serde::{Deserialize, Serialize};
use url::Url;
use utoipa::ToSchema;
use wildflowerhealthio_scopes::{ContextLevel, FhirResourceScope, Scope};

use crate::db::grants::authorization_code::authorization_code_grants;
use crate::db::grants::device::device_grants;
use crate::db::grants::JsonPatientLimit;
use crate::db::shared::{JsonStrings, UrlText};
use crate::domain::authorization_server_error::AuthorizationServerError;

/// Who a grant's `patient/` scopes may reach: anyone, or only the patients it
/// lists. The scopes apply to every patient in the limit alike; there are no
/// scopes per patient. The limit bounds only `patient/` scopes: a grant's
/// `user/` and `system/` scopes reach every patient whatever it says.
///
/// On the wire and in the grant tables it is `{"kind":"anyone"}` or
/// `{"kind":"patients","ids":["…"]}`, the ids being FHIR `Patient` ids.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(tag = "kind", content = "ids", rename_all = "lowercase")]
pub enum PatientLimit {
    /// Every patient, those the server gains later included.
    Anyone,
    /// These patients and nobody else. Empty admits nobody.
    Patients(BTreeSet<String>),
}

impl PatientLimit {
    /// The limit admitting nobody.
    #[must_use]
    pub fn nobody() -> Self {
        PatientLimit::Patients(BTreeSet::new())
    }

    /// Whether `patient` is in the limit.
    #[must_use]
    pub fn admits(&self, patient: &str) -> bool {
        match self {
            PatientLimit::Anyone => true,
            PatientLimit::Patients(patients) => patients.contains(patient),
        }
    }

    /// Whether the limit admits somebody `other` does not.
    #[must_use]
    pub fn admits_someone_outside(&self, other: &PatientLimit) -> bool {
        match (self, other) {
            (_, PatientLimit::Anyone) => false,
            (PatientLimit::Anyone, PatientLimit::Patients(_)) => true,
            (PatientLimit::Patients(patients), PatientLimit::Patients(other_patients)) => {
                !patients.is_subset(other_patients)
            }
        }
    }

    /// Admit everyone `additional` admits as well. Nobody is removed.
    fn widen(&mut self, additional: &PatientLimit) {
        match (&mut *self, additional) {
            (PatientLimit::Anyone, _) => {}
            (PatientLimit::Patients(_), PatientLimit::Anyone) => *self = PatientLimit::Anyone,
            (PatientLimit::Patients(patients), PatientLimit::Patients(additional_patients)) => {
                patients.extend(additional_patients.iter().cloned());
            }
        }
    }

    /// Check `token_patient`, the patient an approval's token is for, against
    /// this limit, the one it approves, and `granted_scopes`, what it grants.
    /// A patient named is one the limit admits; and a granted `patient/`
    /// scope takes one, since the token would otherwise reach nobody. An
    /// approval granting such a scope to neither a patient nor anyone falls
    /// under the second.
    ///
    /// # Errors
    ///
    /// [`AuthorizationServerError::PatientOutsideApprovedLimit`] and
    /// [`AuthorizationServerError::PatientNotNamed`], in that order.
    pub(crate) fn check_token_patient(
        &self,
        token_patient: Option<&str>,
        granted_scopes: &[String],
    ) -> Result<(), AuthorizationServerError> {
        // An empty id names nobody.
        match token_patient.filter(|patient| !patient.is_empty()) {
            Some(patient) if self.admits(patient) => Ok(()),
            Some(patient) => Err(AuthorizationServerError::PatientOutsideApprovedLimit {
                patient: patient.to_owned(),
            }),
            None => {
                let patient_scopes: Vec<String> = patient_context_scopes(granted_scopes)
                    .map(str::to_owned)
                    .collect();
                if patient_scopes.is_empty() {
                    Ok(())
                } else {
                    Err(AuthorizationServerError::PatientNotNamed { patient_scopes })
                }
            }
        }
    }
}

/// The `patient/` scopes among `scopes`, in order: the access a token has to
/// the one patient it names, and the only access a [`PatientLimit`] bounds.
pub(crate) fn patient_context_scopes(scopes: &[String]) -> impl Iterator<Item = &str> {
    scopes.iter().map(String::as_str).filter(|scope| {
        matches!(
            Scope::from(*scope),
            Scope::FhirResource(FhirResourceScope {
                context: ContextLevel::Patient,
                ..
            })
        )
    })
}

/// A standing authorization-code consent: client X may have scopes Y at
/// redirect URI Z. A later request from the client at that redirect gets its
/// code without asking the Owner only when it changes nothing in the
/// client's registration, this grant covers every requested scope, its
/// browser session is live and holds what it asks for (or its browser has
/// gone on past the limited page for this client), and, when it asks for a
/// `patient/` scope, its launch names a patient this grant's limit admits. A
/// grant covering only some scopes pre-ticks them on the consent card.
///
/// The grant holds one set of scopes for everyone in its limit: there are no
/// scopes per patient. An approval that adds a patient brings them every
/// `patient/` scope the grant holds, and one that adds such a scope brings
/// it to everyone already in the limit, so either says it has been shown as
/// much ([`would_widen_patient_access`](Self::would_widen_patient_access)).
///
/// The grant never says whom a token is for. That is the launch's patient,
/// or the one the approval names.
///
/// One grant per `(client_id, redirect_uri)`. Diesel-mapped 1:1 to the
/// `authorization_code_grants` table; on the wire it rides inside
/// [`Grant::AuthorizationCode`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, ToSchema, Queryable, Selectable, Insertable)]
#[serde(rename_all = "camelCase")]
#[diesel(table_name = authorization_code_grants)]
#[diesel(check_for_backend(diesel::sqlite::Sqlite))]
pub struct AuthorizationCodeGrant {
    /// Primary key — a UUID minted at first upsert, unique across BOTH grant
    /// tables (so a bare grant id read through the `grants` view is
    /// unambiguous).
    pub id: String,
    /// `client_id` the Owner approved this grant for.
    pub client_id: String,
    /// Everything the Owner has approved for this client at this redirect,
    /// across every approval; consent is cumulative (see
    /// [`CumulativeConsent`]).
    #[diesel(serialize_as = JsonStrings, deserialize_as = JsonStrings)]
    pub scopes: Vec<String>,
    /// When the Owner gave (or last re-confirmed) consent: the latest
    /// approval.
    #[schema(value_type = String, format = DateTime)]
    pub granted_at: DateTime<Utc>,
    /// When this grant last let a code be issued without asking the Owner,
    /// at `/oauth/authorize` or at the limited page's Continue; `None` until
    /// it first does. A re-approval keeps it.
    #[schema(value_type = Option<String>, format = DateTime, required = true)]
    pub last_used_at: Option<DateTime<Utc>>,
    /// Who the grant's `patient/` scopes may reach, across every approval.
    #[diesel(serialize_as = JsonPatientLimit, deserialize_as = JsonPatientLimit)]
    pub patient_limit: PatientLimit,
    /// The exact redirect URI this grant covers — `/authorize` keys the
    /// consent-skip fast path on `(client_id, redirect_uri)`.
    #[diesel(serialize_as = UrlText, deserialize_as = UrlText)]
    #[schema(value_type = String)]
    pub redirect_uri: Url,
}

impl AuthorizationCodeGrant {
    /// Whether an approval of `granted_scopes` for `approved_limit` would
    /// give somebody `patient/` access beyond what the approval itself
    /// names, so the approver has to be told. Either of two ways:
    ///
    /// - it admits somebody this grant's limit doesn't, who receives the
    ///   `patient/` scopes the grant already holds;
    /// - it adds a `patient/` scope the grant doesn't cover, which somebody
    ///   in this grant's limit whom the approval doesn't name receives.
    #[must_use]
    pub fn would_widen_patient_access(
        &self,
        granted_scopes: &[String],
        approved_limit: &PatientLimit,
    ) -> bool {
        let brings_someone_the_standing_scopes = approved_limit
            .admits_someone_outside(&self.patient_limit)
            && patient_context_scopes(&self.scopes).next().is_some();
        let standing_scopes = wildflowerhealthio_scopes::Grant::parse(&self.scopes);
        let brings_others_a_new_scope = self.patient_limit.admits_someone_outside(approved_limit)
            && patient_context_scopes(granted_scopes)
                .any(|granted| !standing_scopes.covers(&Scope::from(granted)));
        brings_someone_the_standing_scopes || brings_others_a_new_scope
    }
}

/// A standing device pairing: the durable record of an approved device-code
/// flow, keyed on the client and the human-facing device name. It is the
/// Owner's record of which devices they have paired; it never skips a prompt.
/// A refresh family begun by the device's poll records the grant's `id`.
/// Diesel-mapped 1:1 to the
/// `device_grants` table; on the wire it rides inside [`Grant::DeviceCode`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, ToSchema, Queryable, Selectable, Insertable)]
#[serde(rename_all = "camelCase")]
#[diesel(table_name = device_grants)]
#[diesel(check_for_backend(diesel::sqlite::Sqlite))]
pub struct DeviceGrant {
    /// Primary key — a UUID minted at first upsert, unique across BOTH grant
    /// tables.
    pub id: String,
    /// `client_id` the Owner approved this pairing for.
    pub client_id: String,
    /// Scopes the Owner approved; consent is cumulative (see
    /// [`CumulativeConsent`]).
    #[diesel(serialize_as = JsonStrings, deserialize_as = JsonStrings)]
    pub scopes: Vec<String>,
    /// When the Owner gave (or last re-confirmed) consent: the latest
    /// approval.
    #[schema(value_type = String, format = DateTime)]
    pub granted_at: DateTime<Utc>,
    /// When a refresh-token family this pairing earned last rotated; `None`
    /// until one first does. A re-pairing keeps it.
    #[schema(value_type = Option<String>, format = DateTime, required = true)]
    pub last_used_at: Option<DateTime<Utc>>,
    /// Who the pairing's `patient/` scopes may reach, across every approval.
    #[diesel(serialize_as = JsonPatientLimit, deserialize_as = JsonPatientLimit)]
    pub patient_limit: PatientLimit,
    /// The human-facing device name this pairing is keyed on. Defaults to
    /// the client's name when the device didn't name itself.
    pub device_name: String,
}

/// The re-approval rule both grant kinds share — behaviour, not structure:
/// consent is **cumulative**. A later approval unions its scopes into the
/// standing set (order-preserving, no duplicates), adds its patients to the
/// limit and refreshes the consent instant; approving a narrower request, or
/// for fewer patients, never withdraws what was consented to before —
/// revoking the grant is the way to withdraw.
pub trait CumulativeConsent {
    /// Fold a re-approval into this standing grant: union `additional` scopes
    /// in, widen the limit by `approved_limit`, and stamp `granted_at = at`.
    /// `last_used_at` is left as it was.
    fn absorb_reapproval(
        &mut self,
        additional: &[String],
        approved_limit: &PatientLimit,
        at: DateTime<Utc>,
    );
}

impl CumulativeConsent for AuthorizationCodeGrant {
    fn absorb_reapproval(
        &mut self,
        additional: &[String],
        approved_limit: &PatientLimit,
        at: DateTime<Utc>,
    ) {
        union_scopes_into(&mut self.scopes, additional);
        self.patient_limit.widen(approved_limit);
        self.granted_at = at;
    }
}

impl CumulativeConsent for DeviceGrant {
    fn absorb_reapproval(
        &mut self,
        additional: &[String],
        approved_limit: &PatientLimit,
        at: DateTime<Utc>,
    ) {
        union_scopes_into(&mut self.scopes, additional);
        self.patient_limit.widen(approved_limit);
        self.granted_at = at;
    }
}

/// Widen `standing` by `additional` — the shared half of [`CumulativeConsent`].
///
/// [`wildflowerhealthio_scopes::widened_scopes`], not a string union: the scopes are parsed,
/// so re-approving `patient/Patient.cruds` over a standing `patient/Patient.r`
/// records the one broader consent instead of accumulating both spellings, and
/// re-approving what is already consented leaves the row byte-identical. The
/// standing set still only ever grows — the widened list reaches every
/// interaction it reached before.
fn union_scopes_into(standing_ref: &mut Vec<String>, additional: &[String]) {
    *standing_ref = wildflowerhealthio_scopes::widened_scopes(standing_ref, additional);
}

/// The wire/list seam over the two concrete grant kinds — what cross-kind
/// reads (`all_grants`, `grant_by_id`) return and what the `/authorization/grants`
/// endpoints serialize. Internally-tagged on `grantType` with the snake_case
/// kind names, so each variant serializes as its struct's camelCase fields
/// with the tag alongside — the exact `grantType`-tagged union the TS
/// `access-management` `GrantSchema` decodes (pinned by the tests below).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, ToSchema)]
#[serde(tag = "grantType", rename_all = "snake_case")]
pub enum Grant {
    /// A standing consent for a client at one redirect, tagged
    /// `authorization_code`.
    AuthorizationCode(AuthorizationCodeGrant),
    /// A standing device pairing, tagged `device_code`.
    DeviceCode(DeviceGrant),
}

impl Grant {
    /// The grant's id — shared by both kinds (UUIDs, unique across both
    /// tables), read at the seam without unpacking the kind.
    #[must_use]
    pub fn id(&self) -> &str {
        match self {
            Grant::AuthorizationCode(grant) => &grant.id,
            Grant::DeviceCode(grant) => &grant.id,
        }
    }

    /// The `client_id` the grant covers — the revoke path expires this
    /// client's refresh-token families alongside the grant.
    #[must_use]
    pub fn client_id(&self) -> &str {
        match self {
            Grant::AuthorizationCode(grant) => &grant.client_id,
            Grant::DeviceCode(grant) => &grant.client_id,
        }
    }
}

#[cfg(test)]
mod tests {
    use proptest::prelude::*;

    use super::*;
    use crate::domain::test_fake::{owned_scopes, patients};

    /// An authorization-code grant for `client-a` at `https://example.com/cb`,
    /// with `read` and `offline_access`, admitting nobody and with no use yet.
    fn code_grant() -> AuthorizationCodeGrant {
        AuthorizationCodeGrant {
            id: "grant-x".to_owned(),
            client_id: "client-a".to_owned(),
            scopes: vec!["read".to_owned(), "offline_access".to_owned()],
            granted_at: "2024-01-01T00:00:00Z".parse().expect("timestamp"),
            last_used_at: None,
            patient_limit: PatientLimit::nobody(),
            redirect_uri: Url::parse("https://example.com/cb").expect("url"),
        }
    }

    /// A device grant for `client-a`'s "Ada's laptop", with the same scopes
    /// as [`code_grant`].
    fn device_grant() -> DeviceGrant {
        DeviceGrant {
            id: "grant-x".to_owned(),
            client_id: "client-a".to_owned(),
            scopes: vec!["read".to_owned(), "offline_access".to_owned()],
            granted_at: "2024-01-01T00:00:00Z".parse().expect("timestamp"),
            last_used_at: None,
            patient_limit: PatientLimit::nobody(),
            device_name: "Ada's laptop".to_owned(),
        }
    }

    /// The JSON the grants endpoints send for `grant`.
    fn to_json(grant: &Grant) -> serde_json::Value {
        serde_json::to_value(grant).expect("grant serializes")
    }

    /// An authorization-code grant serializes as the `authorization_code`
    /// variant: the `grantType` tag and `redirectUri` sit alongside the shared
    /// fields, with an absent `lastUsedAt` rendered as `null` — the exact JSON the TS `access-management` `GrantSchema` decodes.
    #[test]
    fn authorization_code_grant_serializes_exactly() {
        let grant = Grant::AuthorizationCode(code_grant());
        assert_eq!(
            to_json(&grant),
            serde_json::json!({
                "id": "grant-x",
                "clientId": "client-a",
                "scopes": ["read", "offline_access"],
                "grantedAt": "2024-01-01T00:00:00Z",
                "lastUsedAt": null,
                "patientLimit": { "kind": "patients", "ids": [] },
                "grantType": "authorization_code",
                "redirectUri": "https://example.com/cb",
            }),
        );
    }

    /// A device-code grant serializes as the `device_code` variant carrying
    /// `deviceName`; a limit of anyone carries no ids.
    #[test]
    fn device_grant_serializes_exactly() {
        let mut inner = device_grant();
        inner.patient_limit = PatientLimit::Anyone;
        let grant = Grant::DeviceCode(inner);
        assert_eq!(
            to_json(&grant),
            serde_json::json!({
                "id": "grant-x",
                "clientId": "client-a",
                "scopes": ["read", "offline_access"],
                "grantedAt": "2024-01-01T00:00:00Z",
                "lastUsedAt": null,
                "patientLimit": { "kind": "anyone" },
                "grantType": "device_code",
                "deviceName": "Ada's laptop",
            }),
        );
    }

    /// The shared re-approval behaviour: scopes union (order-preserving, no
    /// duplicates — a narrower re-approval withdraws nothing), the limit
    /// gains the approval's patients and loses nobody, and the consent
    /// instant refreshes. Exercised through the trait so both kinds share one
    /// rule.
    #[test]
    fn absorb_reapproval_adds_scopes_and_patients_and_refreshes_consent() {
        let later: DateTime<Utc> = "2025-06-01T00:00:00Z".parse().expect("timestamp");

        let mut code = code_grant();
        code.patient_limit = patients(&["ada"]);
        code.absorb_reapproval(
            &["read".to_owned(), "write".to_owned()],
            &patients(&["grace"]),
            later,
        );
        assert_eq!(
            code,
            AuthorizationCodeGrant {
                scopes: owned_scopes(&["read", "offline_access", "write"]),
                patient_limit: patients(&["ada", "grace"]),
                granted_at: later,
                ..code_grant()
            },
        );

        let mut device = device_grant();
        device.patient_limit = patients(&["ada"]);
        device.absorb_reapproval(&["read".to_owned()], &PatientLimit::nobody(), later);
        assert_eq!(
            device,
            DeviceGrant {
                patient_limit: patients(&["ada"]),
                granted_at: later,
                ..device_grant()
            },
            "a narrower re-approval never un-approves earlier consent",
        );
    }

    /// The scopes are parsed, not compared as strings: a broader re-approval
    /// **replaces** the narrower standing consent rather than piling up beside
    /// it, and two disjoint interactions on one resource are recorded as the
    /// single scope granting both.
    #[test]
    fn absorb_reapproval_records_one_scope_per_resource_not_two_spellings() {
        let later: DateTime<Utc> = "2025-06-01T00:00:00Z".parse().expect("timestamp");

        let mut code = code_grant();
        code.scopes = vec!["patient/Patient.r".to_owned(), "openid".to_owned()];
        code.absorb_reapproval(
            &["patient/Patient.cruds".to_owned()],
            &PatientLimit::nobody(),
            later,
        );
        assert_eq!(
            code.scopes,
            vec!["patient/Patient.cruds".to_owned(), "openid".to_owned()],
        );

        let mut device = device_grant();
        device.scopes = vec!["patient/Observation.r".to_owned()];
        device.absorb_reapproval(
            &["patient/Observation.s".to_owned()],
            &PatientLimit::nobody(),
            later,
        );
        assert_eq!(device.scopes, vec!["patient/Observation.rs".to_owned()]);
    }

    /// The `patient/` scopes are the patient-context ones, in either
    /// spelling, and nothing else.
    #[test]
    fn patient_context_scopes_are_the_patient_ones_alone() {
        assert_eq!(
            patient_context_scopes(&owned_scopes(&[
                "patient/*.cruds",
                "openid",
                "system/Observation.rs",
                "user/Observation.rs",
                "patient/Condition.read",
                "launch/patient",
                "wildflower/Grant.r",
            ]))
            .collect::<Vec<_>>(),
            ["patient/*.cruds", "patient/Condition.read"]
        );
    }

    /// An approval takes an acknowledgement when it admits somebody new to
    /// the standing `patient/` scopes: another patient, or anyone.
    #[test]
    fn admitting_someone_to_the_standing_patient_scopes_widens_patient_access() {
        let mut for_ada = code_grant();
        for_ada.scopes = owned_scopes(&["patient/*.cruds", "openid"]);
        for_ada.patient_limit = patients(&["ada"]);
        let covered = owned_scopes(&["patient/Observation.r", "openid"]);
        assert!(for_ada.would_widen_patient_access(&covered, &patients(&["grace"])));
        assert!(for_ada.would_widen_patient_access(&covered, &patients(&["ada", "grace"])));
        assert!(for_ada.would_widen_patient_access(&covered, &PatientLimit::Anyone));
        assert!(!for_ada.would_widen_patient_access(&covered, &patients(&["ada"])));
        assert!(!for_ada.would_widen_patient_access(&covered, &PatientLimit::nobody()));

        let mut for_nobody = for_ada.clone();
        for_nobody.patient_limit = PatientLimit::nobody();
        assert!(for_nobody.would_widen_patient_access(&covered, &patients(&["grace"])));

        let mut for_anyone = for_ada.clone();
        for_anyone.patient_limit = PatientLimit::Anyone;
        assert!(!for_anyone.would_widen_patient_access(&covered, &patients(&["grace"])));

        let mut without_patient_scopes = for_ada;
        without_patient_scopes.scopes = owned_scopes(&["openid", "system/*.rs"]);
        assert!(!without_patient_scopes.would_widen_patient_access(&covered, &patients(&["grace"])));
    }

    /// An approval takes an acknowledgement when it adds a `patient/` scope
    /// and the limit holds somebody it doesn't name, whoever else it names.
    /// Scopes the grant covers, together or through a `system/` one, add
    /// nothing, and neither does a scope that reaches every patient anyway.
    #[test]
    fn adding_a_patient_scope_others_receive_widens_patient_access() {
        let mut for_two = code_grant();
        for_two.scopes = owned_scopes(&["patient/Patient.r", "patient/Patient.s", "openid"]);
        for_two.patient_limit = patients(&["ada", "grace"]);
        let new_scope = owned_scopes(&["patient/Patient.rs", "patient/Observation.r"]);
        assert!(for_two.would_widen_patient_access(&new_scope, &patients(&["ada"])));
        assert!(!for_two.would_widen_patient_access(&new_scope, &patients(&["ada", "grace"])));
        for nothing_new in [
            owned_scopes(&["patient/Patient.rs", "openid"]),
            owned_scopes(&["system/Observation.r", "offline_access"]),
        ] {
            assert!(!for_two.would_widen_patient_access(&nothing_new, &patients(&["ada"])));
        }

        let mut for_anyone = for_two.clone();
        for_anyone.patient_limit = PatientLimit::Anyone;
        assert!(for_anyone.would_widen_patient_access(&new_scope, &patients(&["ada"])));
        assert!(!for_anyone.would_widen_patient_access(&new_scope, &PatientLimit::Anyone));

        // The limit counts even while the grant holds no `patient/` scope.
        let mut openid_alone = for_two.clone();
        openid_alone.scopes = owned_scopes(&["openid"]);
        assert!(openid_alone.would_widen_patient_access(&new_scope, &patients(&["ada"])));

        let mut reaching_everyone = for_two;
        reaching_everyone.scopes = owned_scopes(&["system/*.rs"]);
        assert!(!reaching_everyone.would_widen_patient_access(&new_scope, &patients(&["ada"])));
    }

    /// The cases `authorization-react`'s `makePatientAccessWidening` is held
    /// to as well, so the card asks for the acknowledgement exactly when the
    /// server does.
    #[test]
    fn the_shared_widening_cases_hold() {
        /// One case of the file both sides read.
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct WideningCase {
            name: String,
            standing_limit: PatientLimit,
            standing_scopes: Vec<String>,
            approved_scopes: Vec<String>,
            approval_patient: Option<String>,
            widens: bool,
        }
        let cases: Vec<WideningCase> = serde_json::from_str(include_str!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../../../slices/authorization/patient-access-widening-test-vectors.json"
        )))
        .expect("the shared cases parse");
        assert!(!cases.is_empty());
        for case in cases {
            let standing_grant = AuthorizationCodeGrant {
                scopes: case.standing_scopes,
                patient_limit: case.standing_limit,
                ..code_grant()
            };
            let approved_limit =
                PatientLimit::Patients(case.approval_patient.into_iter().collect());
            assert_eq!(
                standing_grant.would_widen_patient_access(&case.approved_scopes, &approved_limit),
                case.widens,
                "{}",
                case.name
            );
        }
    }

    /// An approval's token is for a patient inside the limit it approves, and
    /// names one whenever it grants a `patient/` scope.
    #[test]
    fn a_token_patient_is_inside_the_limit_and_named_for_a_patient_scope() {
        let patient_scopes = owned_scopes(&["patient/Observation.r", "openid"]);
        let other_scopes = owned_scopes(&["system/Observation.r", "launch/patient"]);
        for granted_scopes in [&patient_scopes, &other_scopes] {
            for limit in [PatientLimit::Anyone, patients(&["ada", "grace"])] {
                assert_eq!(
                    limit.check_token_patient(Some("ada"), granted_scopes),
                    Ok(())
                );
            }
            for limit in [PatientLimit::nobody(), patients(&["grace"])] {
                assert_eq!(
                    limit.check_token_patient(Some("ada"), granted_scopes),
                    Err(AuthorizationServerError::PatientOutsideApprovedLimit {
                        patient: "ada".to_owned()
                    })
                );
            }
        }
        for limit in [
            PatientLimit::Anyone,
            PatientLimit::nobody(),
            patients(&["ada"]),
        ] {
            for names_nobody in [None, Some("")] {
                assert_eq!(
                    limit.check_token_patient(names_nobody, &other_scopes),
                    Ok(())
                );
                assert_eq!(
                    limit.check_token_patient(names_nobody, &patient_scopes),
                    Err(AuthorizationServerError::PatientNotNamed {
                        patient_scopes: owned_scopes(&["patient/Observation.r"])
                    })
                );
            }
        }
    }

    /// Any limit: anyone, or up to three of four patients, so that two drawn
    /// together often overlap.
    fn arb_patient_limit() -> impl Strategy<Value = PatientLimit> {
        prop_oneof![
            1 => Just(PatientLimit::Anyone),
            4 => prop::collection::btree_set("[a-d]", 0..4).prop_map(PatientLimit::Patients),
        ]
    }

    proptest! {
        /// Widening admits exactly who either limit admitted: nobody is
        /// removed, and nobody neither named is let in.
        #[test]
        fn a_widened_limit_admits_who_either_admitted(
            standing in arb_patient_limit(),
            approved in arb_patient_limit(),
            patient in "[a-e]",
        ) {
            let mut widened = standing.clone();
            widened.widen(&approved);
            prop_assert_eq!(
                widened.admits(&patient),
                standing.admits(&patient) || approved.admits(&patient)
            );
            prop_assert!(!standing.admits_someone_outside(&widened));
            prop_assert!(!approved.admits_someone_outside(&widened));
        }

        /// One limit admits someone outside another exactly when widening the
        /// other by it changes it.
        #[test]
        fn a_limit_admits_someone_outside_exactly_when_it_would_widen(
            limit in arb_patient_limit(),
            other in arb_patient_limit(),
        ) {
            let mut widened = other.clone();
            widened.widen(&limit);
            prop_assert_eq!(limit.admits_someone_outside(&other), widened != other);
        }

        /// A limit reads back from the JSON it is stored and sent as.
        #[test]
        fn a_patient_limit_round_trips_through_json(limit in arb_patient_limit()) {
            let json = serde_json::to_string(&limit).expect("serializes");
            prop_assert_eq!(serde_json::from_str::<PatientLimit>(&json).expect("parses"), limit);
        }
    }

    /// Re-approving exactly what is already consented leaves the scope list
    /// byte-identical — the common case, and what keeps the widening idempotent
    /// across repeat approvals.
    #[test]
    fn absorb_reapproval_of_covered_scopes_leaves_the_list_untouched() {
        let later: DateTime<Utc> = "2025-06-01T00:00:00Z".parse().expect("timestamp");
        let mut code = code_grant();
        code.scopes = vec!["patient/*.cruds".to_owned(), "openid".to_owned()];
        let before = code.scopes.clone();
        code.absorb_reapproval(
            &["patient/Observation.r".to_owned(), "openid".to_owned()],
            &PatientLimit::nobody(),
            later,
        );
        assert_eq!(code.scopes, before);
    }
}
