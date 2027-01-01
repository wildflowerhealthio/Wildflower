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
//! The kinds share **behaviour**, not structure: [`CumulativeConsent`] is the
//! re-approval rule (scope union — approving a narrower request never
//! withdraws earlier consent), and the thin [`Grant`] enum is the wire/list
//! seam — its internally-tagged serde writes the `grantType`-tagged JSON the
//! `access-management` `GrantSchema` decodes. Single-kind operations (upserts, keyed
//! lookups) never touch the enum; cross-kind reads come off the `grants` SQL
//! VIEW in [`crate::db`].
//!
//! A grant is the Owner's standing yes, and lasts until the Owner revokes it:
//! nothing about it expires. Revoking one revokes every access token its
//! client holds, deletes the row, and expires every refresh family issued to
//! the client.

use chrono::{DateTime, Utc};
use diesel::prelude::{Insertable, Queryable, Selectable};
use serde::Serialize;
use url::Url;
use utoipa::ToSchema;
use wildflowerhealthio_scopes::{ContextLevel, FhirResourceScope, Scope};

use crate::db::grants::authorization_code::authorization_code_grants;
use crate::db::grants::device::device_grants;
use crate::db::shared::{JsonStrings, UrlText};

/// A standing authorization-code consent: client X may have scopes Y at
/// redirect URI Z. A later request from the client at that redirect gets its
/// code without asking the Owner only when it changes nothing in the
/// client's registration, this grant covers every requested scope, its
/// browser session is live and holds what it asks for (or its browser has
/// gone on past the limited page for this client), and a launch's patient,
/// if any, is this grant's. A grant covering only some scopes pre-ticks them
/// on the consent card.
///
/// The grant holds one set of scopes, for whichever patient its latest
/// approval named: there are no scopes per patient. An approval naming
/// another patient brings that patient everything the grant already holds,
/// so such an approval says it has been shown as much
/// ([`would_carry_patient_scopes_to`](Self::would_carry_patient_scopes_to)).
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
    /// The SMART patient the latest approval named, carried forward to the
    /// codes this grant lets be issued without asking the Owner, with every
    /// scope the grant holds.
    #[schema(required = true)]
    pub patient: Option<String>,
    /// The exact redirect URI this grant covers — `/authorize` keys the
    /// consent-skip fast path on `(client_id, redirect_uri)`.
    #[diesel(serialize_as = UrlText, deserialize_as = UrlText)]
    #[schema(value_type = String)]
    pub redirect_uri: Url,
}

impl AuthorizationCodeGrant {
    /// The standing `patient/` scopes, in order: the access that reaches the
    /// grant's patient and nobody else.
    pub fn patient_context_scopes(&self) -> impl Iterator<Item = &str> {
        self.scopes
            .iter()
            .map(String::as_str)
            .filter(|standing_scope| {
                matches!(
                    Scope::from(*standing_scope),
                    Scope::FhirResource(FhirResourceScope {
                        context: ContextLevel::Patient,
                        ..
                    })
                )
            })
    }

