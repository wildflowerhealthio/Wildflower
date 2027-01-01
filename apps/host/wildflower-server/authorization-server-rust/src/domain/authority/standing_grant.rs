//! [`StandingGrantCoverage`] — the proof behind the `/oauth/authorize` fast
//! path: a standing authorization-code grant the Owner established earlier
//! already covers **every** scope this request asks for. It is the authority
//! a code is issued under with no human in the loop (RFC 6749 §4.1 permits
//! skipping consent on a prior decision), once the request's other
//! conditions hold too: see [`AuthorizationCodeGrant`](crate::domain::grant::AuthorizationCodeGrant)
//! for the browser-session and patient-limit ones. It is only ever built by [`GrantCoverage::resolve`],
//! which is the whole rule: it yields [`GrantCoverage::Full`] only for a request
//! inside the client's registration, however well an old grant covers one
//! outside it — the Owner has not yet seen *this* app/redirect/scope
//! combination.

use url::Url;

use crate::domain::authorization_server_error::AuthorizationServerError;
use crate::domain::client::presented_change::PresentedClientChange;
use crate::domain::grant::PatientLimit;
use crate::domain::grant_store::GrantsTx;

/// How far a standing grant covers a request. Only [`Full`](Self::Full) is a
/// proof; the other two carry what the consent prompt pre-ticks.
pub(crate) enum GrantCoverage {
    /// No standing grant for this `(client, redirect_uri)`, or the request is
    /// outside the registration.
    Uncovered,
    /// A grant covers some of the requested scopes — the prompt pre-ticks them,
    /// the Owner decides the rest.
    Partial {
        /// The requested scopes the grant covers, in request order; the
        /// parked request records them so the consent card opens with them
        /// ticked.
        pre_approved_scopes: Vec<String>,
    },
    /// Every requested scope is covered: the fast path.
    Full(StandingGrantCoverage),
}

impl GrantCoverage {
    /// Look up the standing grant for `(requested_client_id,
    /// requested_redirect_uri)` and compute
    /// which of `requested_scopes` it covers. A request that
    /// [would change its registration](PresentedClientChange::would_change_registration) never
    /// resolves past [`GrantCoverage::Uncovered`], whatever the grant says.
    /// `/oauth/authorize` resolves it in the scope that parks the request, and
    /// again when the browser goes on past the limited page.
    ///
    /// "Covers" is [`wildflowerhealthio_scopes::allowed_scope_covers`], not string equality: a
    /// standing grant is a set of permissions, so `patient/*.cruds` answers for
    /// a later `patient/Observation.r`, and a grant the approval collapsed
    /// (`.r` + `.s` recorded as `.rs`) still answers for either half.
    ///
    /// # Errors
    ///
    /// [`AuthorizationServerError::Infrastructure`] on a store failure.
    pub(crate) fn resolve(
        tx: &mut impl GrantsTx,
        presented_client_change: &PresentedClientChange,
        requested_client_id: &str,
        requested_redirect_uri: &Url,
        requested_scopes: &[String],
    ) -> Result<GrantCoverage, AuthorizationServerError> {
        if presented_client_change.would_change_registration() {
            return Ok(GrantCoverage::Uncovered);
        }
        let Some(grant) =
            tx.grant_by_client_and_redirect(requested_client_id, requested_redirect_uri)?
        else {
            return Ok(GrantCoverage::Uncovered);
        };
        let pre_approved_scopes: Vec<String> = requested_scopes
            .iter()
            .filter(|requested| {
                grant.scopes.iter().any(|granted| {
                    wildflowerhealthio_scopes::allowed_scope_covers(granted, requested)
                })
            })
            .cloned()
            .collect();
        // `pre_approved_scopes` is `requested_scopes` filtered, so equal lengths
        // means nothing was filtered out.
        if pre_approved_scopes.len() == requested_scopes.len() {
            Ok(GrantCoverage::Full(StandingGrantCoverage {
                grant_id: grant.id,
                covered_scopes: pre_approved_scopes,
                patient_limit: grant.patient_limit,
            }))
        } else {
            Ok(GrantCoverage::Partial {
                pre_approved_scopes,
            })
        }
    }

    /// The requested scopes the standing grant already covers, for the parked
    /// request's `pre_approved_scopes`.
    pub(crate) fn pre_approved_scopes(&self) -> &[String] {
        match self {
            GrantCoverage::Uncovered => &[],
            GrantCoverage::Partial {
                pre_approved_scopes,
            } => pre_approved_scopes,
            GrantCoverage::Full(full) => &full.covered_scopes,
        }
    }
}

