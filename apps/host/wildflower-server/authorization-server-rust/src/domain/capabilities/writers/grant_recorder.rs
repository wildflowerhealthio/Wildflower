//! [`GrantRecorder`] — the writer that establishes or cumulatively widens a
//! standing grant, and (for a client trusted on first use) the client
//! registration that grant justifies. Both writes demand a [`DelegatedScopes`]
//! proof: a grant row and a widened `allowed_scopes` only ever carry scopes an
//! approver was entitled to delegate.

use chrono::{DateTime, Utc};
use url::Url;
use uuid::Uuid;
use wildflowerhealthio_scopes::widened_scopes;

use crate::domain::authority::DelegatedScopes;
use crate::domain::authorization_server_error::AuthorizationServerError;
use crate::domain::client::{
    AllowedGrantType, Client, ClientKind, RefreshPolicy, RegistrationSource,
};
use crate::domain::grant::{AuthorizationCodeGrant, CumulativeConsent, DeviceGrant, PatientLimit};
use crate::domain::GrantTx;

/// Create or widen standing grants and, for a client trusted on first use,
/// its registration, inside the caller's transaction; the gate is the
/// [`DelegatedScopes`] each method takes.
pub(crate) struct GrantRecorder<'a, T: GrantTx> {
    /// The caller's open write scope, holding the write lock from before the
    /// grant is read; the grant and the registration it justifies land with
    /// the rest of the operation or not at all.
    tx: &'a mut T,
}

impl<'a, T: GrantTx> GrantRecorder<'a, T> {
    /// A writer inside the caller's transaction `tx`.
    pub(crate) fn within(tx: &'a mut T) -> Self {
        GrantRecorder { tx }
    }

    /// Register (or widen) the client and insert or cumulatively update the
    /// standing authorization-code grant for `(client_id, redirect_uri)`, in
    /// the caller's write scope: write the `clients` row when the proof
    /// [writes the registration](DelegatedScopes::would_write_registration), then
    /// read the standing grant — if present, fold the re-approval in via
    /// [`CumulativeConsent::absorb_reapproval`] and write it back; otherwise
    /// mint a fresh grant. The scope holds the write lock from before the
    /// read, so two concurrent approvals serialise at the read rather than
    /// both reading the pre-merge row and one losing its scope union, and the
    /// registration lands with the grant it justifies or not at all.
    ///
    /// For a client trusted on first use the `clients` row, as read inside the
    /// transaction, is created when absent, otherwise widened in place, and the
    /// approved redirect joins its allowlist exactly when the row doesn't
    /// already allow it. The proof's approver held both `wildflower/Client.c`
    /// and `wildflower/Client.u`, so whichever the row calls for is covered. A
    /// fixed registration, which an approval never writes, gets no `clients`
    /// row at all.
    ///
    /// The grant (and any widened registration) records exactly the proof's
    /// scopes, so a scope the approver pruned is never added to either. Its
    /// limit gains `approved_limit`, who this approval's `patient/` scopes may
    /// reach.
    ///
    /// # Errors
    ///
    /// [`AuthorizationServerError::Infrastructure`] on a store failure, which
    /// rolls the caller's scope back.
    pub(crate) fn record_code_grant(
        &mut self,
        client_id: &str,
        redirect_uri: &Url,
        delegated_scopes: &DelegatedScopes,
        approved_limit: &PatientLimit,
        now: DateTime<Utc>,
    ) -> Result<(), AuthorizationServerError> {
        let delegated = delegated_scopes.scopes();
        if delegated_scopes.would_write_registration() {
            write_registration(self.tx, client_id, redirect_uri, delegated, now)?;
        }
        match self
            .tx
            .grant_by_client_and_redirect(client_id, redirect_uri)?
        {
            Some(mut grant) => {
                grant.absorb_reapproval(delegated, approved_limit, now);
                self.tx.update_authorization_code_grant(&grant)
            }
            None => self
                .tx
                .create_authorization_code_grant(&AuthorizationCodeGrant {
                    id: Uuid::new_v4().to_string(),
                    client_id: client_id.to_owned(),
                    scopes: delegated.to_vec(),
                    granted_at: now,
                    last_used_at: None,
                    patient_limit: approved_limit.clone(),
                    redirect_uri: redirect_uri.clone(),
                }),
        }
    }

