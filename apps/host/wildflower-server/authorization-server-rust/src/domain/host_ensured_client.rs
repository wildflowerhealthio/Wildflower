//! [`is_host_ensured_client`] — the clients the host ensures: the Launcher's
//! and the Wildflower Authorization app's, the Owner's way in from a browser.
//! [`HostEnsuredApps::define_clients`] gives each the registration of the app
//! the server is configured with, at every boot and when the Owner resets
//! the server's apps, and the registration endpoint can't register over or
//! delete either, so no holder of a `wildflower/Client.*` scope can take them
//! away. Unlike a server-defined client, each is trusted on first use: a copy
//! of the app served at another address, such as a PR preview, still reaches
//! the Owner with a warning.

use chrono::{Duration, Utc};
use url::Url;

use crate::domain::authorization_server_error::AuthorizationServerError;
use crate::domain::client::{
    AllowedGrantType, Client, ClientKind, RefreshPolicy, RegistrationSource,
};
use crate::domain::grant_store::ClientsTx;
use crate::{AuthorizationServerConfig, AUTHORIZATION_APP_CLIENT_ID, LAUNCHER_CLIENT_ID};

/// The Launcher's client: it ends with the browser session that signed it in
/// and lasts two hours unused, the policy migration `0050` gives its seeded
/// row.
pub(crate) const LAUNCHER_REFRESH_POLICY: RefreshPolicy = RefreshPolicy {
    idle_ttl: Some(Duration::hours(2)),
    max_ttl: None,
    ends_with_browser_session: true,
};

/// The Authorization app's client: it ends with the browser session that
/// signed it in and lasts half an hour unused, the policy migration `0050`
/// gives its seeded row.
pub(crate) const AUTHORIZATION_APP_REFRESH_POLICY: RefreshPolicy = RefreshPolicy {
    idle_ttl: Some(Duration::minutes(30)),
    max_ttl: None,
    ends_with_browser_session: true,
};

/// The Launcher's client's scopes: exactly `LAUNCHER_SCOPE` in
/// `apps/launcher/launcher-web/src/sign-in.ts`, whose comment traces each to
/// the calls that need it, and the set migration `0032` narrows the seeded
/// row to. A test reads that file and pins all three together. The client is
/// trusted on first use, so the request is what bounds it.
pub(crate) const LAUNCHER_SCOPES: &[&str] = &[
    "launch",
    "launch/patient",
    "wildflower/launch",
    "system/*.cruds",
    "wildflower/*.cruds",
];

/// The Authorization app's client's scopes: exactly `AUTHORIZATION_SCOPE` in
/// `apps/authorization/authorization-web/src/config.ts`, and the set
/// migration `0062` widens the seeded row to. A test reads that file and pins
/// all three together.
pub(crate) const AUTHORIZATION_APP_SCOPES: &[&str] = &[
    "openid",
    "wildflower/Grant.rd",
    "wildflower/Client.rud",
    "wildflower/Token.d",
    "wildflower/BrowserSession.rd",
];

/// Whether `client_id` is one the host ensures: the Launcher's
/// ([`LAUNCHER_CLIENT_ID`]) or the Authorization app's
/// ([`AUTHORIZATION_APP_CLIENT_ID`]).
pub(crate) fn is_host_ensured_client(client_id: &str) -> bool {
    client_id == LAUNCHER_CLIENT_ID || client_id == AUTHORIZATION_APP_CLIENT_ID
}

/// The apps the host ensures clients for, at the pages the host opens them
/// at for this server.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct HostEnsuredApps {
    /// The page the host opens this server's launcher at.
    launcher_url: Url,
    /// The page the host opens this server's Authorization app at.
    authorization_url: Url,
}

impl HostEnsuredApps {
    /// The apps `config` names: its
    /// [`launcher_url`](AuthorizationServerConfig::launcher_url) and its
    /// [`authorization_url`](AuthorizationServerConfig::authorization_url).
    pub(crate) fn of(config: &AuthorizationServerConfig) -> Self {
        HostEnsuredApps {
            launcher_url: config.launcher_url.clone(),
            authorization_url: config.authorization_url.clone(),
        }
    }