/// Proof that a standing grant covers every scope of a registered request.
/// Carries those scopes (the requested set, verbatim) and the grant's patient
/// limit; the fields are private and only [`GrantCoverage::resolve`] builds
/// one.
#[derive(Debug, PartialEq, Eq)]
pub(crate) struct StandingGrantCoverage {
    /// The standing grant that covers the request; a code issued under this
    /// proof stamps that grant's `last_used_at`.
    grant_id: String,
    /// The requested scopes, verbatim and all of them: what the request
    /// records and the code may carry, before the browser session bounds it.
    covered_scopes: Vec<String>,
    /// Who the grant's `patient/` scopes may reach, which a request for one
    /// is held to. Never whom a code is for: that is its launch's patient.
    patient_limit: PatientLimit,
}

impl StandingGrantCoverage {
    /// The id of the standing grant that covers the request, which a code
    /// issued under it marks used.
    pub(crate) fn grant_id(&self) -> &str {
        &self.grant_id
    }

    /// The covered scopes — the request's, verbatim.
    pub(crate) fn covered_scopes(&self) -> &[String] {
        &self.covered_scopes
    }

    /// The grant's patient limit.
    pub(crate) fn patient_limit(&self) -> &PatientLimit {
        &self.patient_limit
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::grant::AuthorizationCodeGrant;

    use crate::domain::test_fake::{code_grant, owned_scopes, patients, FakeGrantStore};

    /// The redirect URI every test's grant and request share.
    fn redirect() -> Url {
        Url::parse("https://example.com/cb").unwrap()
    }

    /// A store holding standing code grant "g1" for "client" at
    /// [`redirect`], with `scopes` and `patient_limit`.
    fn store_with_grant(scopes: &[&str], patient_limit: PatientLimit) -> FakeGrantStore {
        let store = FakeGrantStore::default();
        store
            .tx()
            .create_authorization_code_grant(&AuthorizationCodeGrant {
                scopes: owned_scopes(scopes),
                patient_limit,
                ..code_grant("g1", "client")
            })
            .unwrap();
        store
    }

    /// A registered request every scope of which the grant covers resolves to
    /// the fast-path proof, carrying the requested scopes and the grant's
    /// patient limit. Coverage is by permission, not spelling.
    #[test]
    fn full_coverage_is_a_proof_carrying_the_requested_scopes() {
        let store = store_with_grant(&["patient/*.cruds", "openid"], patients(&["pat-1"]));
        let coverage = GrantCoverage::resolve(
            &mut store.tx(),
            &PresentedClientChange::NoChange,
            "client",
            &redirect(),
            &owned_scopes(&["patient/Observation.r", "openid"]),
        )
        .unwrap();
        let GrantCoverage::Full(proof) = coverage else {
            panic!("expected full coverage");
        };
        assert_eq!(proof.covered_scopes(), ["patient/Observation.r", "openid"]);
        assert_eq!(proof.patient_limit(), &patients(&["pat-1"]));
    }

    /// A grant covering only some scopes pre-ticks those and is not a proof.
    #[test]
    fn partial_coverage_pre_ticks_without_proving() {
        let store = store_with_grant(&["openid"], PatientLimit::nobody());
        let coverage = GrantCoverage::resolve(
            &mut store.tx(),
            &PresentedClientChange::NoChange,
            "client",
            &redirect(),
            &owned_scopes(&["patient/Observation.r", "openid"]),
        )
        .unwrap();
        assert!(matches!(coverage, GrantCoverage::Partial { .. }));
        assert_eq!(coverage.pre_approved_scopes(), ["openid"]);
    }

    /// The escalation the proof rules out: a request outside the registration
    /// never fast-paths, however well the old grant covers it, and a pair with
    /// no grant has nothing to cover.
    #[test]
    fn unregistered_requests_and_missing_grants_never_prove() {
        let store = store_with_grant(&["patient/*.cruds", "openid"], PatientLimit::nobody());
        let requested = owned_scopes(&["openid"]);
        let outside = GrantCoverage::resolve(
            &mut store.tx(),
            &PresentedClientChange::WouldCreate,
            "client",
            &redirect(),
            &requested,
        )
        .unwrap();
        assert!(matches!(outside, GrantCoverage::Uncovered));
        assert!(outside.pre_approved_scopes().is_empty());

        let no_grant = GrantCoverage::resolve(
            &mut store.tx(),
            &PresentedClientChange::NoChange,
            "stranger",
            &redirect(),
            &requested,
        )
        .unwrap();
        assert!(matches!(no_grant, GrantCoverage::Uncovered));
    }
}