    /// Insert or cumulatively update the standing device grant for
    /// `(client_id, device_name)` — the same read-merge-write shape as
    /// [`record_code_grant`](Self::record_code_grant), keyed on the device
    /// name. Device consent never touches the registration.
    ///
    /// # Errors
    ///
    /// [`AuthorizationServerError::Infrastructure`] on a store failure, which
    /// rolls the caller's scope back.
    pub(crate) fn record_device_grant(
        &mut self,
        client_id: &str,
        device_name: &str,
        delegated_scopes: &DelegatedScopes,
        approved_limit: &PatientLimit,
        now: DateTime<Utc>,
    ) -> Result<(), AuthorizationServerError> {
        let delegated = delegated_scopes.scopes();
        match self
            .tx
            .device_grant_by_client_and_device_name(client_id, device_name)?
        {
            Some(mut grant) => {
                grant.absorb_reapproval(delegated, approved_limit, now);
                self.tx.update_device_grant(&grant)
            }
            None => self.tx.create_device_grant(&DeviceGrant {
                id: Uuid::new_v4().to_string(),
                client_id: client_id.to_owned(),
                scopes: delegated.to_vec(),
                granted_at: now,
                last_used_at: None,
                patient_limit: approved_limit.clone(),
                device_name: device_name.to_owned(),
            }),
        }
    }
}

/// Create the `clients` row for `client_id`, or widen the existing one, by the
/// `delegated` scopes and (when the row doesn't allow it yet) the redirect —
/// inside the caller's transaction, after reading the row under its write lock,
/// so the write follows the row as it stands, not as an earlier read saw it.
/// The store's upsert keeps the row's registration time, `disabled_at` and
/// refresh policy, so a widening never brings a disabled client back; a
/// widening that tightens the policy writes it on its own.
fn write_registration<T: GrantTx>(
    tx: &mut T,
    client_id: &str,
    redirect_uri: &Url,
    delegated: &[String],
    now: DateTime<Utc>,
) -> Result<(), AuthorizationServerError> {
    let Some(existing_client) = tx.client_by_id(client_id)? else {
        return tx.upsert_client(&new_registration(client_id, redirect_uri, delegated, now));
    };
    let registered_refresh_policy = existing_client.refresh_policy;
    let adds_redirect = !existing_client.allows_redirect_uri(redirect_uri);
    let row = widen_registration(existing_client, redirect_uri, delegated, adds_redirect);
    tx.upsert_client(&row)?;
    if row.refresh_policy != registered_refresh_policy {
        tx.set_client_refresh_policy(client_id, &row.refresh_policy)?;
    }
    Ok(())
}

/// The `clients` row a first approval of an unregistered client creates: a
/// public client named after its own `client_id` (there is no registrar to have
/// supplied a display name), holding only the redirect it just used and the
/// scopes the approver actually granted, with the refresh policy a client
/// trusted on first use starts with for those scopes.
///
/// The scopes go in collapsed, through the same [`widened_scopes`] the widening
/// path uses (against an empty registration), so a row created by a first
/// approval and a row widened into the same state are byte-identical — the
/// approval order can't leave two clients with differently-spelled but
/// equivalent ceilings.
fn new_registration(
    client_id: &str,
    redirect_uri: &Url,
    granted_scopes: &[String],
    now: DateTime<Utc>,
) -> Client {
    let allowed_scopes = widened_scopes(&[], granted_scopes);
    Client {
        client_id: client_id.to_owned(),
        name: client_id.to_owned(),
        kind: ClientKind::Public,
        redirect_uris: vec![redirect_uri.clone()],
        refresh_policy: RefreshPolicy::trusted_on_first_use(&allowed_scopes),
        allowed_scopes,
        allowed_grant_types: AllowedGrantType::ALL.to_vec(),
        secret_hash: None,
        registered_at: now,
        disabled_at: None,
        registration_source: RegistrationSource::TrustedOnFirstUse,
        software_id: None,
        initiate_login_uri: None,
        logo_uri: None,
    }
}

/// Widen an existing registration by what the approver just approved: append the
/// `redirect_uri` as an absolute entry when it resolved to none of the existing
/// ones, widen `allowed_scopes` by the granted scopes, and tighten the refresh
/// policy if that gives the client its first `wildflower/` scope
/// ([`RefreshPolicy::after_widening`]). Everything else on the row (its name,
/// kind, secret, registration time) is left exactly as it was.
///
/// The scope half is [`wildflowerhealthio_scopes::widened_scopes`], not a string union: the
/// granted scopes are parsed, so an approval that grants
/// `patient/Patient.cruds` **replaces** a registered `patient/Patient.r`
/// instead of leaving the row carrying both, and granting again what the row
/// already covers leaves it untouched. `allowed_scopes` is only ever read
/// through [`wildflowerhealthio_scopes::allowed_scope_covers`] (at `/authorize`, at
/// `/device_authorization`, and in
/// [`PresentedClientChange::from_presented_registration`](crate::domain::client::presented_change::PresentedClientChange::from_presented_registration)),
/// so a collapsed row admits exactly the requests the un-collapsed one did.
fn widen_registration(
    mut client: Client,
    redirect_uri: &Url,
    granted_scopes: &[String],
    adds_redirect: bool,
) -> Client {
    if adds_redirect {
        client.redirect_uris.push(redirect_uri.clone());
    }
    let allowed_scopes = widened_scopes(&client.allowed_scopes, granted_scopes);
    client.refresh_policy = client
        .refresh_policy
        .after_widening(&client.allowed_scopes, &allowed_scopes);
    client.allowed_scopes = allowed_scopes;
    client
}