    /// Define the Launcher's client ([`LAUNCHER_CLIENT_ID`]) for the launcher
    /// at [`launcher_url`](Self::launcher_url), with [`LAUNCHER_SCOPES`], and
    /// the Authorization app's ([`AUTHORIZATION_APP_CLIENT_ID`]) for the app
    /// at [`authorization_url`](Self::authorization_url), with
    /// [`AUTHORIZATION_APP_SCOPES`], each returning to its app's root
    /// ([`app_root_of`]). See [`define_host_ensured_client`] for what happens
    /// to a stored row.
    ///
    /// # Errors
    ///
    /// [`AuthorizationServerError::Infrastructure`] on a store failure.
    pub(crate) fn define_clients(
        &self,
        tx: &mut impl ClientsTx,
    ) -> Result<(), AuthorizationServerError> {
        define_host_ensured_client(
            tx,
            &HostEnsuredRegistration {
                client_id: LAUNCHER_CLIENT_ID,
                name: "Wildflower Launcher",
                app_page: &self.launcher_url,
                scopes: LAUNCHER_SCOPES,
                refresh_policy: LAUNCHER_REFRESH_POLICY,
            },
        )?;
        define_host_ensured_client(
            tx,
            &HostEnsuredRegistration {
                client_id: AUTHORIZATION_APP_CLIENT_ID,
                name: "Wildflower Authorization",
                app_page: &self.authorization_url,
                scopes: AUTHORIZATION_APP_SCOPES,
                refresh_policy: AUTHORIZATION_APP_REFRESH_POLICY,
            },
        )
    }
}

/// The registration the host defines for one of the apps it ensures.
struct HostEnsuredRegistration<'a> {
    /// The id the app compiles in.
    client_id: &'a str,
    /// What the consent card calls the app, for a row the definition inserts.
    name: &'a str,
    /// The page the host opens the app at, from the server's record.
    app_page: &'a Url,
    /// Exactly what the app asks for.
    scopes: &'a [&'a str],
    /// The policy a row the definition inserts starts with.
    refresh_policy: RefreshPolicy,
}

impl HostEnsuredRegistration<'_> {
    /// The client as the definition inserts it: public, returning only to the
    /// app's root, allowed exactly its scopes and the authorization-code and
    /// refresh grants, and trusted on first use, so a copy of the app served
    /// elsewhere still reaches the Owner with a warning until the next
    /// definition.
    fn client(&self) -> Client {
        Client {
            client_id: self.client_id.to_owned(),
            name: self.name.to_owned(),
            kind: ClientKind::Public,
            redirect_uris: vec![app_root_of(self.app_page)],
            allowed_scopes: self.scopes.iter().map(|s| (*s).to_owned()).collect(),
            allowed_grant_types: vec![
                AllowedGrantType::AuthorizationCode,
                AllowedGrantType::RefreshToken,
            ],
            secret_hash: None,
            registered_at: Utc::now(),
            disabled_at: None,
            registration_source: RegistrationSource::TrustedOnFirstUse,
            software_id: None,
            initiate_login_uri: None,
            logo_uri: None,
            refresh_policy: self.refresh_policy,
        }
    }
}

/// The redirect an app served at `app_page` presents: the folder of its
/// path, up to and including the last `/`, with no query or fragment. Each
/// app returns from its sign-in to `redirectUriForRoute(href, '/',
/// basenameOf(location.pathname))`, which is that folder; a test holds the
/// two to one table of URLs. So `…/pr-7/?theme=dark` is `…/pr-7/`,
/// `…/launcher/index.html` is `…/launcher/`, and `…/launcher`, with no
/// trailing slash, is the origin's root.
fn app_root_of(app_page: &Url) -> Url {
    let mut root = app_page.clone();
    root.set_query(None);
    root.set_fragment(None);
    let folder_end = root
        .path()
        .rfind('/')
        .map_or(0, |last_slash| last_slash + 1);
    let folder = root.path()[..folder_end].to_owned();
    root.set_path(&folder);
    root
}

/// Insert `registration`'s client when no row holds its id. Otherwise set
/// the stored row's registration to exactly it, whatever was stored:
/// redirect URIs, scopes, grant types, kind, secret and registration source.
/// What the Owner approved for the row since the last definition (a
/// preview's redirect) or any other launcher the host was configured with is
/// dropped. The row is enabled again if it was disabled. Its name,
/// registration time, `software_id`, launch address and logo are kept, and so
/// is its refresh policy, which only the Owner changes, except that a row
/// given its first `wildflower/` scope here is tightened as an approval's
/// widening would be ([`RefreshPolicy::after_widening`]). Nothing is written
/// when the row already matches.
fn define_host_ensured_client(
    tx: &mut impl ClientsTx,
    registration: &HostEnsuredRegistration<'_>,
) -> Result<(), AuthorizationServerError> {
    let defined = registration.client();
    let Some(stored) = tx
        .client_by_id(&defined.client_id)
        .map_err(in_step("read the client"))?
    else {
        return tx
            .upsert_client(&defined)
            .map_err(in_step("insert the client"));
    };
    let row = Client {
        name: stored.name.clone(),
        registered_at: stored.registered_at,
        disabled_at: None,
        software_id: stored.software_id.clone(),
        initiate_login_uri: stored.initiate_login_uri.clone(),
        logo_uri: stored.logo_uri.clone(),
        refresh_policy: stored
            .refresh_policy
            .after_widening(&stored.allowed_scopes, &defined.allowed_scopes),
        ..defined
    };
    if row == stored {
        return Ok(());
    }
    tx.upsert_client(&row)
        .map_err(in_step("define the client"))?;
    if stored.disabled_at.is_some() {
        tx.set_client_disabled(&row.client_id, None)
            .map_err(in_step("enable the client"))?;
    }
    if row.refresh_policy != stored.refresh_policy {
        tx.set_client_refresh_policy(&row.client_id, &row.refresh_policy)
            .map_err(in_step("tighten the client's refresh policy"))?;
    }
    Ok(())
}

