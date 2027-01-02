//! The `/authorization` surface's capabilities — the **scope-gated** group, unlocked
//! by the caller's scopes. The generic machinery (the [`Scoped`] extractor and
//! the [`Capability`]/[`FixedScopeCapability`] traits) lives in
//! [`wildflowerhealthio_scope_capabilities`]; this module supplies one capability per
//! (resource, permission) the surface gates, split by resource: [`grants`],
//! [`clients`], [`consents`], [`tokens`], [`browser_sessions`], and
//! [`resets`], which starts them all over at once. Their privileged writes go through the sibling
//! [`writers`](crate::domain::capabilities::writers) under an authority proof.
//!
//! The (resource, permission) → required-scope mapping lives in one place — each
//! capability's `*_scopes()` function — read by **both** its `Capability` binding
//! and [`grantable_admin_scopes`], so *enforced* and *grantable* can't drift.

pub(crate) mod browser_sessions;
pub(crate) mod clients;
pub(crate) mod consents;
pub(crate) mod grants;
pub(crate) mod resets;
pub(crate) mod tokens;

pub(crate) use browser_sessions::{
    revoke_browser_session, BrowserSessionView, BrowserSessionsReader, BrowserSessionsRevoker,
};
pub(crate) use clients::{
    ClientView, ClientsDeleter, ClientsReader, ClientsRegistrar, ClientsUpdater,
    RegistrationOutcome,
};
pub use consents::{
    ApproveDeviceConsentInput, ApproveOAuthConsentInput, ConsentOutcome, DeviceConsentView,
    OAuthConsentView, SessionWideningConsentView,
};
pub(crate) use consents::{ConsentDecider, ConsentRaiser, ConsentReader, OwnerRaising};
pub(crate) use grants::{GrantsReader, GrantsRevoker};
pub(crate) use resets::AccessResetter;
pub(crate) use tokens::TokenRevoker;

pub(crate) use wildflowerhealthio_scope_capabilities::{Capability, FixedScopeCapability, Scoped};

use std::collections::HashSet;

use wildflowerhealthio_scopes::Scope;

/// The admin scopes the `/authorization` surface enforces, deduplicated in declaration
/// order — the registry mapping *capability → required scope*. Because it reads
/// the very `*_scopes()` functions the `Capability` bindings enforce, what a
/// token can be *granted* and what it is *checked against* come from one source.
/// Exported as the intended vocabulary for the consent surfaces; nothing consumes
/// it yet (the tests below pin it until the consent UI does).
pub fn grantable_admin_scopes() -> Vec<Scope> {
    let declared = [
        grants::grants_reader_scopes(),
        grants::grants_revoker_scopes(),
        clients::clients_reader_scopes(),
        clients::clients_updater_scopes(),
        clients::clients_registrar_scopes(),
        clients::clients_deleter_scopes(),
        consents::consent_reader_scopes(),
        consents::consent_decider_scopes(),
        consents::grant_creating_approval_scopes(),
        consents::client_registering_approval_scopes(),
        tokens::token_revoker_scopes(),
        browser_sessions::browser_sessions_reader_scopes(),
        browser_sessions::browser_sessions_revoker_scopes(),
        resets::access_resetter_scopes(),
    ];
    let mut seen = HashSet::new();
    declared
        .into_iter()
        .flatten()
        .filter(|scope| seen.insert(scope.clone()))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The grantable vocabulary is exactly the twelve `wildflower/*` admin
    /// scopes the surface checks, in declaration order with no duplicates.
    #[test]
    fn grantable_admin_scopes_are_the_expected_wildflower_scopes() {
        let rendered: Vec<String> =
            wildflowerhealthio_scopes::render_scopes(&grantable_admin_scopes());
        assert_eq!(
            rendered,
            vec![
                "wildflower/Grant.r".to_owned(),
                "wildflower/Grant.d".to_owned(),
                "wildflower/Client.r".to_owned(),
                "wildflower/Client.u".to_owned(),
                "wildflower/Client.c".to_owned(),
                "wildflower/Client.d".to_owned(),
                "wildflower/AuthorizationRequest.r".to_owned(),
                "wildflower/AuthorizationRequest.u".to_owned(),
                "wildflower/Grant.c".to_owned(),
                "wildflower/Token.d".to_owned(),
                "wildflower/BrowserSession.r".to_owned(),
                "wildflower/BrowserSession.d".to_owned(),
            ],
        );
    }

    /// Every scope a capability requires parses as a Wildflower resource scope,
    /// so an Owner's `wildflower/*.cruds` covers it.
    #[test]
    fn every_required_scope_is_a_known_wildflower_resource_not_unknown() {
        // A typo in a required-scope spelling would fall to `Scope::Unknown`,
        // which an owner's `wildflower/*.cruds` can't cover — locking the owner
        // out. Assert each is a real Wildflower resource scope so that can't ship.
        for scope in grantable_admin_scopes() {
            assert!(
                matches!(scope, Scope::WildflowerResource(_)),
                "required scope {scope} is not a wildflower resource scope",
            );
        }
    }

    /// Registry-completeness guard: every scope a capability checks is declared
    /// by one `*_scopes()` function (a capability's gate, or a per-call
    /// requirement such as the consent approval scopes), and
    /// [`grantable_admin_scopes`]'s `declared` array must list all of them. A
    /// scope checked without registering is one the grantable vocabulary never
    /// offers — a silent lock-out. Counting the scope functions textually keeps
    /// honest additions honest.
    #[test]
    fn every_capability_scope_fn_is_registered_in_the_grantable_vocabulary() {
        const CAPABILITY_SOURCES: &[&str] = &[
            include_str!("grants.rs"),
            include_str!("clients.rs"),
            include_str!("consents/mod.rs"),
            include_str!("tokens.rs"),
            include_str!("browser_sessions.rs"),
            include_str!("resets.rs"),
        ];
        let scope_fns: usize = CAPABILITY_SOURCES
            .iter()
            .map(|source| source.matches("_scopes() -> Vec<Scope>").count())
            .sum();
        // One `declared` entry per scope function. Update BOTH when adding a
        // checked scope: its `*_scopes()` fn and the `declared` array.
        let declared_entries = 14;
        assert_eq!(
            scope_fns, declared_entries,
            "found {scope_fns} capability scope functions but grantable_admin_scopes() declares \
             {declared_entries}; register the new capability in its `declared` array",
        );
    }
}