#[cfg(test)]
mod tests {
    use crate::domain::grant_store::*;

    use super::*;
    use crate::domain::client::presented_change::uncovered_scopes;
    use crate::domain::test_fake::{
        client, delegated_scopes, patients, registering_delegated_scopes, FakeGrantStore,
    };

    /// The redirect each test approves, matching the fixture client's
    /// registered one.
    fn redirect() -> Url {
        Url::parse("https://example.com/cb").expect("a valid redirect")
    }

    /// A first record inserts the grant; a second on the same `(client,
    /// redirect)` updates that same row, unioning the scopes and the patients —
    /// never a duplicate.
    #[test]
    fn record_code_grant_inserts_then_unions_scopes() {
        let store = FakeGrantStore::default();
        let mut tx = store.tx();
        let mut recorder = GrantRecorder::within(&mut tx);
        recorder
            .record_code_grant(
                "client-a",
                &redirect(),
                &delegated_scopes(&["patient/Patient.r"]),
                &patients(&["pat-1"]),
                Utc::now(),
            )
            .unwrap();
        let first = store
            .tx()
            .grant_by_client_and_redirect("client-a", &redirect())
            .unwrap()
            .expect("grant inserted");
        assert_eq!(first.scopes, ["patient/Patient.r"]);

        recorder
            .record_code_grant(
                "client-a",
                &redirect(),
                &delegated_scopes(&["patient/Patient.r", "patient/Observation.r"]),
                &patients(&["pat-2"]),
                Utc::now(),
            )
            .unwrap();
        let merged = store
            .tx()
            .grant_by_client_and_redirect("client-a", &redirect())
            .unwrap()
            .expect("grant present");
        assert_eq!(
            merged.id, first.id,
            "the same grant is updated, not duplicated"
        );
        assert_eq!(
            merged.scopes,
            ["patient/Patient.r", "patient/Observation.r"]
        );
        assert_eq!(merged.patient_limit, patients(&["pat-1", "pat-2"]));
    }

    /// A proof that writes no registration writes no client row at all, even
    /// when none exists — a fixed registration is never registered by an
    /// approval.
    #[test]
    fn record_code_grant_without_widening_never_creates_a_client() {
        let store = FakeGrantStore::default();
        GrantRecorder::within(&mut store.tx())
            .record_code_grant(
                "host",
                &redirect(),
                &delegated_scopes(&["openid"]),
                &PatientLimit::nobody(),
                Utc::now(),
            )
            .unwrap();
        assert_eq!(store.tx().client_by_id("host").unwrap(), None);
    }

    /// Recording a registering approval for an unknown client creates the
    /// trust-on-first-use row holding exactly the delegated scopes and the
    /// approved redirect.
    #[test]
    fn record_code_grant_widen_registers_a_new_client_with_the_delegated_scopes() {
        let store = FakeGrantStore::default();
        GrantRecorder::within(&mut store.tx())
            .record_code_grant(
                "newcomer",
                &redirect(),
                &registering_delegated_scopes(&["patient/Patient.r", "openid"]),
                &PatientLimit::nobody(),
                Utc::now(),
            )
            .unwrap();
        let row = store
            .tx()
            .client_by_id("newcomer")
            .unwrap()
            .expect("registered on first use");
        assert_eq!(row.allowed_scopes, ["patient/Patient.r", "openid"]);
        assert_eq!(row.redirect_uris, [redirect()]);
        assert_eq!(row.kind, ClientKind::Public);
        assert_eq!(
            row.refresh_policy,
            RefreshPolicy::trusted_on_first_use(&row.allowed_scopes)
        );
    }