/// Name the step of [`define_host_ensured_client`] a store failure came
/// from, so a failed boot or reset says which: the failure becomes an
/// [`AuthorizationServerError::Infrastructure`] whose context is `step` and
/// whose source is the failure as it read.
fn in_step(
    step: &'static str,
) -> impl FnOnce(AuthorizationServerError) -> AuthorizationServerError {
    move |failure| AuthorizationServerError::infrastructure(step, failure)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The Launcher's and the Authorization app's clients are ensured; a
    /// lookalike id, an essential client and any other client are not.
    #[test]
    fn only_the_launcher_s_and_the_authorization_app_s_clients_are_ensured() {
        assert!(is_host_ensured_client(LAUNCHER_CLIENT_ID));
        assert!(is_host_ensured_client(AUTHORIZATION_APP_CLIENT_ID));
        assert!(!is_host_ensured_client(&format!("{LAUNCHER_CLIENT_ID}-2")));
        assert!(!is_host_ensured_client(
            crate::WILDFLOWER_HOST_APP_CLIENT_ID
        ));
        assert!(!is_host_ensured_client("ohif-viewer"));
    }

    /// The Launcher's client id and scopes are exactly what the launcher's
    /// `src/sign-in.ts` signs in as and asks for, and the Authorization app's
    /// are exactly what its `src/config.ts` does: each file is the one place
    /// its app writes them, so neither the definition nor the
    /// migration-seeded rows (held to the same constants in `db/clients.rs`)
    /// can drift from the app unnoticed.
    #[test]
    fn the_ensured_clients_are_the_ones_the_apps_sign_in_as() {
        const LAUNCHER_SIGN_IN_TS: &str = include_str!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../../../apps/launcher/launcher-web/src/sign-in.ts"
        ));
        const AUTHORIZATION_WEB_CONFIG_TS: &str = include_str!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../../../apps/authorization/authorization-web/src/config.ts"
        ));
        for (file, declaration) in [
            (
                LAUNCHER_SIGN_IN_TS,
                format!("const CLIENT_ID = '{LAUNCHER_CLIENT_ID}'"),
            ),
            (
                LAUNCHER_SIGN_IN_TS,
                format!("const LAUNCHER_SCOPE = '{}'", LAUNCHER_SCOPES.join(" ")),
            ),
            (
                AUTHORIZATION_WEB_CONFIG_TS,
                format!("const AUTHORIZATION_CLIENT_ID = '{AUTHORIZATION_APP_CLIENT_ID}'"),
            ),
            // The formatter breaks this declaration after `=`.
            (
                AUTHORIZATION_WEB_CONFIG_TS,
                format!(
                    "const AUTHORIZATION_SCOPE =\n  '{}'",
                    AUTHORIZATION_APP_SCOPES.join(" ")
                ),
            ),
        ] {
            assert!(
                file.contains(&declaration),
                "the app must declare {declaration}"
            );
        }
    }

    /// The redirect the definition registers for an app's page is the one the
    /// app presents there. The table is shared with the launcher's
    /// `src/sign-in-root.test.ts`, which holds the launcher's own sign-in to
    /// it.
    #[test]
    fn an_app_s_root_is_the_redirect_it_presents() {
        #[derive(serde::Deserialize)]
        struct AppRoot {
            page: Url,
            root: Url,
        }
        const APP_ROOTS_JSON: &str = include_str!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/tests/fixtures/app-roots.json"
        ));
        let app_roots: Vec<AppRoot> = serde_json::from_str(APP_ROOTS_JSON).expect("the table");
        assert!(!app_roots.is_empty());
        for AppRoot { page, root } in app_roots {
            assert_eq!(app_root_of(&page), root, "{page}");
        }
    }
}