    /// Whether an approval naming `approval_patient` would bring the standing
    /// `patient/` scopes to a patient they don't reach today: it names a
    /// patient, not this grant's, and the grant holds such scopes. An
    /// approval naming the grant's own patient, or none, carries them to
    /// nobody new.
    #[must_use]
    pub fn would_carry_patient_scopes_to(&self, approval_patient: Option<&str>) -> bool {
        approval_patient.is_some_and(|named| self.patient.as_deref() != Some(named))
            && self.patient_context_scopes().next().is_some()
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
    /// The SMART patient the latest approval named, if any.
    #[schema(required = true)]
    pub patient: Option<String>,
    /// The human-facing device name this pairing is keyed on. Defaults to
    /// the client's name when the device didn't name itself.
    pub device_name: String,
}

/// The re-approval rule both grant kinds share — behaviour, not structure:
/// consent is **cumulative**. A later approval unions its scopes into the
/// standing set (order-preserving, no duplicates) and refreshes the consent
/// instant and patient context; approving a narrower request never withdraws
/// previously-consented scopes — revoking the grant is the way to withdraw.
pub trait CumulativeConsent {
    /// Fold a re-approval into this standing grant: union `additional` scopes
    /// in, stamp `granted_at = at`, and adopt the re-approval's `patient`.
    /// `last_used_at` is left as it was.
    fn absorb_reapproval(
        &mut self,
        additional: &[String],
        patient: Option<&str>,
        at: DateTime<Utc>,
    );
}

impl CumulativeConsent for AuthorizationCodeGrant {
    fn absorb_reapproval(
        &mut self,
        additional: &[String],
        patient: Option<&str>,
        at: DateTime<Utc>,
    ) {
        union_scopes_into(&mut self.scopes, additional);
        self.granted_at = at;
        self.patient = patient.map(str::to_owned);
    }
}

impl CumulativeConsent for DeviceGrant {
    fn absorb_reapproval(
        &mut self,
        additional: &[String],
        patient: Option<&str>,
        at: DateTime<Utc>,
    ) {
        union_scopes_into(&mut self.scopes, additional);
        self.granted_at = at;
        self.patient = patient.map(str::to_owned);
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
    use super::*;

    /// An authorization-code grant for `client-a` at `https://example.com/cb`,
    /// with `read` and `offline_access`, no patient and no use yet.
    fn code_grant() -> AuthorizationCodeGrant {
        AuthorizationCodeGrant {
            id: "grant-x".to_owned(),
            client_id: "client-a".to_owned(),
            scopes: vec!["read".to_owned(), "offline_access".to_owned()],
            granted_at: "2024-01-01T00:00:00Z".parse().expect("timestamp"),
            last_used_at: None,
            patient: None,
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
            patient: None,
            device_name: "Ada's laptop".to_owned(),
        }
    }

    /// The JSON the grants endpoints send for `grant`.
    fn to_json(grant: &Grant) -> serde_json::Value {
        serde_json::to_value(grant).expect("grant serializes")
    }

    /// An authorization-code grant serializes as the `authorization_code`
    /// variant: the `grantType` tag and `redirectUri` sit alongside the shared
    /// fields, with an absent `patient`/`lastUsedAt` rendered as `null` — the
    /// exact JSON the TS `access-management` `GrantSchema` decodes.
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
                "patient": null,
                "grantType": "authorization_code",
                "redirectUri": "https://example.com/cb",
            }),
        );
    }

    /// A device-code grant serializes as the `device_code` variant carrying
    /// `deviceName`; a present `patient` surfaces alongside.
    #[test]
    fn device_grant_serializes_exactly() {
        let mut inner = device_grant();
        inner.patient = Some("patient-1".to_owned());
        let grant = Grant::DeviceCode(inner);
        assert_eq!(
            to_json(&grant),
            serde_json::json!({
                "id": "grant-x",
                "clientId": "client-a",
                "scopes": ["read", "offline_access"],
                "grantedAt": "2024-01-01T00:00:00Z",
                "lastUsedAt": null,
                "patient": "patient-1",
                "grantType": "device_code",
                "deviceName": "Ada's laptop",
            }),
        );
    }

    /// The shared re-approval behaviour: scopes union (order-preserving, no
    /// duplicates — a narrower re-approval withdraws nothing), and the consent
    /// instant + patient context refresh. Exercised through the trait so both
    /// kinds share one rule.
    #[test]
    fn absorb_reapproval_unions_scopes_and_refreshes_consent() {
        let later: DateTime<Utc> = "2025-06-01T00:00:00Z".parse().expect("timestamp");

        let mut code = code_grant();
        code.absorb_reapproval(
            &["read".to_owned(), "write".to_owned()],
            Some("pat-2"),
            later,
        );
        assert_eq!(
            code.scopes,
            vec![
                "read".to_owned(),
                "offline_access".to_owned(),
                "write".to_owned()
            ],
        );
        assert_eq!(code.granted_at, later);
        assert_eq!(code.patient.as_deref(), Some("pat-2"));

        let mut device = device_grant();
        device.absorb_reapproval(&["read".to_owned()], None, later);
        assert_eq!(
            device.scopes,
            vec!["read".to_owned(), "offline_access".to_owned()],
            "a narrower re-approval never un-approves earlier consent",
        );
        assert_eq!(device.granted_at, later);
        assert_eq!(device.patient, None);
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
        code.absorb_reapproval(&["patient/Patient.cruds".to_owned()], None, later);
        assert_eq!(
            code.scopes,
            vec!["patient/Patient.cruds".to_owned(), "openid".to_owned()],
        );

        let mut device = device_grant();
        device.scopes = vec!["patient/Observation.r".to_owned()];
        device.absorb_reapproval(&["patient/Observation.s".to_owned()], None, later);
        assert_eq!(device.scopes, vec!["patient/Observation.rs".to_owned()]);
    }

    /// The standing `patient/` scopes are the grant's patient-context ones,
    /// in either spelling, and nothing else it holds.
    #[test]
    fn patient_context_scopes_are_the_patient_ones_alone() {
        let mut code = code_grant();
        code.scopes = vec![
            "patient/*.cruds".to_owned(),
            "openid".to_owned(),
            "system/Observation.rs".to_owned(),
            "patient/Condition.read".to_owned(),
            "launch/patient".to_owned(),
            "wildflower/Grant.r".to_owned(),
        ];
        assert_eq!(
            code.patient_context_scopes().collect::<Vec<_>>(),
            ["patient/*.cruds", "patient/Condition.read"]
        );
    }

    /// An approval carries the standing `patient/` scopes to someone new
    /// only when it names a patient other than the grant's: the grant's own
    /// patient and no patient carry them nowhere, and a grant holding no
    /// `patient/` scope has none to carry.
    #[test]
    fn only_an_approval_naming_another_patient_carries_the_patient_scopes() {
        let mut for_ada = code_grant();
        for_ada.scopes = vec!["patient/*.cruds".to_owned(), "openid".to_owned()];
        for_ada.patient = Some("ada".to_owned());
        assert!(for_ada.would_carry_patient_scopes_to(Some("grace")));
        assert!(!for_ada.would_carry_patient_scopes_to(Some("ada")));
        assert!(!for_ada.would_carry_patient_scopes_to(None));

        let mut for_nobody = for_ada.clone();
        for_nobody.patient = None;
        assert!(for_nobody.would_carry_patient_scopes_to(Some("grace")));
        assert!(!for_nobody.would_carry_patient_scopes_to(None));

        let mut without_patient_scopes = for_ada;
        without_patient_scopes.scopes = vec!["openid".to_owned(), "system/*.rs".to_owned()];
        assert!(!without_patient_scopes.would_carry_patient_scopes_to(Some("grace")));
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
            None,
            later,
        );
        assert_eq!(code.scopes, before);
    }
}