    /// A new registration takes the first-use refresh policy for the scopes
    /// it is created with. Widening it by more data scopes keeps that
    /// policy; widening it by its first `wildflower/` scope tightens it to
    /// the session-bound two-hour idle limit, keeping the tighter maximum it
    /// had.
    #[test]
    fn a_new_registration_takes_the_first_use_policy_and_a_wildflower_widening_tightens_it() {
        let store = FakeGrantStore::default();
        let record = |scopes: &[&str]| {
            GrantRecorder::within(&mut store.tx())
                .record_code_grant(
                    "newcomer",
                    &redirect(),
                    &registering_delegated_scopes(scopes),
                    &PatientLimit::nobody(),
                    Utc::now(),
                )
                .unwrap();
            store
                .tx()
                .client_by_id("newcomer")
                .unwrap()
                .expect("registered")
                .refresh_policy
        };
        let data_policy = RefreshPolicy::trusted_on_first_use(&["patient/Patient.r".to_owned()]);
        assert_eq!(record(&["patient/Patient.r"]), data_policy);
        assert_eq!(record(&["patient/Observation.r"]), data_policy);
        assert_eq!(
            record(&["wildflower/Grant.r"]),
            RefreshPolicy {
                idle_ttl: Some(chrono::Duration::hours(2)),
                ends_with_browser_session: true,
                ..data_policy
            }
        );
    }

    /// Widening a known client by an approval whose redirect the row already
    /// allows widens the scopes but leaves the allowlist alone; one whose
    /// redirect is new to the row appends it.
    #[test]
    fn record_code_grant_widening_appends_only_a_new_redirect() {
        let elsewhere = Url::parse("https://other.example/cb").unwrap();
        for (approved_redirect, expected_redirects) in [
            (redirect(), vec![redirect()]),
            (elsewhere.clone(), vec![redirect(), elsewhere.clone()]),
        ] {
            let store = FakeGrantStore::default();
            store
                .tx()
                .upsert_client(&client("app", &["openid"]))
                .unwrap();
            GrantRecorder::within(&mut store.tx())
                .record_code_grant(
                    "app",
                    &approved_redirect,
                    &registering_delegated_scopes(&["patient/Patient.r"]),
                    &PatientLimit::nobody(),
                    Utc::now(),
                )
                .unwrap();
            let row = store.tx().client_by_id("app").unwrap().expect("present");
            assert_eq!(row.redirect_uris, expected_redirects);
            assert_eq!(row.allowed_scopes, ["openid", "patient/Patient.r"]);
        }
    }

    /// The device grant follows the same insert-then-union shape, keyed on the
    /// device name.
    #[test]
    fn record_device_grant_inserts_then_unions_scopes() {
        let store = FakeGrantStore::default();
        let mut tx = store.tx();
        let mut recorder = GrantRecorder::within(&mut tx);
        recorder
            .record_device_grant(
                "client-a",
                "Kitchen iPad",
                &delegated_scopes(&["patient/Patient.r"]),
                &PatientLimit::nobody(),
                Utc::now(),
            )
            .unwrap();
        recorder
            .record_device_grant(
                "client-a",
                "Kitchen iPad",
                &delegated_scopes(&["patient/Observation.r"]),
                &PatientLimit::nobody(),
                Utc::now(),
            )
            .unwrap();
        let grant = store
            .tx()
            .device_grant_by_client_and_device_name("client-a", "Kitchen iPad")
            .unwrap()
            .expect("present");
        assert_eq!(grant.scopes, ["patient/Patient.r", "patient/Observation.r"]);
    }

    /// A new grant of either kind starts never used, and a re-approval keeps
    /// the stamp its use left.
    #[test]
    fn a_new_grant_starts_unused_and_a_reapproval_keeps_its_last_use() {
        let store = FakeGrantStore::default();
        let record = || {
            let mut tx = store.tx();
            let mut recorder = GrantRecorder::within(&mut tx);
            recorder
                .record_code_grant(
                    "client-a",
                    &redirect(),
                    &delegated_scopes(&["openid"]),
                    &PatientLimit::nobody(),
                    Utc::now(),
                )
                .unwrap();
            recorder
                .record_device_grant(
                    "client-a",
                    "Kitchen iPad",
                    &delegated_scopes(&["openid"]),
                    &PatientLimit::nobody(),
                    Utc::now(),
                )
                .unwrap();
        };
        let code_grant = || {
            store
                .tx()
                .grant_by_client_and_redirect("client-a", &redirect())
                .unwrap()
                .expect("code grant")
        };
        let device_grant = || {
            store
                .tx()
                .device_grant_by_client_and_device_name("client-a", "Kitchen iPad")
                .unwrap()
                .expect("device grant")
        };

        record();
        assert_eq!(code_grant().last_used_at, None);
        assert_eq!(device_grant().last_used_at, None);

        let used_at = Utc::now();
        store
            .tx()
            .stamp_authorization_code_grant_used(&code_grant().id, used_at)
            .unwrap();
        store
            .tx()
            .stamp_device_grant_used(&device_grant().id, used_at)
            .unwrap();
        record();
        assert_eq!(code_grant().last_used_at, Some(used_at));
        assert_eq!(device_grant().last_used_at, Some(used_at));
    }

    /// Widen the fixture client (registered with `registered`) by `granted`,
    /// leaving its redirect allowlist alone.
    fn widened(registered: &[&str], granted: &[&str]) -> Vec<String> {
        let granted: Vec<String> = granted.iter().map(|s| (*s).to_owned()).collect();
        widen_registration(client("app", registered), &redirect(), &granted, false).allowed_scopes
    }

    /// The registration records the *broader* grant rather than accumulating
    /// both spellings of the same resource.
    #[test]
    fn a_broader_grant_replaces_the_narrower_registered_scope() {
        assert_eq!(
            widened(&["patient/Patient.r", "openid"], &["patient/Patient.cruds"]),
            ["patient/Patient.cruds", "openid"]
        );
    }

    /// Two disjoint interactions on one resource are recorded as the single
    /// scope granting both, not as two rows.
    #[test]
    fn disjoint_interactions_on_one_resource_become_one_scope() {
        assert_eq!(
            widened(&["patient/Patient.r"], &["patient/Patient.s"]),
            ["patient/Patient.rs"]
        );
    }

    /// Re-approving what the row already covers leaves it byte-identical — the
    /// common case, where an app the Owner has approved before asks again.
    #[test]
    fn re_granting_a_covered_scope_leaves_the_row_untouched() {
        let registered = ["patient/*.cruds", "openid"];
        assert_eq!(
            widened(&registered, &["patient/Observation.r", "openid"]),
            registered
        );
    }

    /// A v1 word registration is never folded into a letter bag — that would
    /// hand the client letter-grammar access it was never registered for. The
    /// two spellings sit side by side until one genuinely covers the other.
    #[test]
    fn a_v1_word_registration_is_not_merged_into_letter_access() {
        assert_eq!(
            widened(&["patient/Patient.read"], &["patient/Patient.c"]),
            ["patient/Patient.read", "patient/Patient.c"]
        );
        assert_eq!(
            widened(&["patient/Patient.read"], &["patient/Patient.cruds"]),
            ["patient/Patient.cruds"]
        );
    }

    /// The property the trust-on-first-use path depends on: after widening, the
    /// same request classifies as fully covered — collapsing the row must never
    /// cost it coverage of what was just granted.
    #[test]
    fn everything_granted_is_covered_by_the_widened_row() {
        let granted = [
            "patient/Patient.r",
            "patient/Patient.s",
            "patient/Observation.read",
            "openid",
            "a_stray_unknown",
        ];
        let owned: Vec<String> = granted.iter().map(|s| (*s).to_owned()).collect();
        let widened = widened(&["patient/Condition.r"], &granted);
        assert!(uncovered_scopes(&widened, &owned).is_empty());
        // ...and the pre-existing registration survives it.
        assert!(uncovered_scopes(&widened, &["patient/Condition.r".to_owned()]).is_empty());
    }

    /// A row created by a first approval and a row widened into the same state
    /// agree exactly — `new_registration` and `widen_registration` share one
    /// collapse.
    #[test]
    fn a_new_registration_matches_a_row_widened_into_the_same_state() {
        let granted: Vec<String> = ["patient/Patient.r", "patient/Patient.s", "openid"]
            .iter()
            .map(|s| (*s).to_owned())
            .collect();
        let fresh = new_registration("app", &redirect(), &granted, Utc::now());
        assert_eq!(fresh.allowed_scopes, ["patient/Patient.rs", "openid"]);
        assert_eq!(
            fresh.allowed_scopes,
            widened(&[], &["patient/Patient.r", "patient/Patient.s", "openid"])
        );
    }

    /// Widening the scopes never touches the redirect allowlist, and a new
    /// redirect is appended without disturbing the registered ones.
    #[test]
    fn the_redirect_allowlist_moves_only_when_the_redirect_is_new() {
        let registered = client("app", &["openid"]);
        let elsewhere = Url::parse("https://other.example/cb").unwrap();
        let granted = vec!["openid".to_owned()];

        let unchanged = widen_registration(registered.clone(), &elsewhere, &granted, false);
        assert_eq!(unchanged.redirect_uris, registered.redirect_uris);

        let appended = widen_registration(registered.clone(), &elsewhere, &granted, true);
        assert_eq!(
            appended.redirect_uris,
            [registered.redirect_uris[0].clone(), elsewhere]
        );
    }
}
