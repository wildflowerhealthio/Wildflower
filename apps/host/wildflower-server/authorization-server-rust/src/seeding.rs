//! First-boot seeding for the grant store: the signing key, the essential
//! clients (the host app's client and the browser-session client), the FHIR
//! server UI's client, the clients of the apps the server's own catalog lists,
//! and the clients of the launcher and the Authorization app the server is
//! configured with. Safe to call on every boot — the
//! signing key is inserted only when none exists (never rotated), and every
//! client is re-applied as an upsert so its registration always matches the
//! host's configuration, correcting any drift in the stored rows: the
//! server-defined ones, and the Launcher's and the Authorization app's, whose
//! registrations the host defines though they stay trusted on first use
//! between boots. Each client is inserted with its refresh policy, which the
//! upsert leaves as the Owner set it.
//!
//! Any other app's client is created when the Owner adds the app from the
//! launcher or approves its first sign-in. WatchLifts' settings page, which no
//! catalog lists, is seeded in SQL (migration `0052_seed_watch_lifts_client`).

use anyhow::Context;
use chrono::{Duration, Utc};
use url::Url;
use wildflowerhealthio_persistence::DieselPool;
use wildflowerhealthio_scopes::{Permission, Scope};

use crate::db::SqliteGrantStore;
use crate::domain::client::{
    AllowedGrantType, Client, ClientKind, RefreshPolicy, RegistrationSource,
};
use crate::domain::grant_store::{ClientsTx, SigningKeysTx};
use crate::domain::signing_key::SigningKey;
use crate::domain::GrantStore as _;
use crate::{AuthorizationServerConfig, ServerDefinedApp};

/// The host app's client: a device paired once, so tied to no browser session
/// and with no idle limit; only the ceiling ends its families.
pub(crate) const HOST_APP_REFRESH_POLICY: RefreshPolicy = RefreshPolicy {
    idle_ttl: None,
    max_ttl: None,
    ends_with_browser_session: false,
};

/// The browser-session client: its tokens are minted at sign-in and pairing,
/// never refreshed, so its policy only says that nothing it holds outlives
/// the browser session.
pub(crate) const BROWSER_SESSION_CLIENT_REFRESH_POLICY: RefreshPolicy = RefreshPolicy {
    idle_ttl: None,
    max_ttl: None,
    ends_with_browser_session: true,
};

/// The FHIR server UI's client: like the Launcher, it ends with the browser
/// session that signed it in and lasts two hours unused.
pub(crate) const FHIR_UI_REFRESH_POLICY: RefreshPolicy = RefreshPolicy {
    idle_ttl: Some(Duration::hours(2)),
    max_ttl: None,
    ends_with_browser_session: true,
};

/// The client of an app the server's own catalog lists: like the FHIR server
/// UI's, it ends with the browser session that signed it in and lasts two
/// hours unused.
pub(crate) const SERVER_DEFINED_APP_REFRESH_POLICY: RefreshPolicy = RefreshPolicy {
    idle_ttl: Some(Duration::hours(2)),
    max_ttl: None,
    ends_with_browser_session: true,
};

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
/// migration `0041` widens the seeded row to. A test reads that file and pins
/// all three together.
pub(crate) const AUTHORIZATION_APP_SCOPES: &[&str] = &[
    "openid",
    "wildflower/Grant.rd",
    "wildflower/Client.ru",
    "wildflower/Token.d",
    "wildflower/BrowserSession.rd",
];

/// Wrap the host-owned connection `pool` in a grant store (applying
/// migrations)
/// and run the runtime-derived first-boot seeding steps from `config` — the
/// signing key, the essential clients, the FHIR server UI's client, the
/// clients of the apps the server defines, and the clients of the launcher and the Authorization app the server is
/// configured with. Safe to call on every boot.
///
/// # Errors
///
/// Returns an error if the store cannot be created (migrations) or if any seeding
/// step fails.
pub fn open_and_seed_store(
    pool: DieselPool,
    config: &AuthorizationServerConfig,
) -> anyhow::Result<SqliteGrantStore> {
    let store = SqliteGrantStore::new(pool).context("failed to open grant store")?;
    // RSA key generation is slow, so it runs before the write lock is taken,
    // and only on a boot that finds no active key.
    let candidate_signing_key = if store
        .read(|tx| tx.active_signing_key())
        .context("failed to read signing keys")?
        .is_none()
    {
        Some(SigningKey::generate().context("failed to generate signing key")?)
    } else {
        None
    };
    store.write(|tx| -> anyhow::Result<()> {
        ensure_some_active_signing_key(tx, candidate_signing_key)
            .context("failed to seed signing key")?;
        ensure_essential_clients(tx, &config.host_app_client_scopes)
            .context("failed to seed the essential clients")?;
        ensure_fhir_ui_client(tx, &config.fhir_ui_client_id, &config.server_origin)
            .context("failed to seed the FHIR server UI client")?;
        for app in &config.server_defined_apps {
            ensure_server_defined_app_client(tx, app)
                .with_context(|| format!("failed to seed {}'s client", app.name))?;
        }
        ensure_launcher_client(tx, &config.launcher_url)
            .context("failed to ensure the launcher's client")?;
        ensure_authorization_app_client(tx, &config.authorization_url)
            .context("failed to ensure the Authorization app's client")
    })?;
    Ok(store)
}

/// Define the Launcher's client ([`crate::LAUNCHER_CLIENT_ID`]) for the
/// launcher the host opens at `launcher_url`: returning to that launcher's
/// root ([`app_root_of`]), with [`LAUNCHER_SCOPES`]. See
/// [`define_host_ensured_client`] for what happens to a stored row.
fn ensure_launcher_client(tx: &mut impl ClientsTx, launcher_url: &Url) -> anyhow::Result<()> {
    define_host_ensured_client(
        tx,
        &HostEnsuredRegistration {
            client_id: crate::LAUNCHER_CLIENT_ID,
            name: "Wildflower Launcher",
            app_page: launcher_url,
            scopes: LAUNCHER_SCOPES,
            refresh_policy: LAUNCHER_REFRESH_POLICY,
        },
    )
}

/// Define the Authorization app's client
/// ([`crate::AUTHORIZATION_APP_CLIENT_ID`]) for the app the host opens at
/// `authorization_url`, as [`ensure_launcher_client`] does the Launcher's,
/// with [`AUTHORIZATION_APP_SCOPES`].
fn ensure_authorization_app_client(
    tx: &mut impl ClientsTx,
    authorization_url: &Url,
) -> anyhow::Result<()> {
    define_host_ensured_client(
        tx,
        &HostEnsuredRegistration {
            client_id: crate::AUTHORIZATION_APP_CLIENT_ID,
            name: "Wildflower Authorization",
            app_page: authorization_url,
            scopes: AUTHORIZATION_APP_SCOPES,
            refresh_policy: AUTHORIZATION_APP_REFRESH_POLICY,
        },
    )
}

/// The registration the host defines for one of the apps it ensures (see
/// `domain::host_ensured_client`).
struct HostEnsuredRegistration<'a> {
    /// The id the app compiles in.
    client_id: &'a str,
    /// What the consent card calls the app, for a row boot inserts.
    name: &'a str,
    /// The page the host opens the app at, from the server's record.
    app_page: &'a Url,
    /// Exactly what the app asks for.
    scopes: &'a [&'a str],
    /// The policy a row boot inserts starts with.
    refresh_policy: RefreshPolicy,
}

impl HostEnsuredRegistration<'_> {
    /// The client as boot inserts it: public, returning only to the app's
    /// root, allowed exactly its scopes and the authorization-code and
    /// refresh grants, and trusted on first use, so a copy of the app served
    /// elsewhere still reaches the Owner with a warning until the next boot.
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
/// What the Owner approved for the row since the last boot (a preview's
/// redirect) or any other launcher the host was configured with is
/// dropped. The row is enabled again if it was disabled. Its name,
/// registration time and `software_id` are kept, and so is its refresh
/// policy, which only the Owner changes, except that a row given its first
/// `wildflower/` scope here is tightened as an approval's widening would be
/// ([`RefreshPolicy::after_widening`]). Nothing is written when the row
/// already matches.
fn define_host_ensured_client(
    tx: &mut impl ClientsTx,
    registration: &HostEnsuredRegistration<'_>,
) -> anyhow::Result<()> {
    let defined = registration.client();
    let Some(stored) = tx
        .client_by_id(&defined.client_id)
        .context("read the client")?
    else {
        return tx.upsert_client(&defined).context("insert the client");
    };
    let row = Client {
        name: stored.name.clone(),
        registered_at: stored.registered_at,
        disabled_at: None,
        software_id: stored.software_id.clone(),
        refresh_policy: stored
            .refresh_policy
            .after_widening(&stored.allowed_scopes, &defined.allowed_scopes),
        ..defined
    };
    if row == stored {
        return Ok(());
    }
    tx.upsert_client(&row).context("define the client")?;
    if stored.disabled_at.is_some() {
        tx.set_client_disabled(&row.client_id, None)
            .context("enable the client")?;
    }
    if row.refresh_policy != stored.refresh_policy {
        tx.set_client_refresh_policy(&row.client_id, &row.refresh_policy)
            .context("tighten the client's refresh policy")?;
    }
    Ok(())
}

/// The FHIR server UI's client: a public client (PKCE, no secret) whose one
/// redirect URI is `{server_origin}/ui/callback`, where `helios-ui` completes
/// its sign-in, allowed `user/*.cruds` — the UI acts as the signed-in user
/// across every resource type. Upserted on every boot, like
/// [`ensure_essential_clients`], so it follows the server's origin.
fn ensure_fhir_ui_client(
    tx: &mut impl ClientsTx,
    fhir_ui_client_id: &str,
    server_origin: &Url,
) -> anyhow::Result<()> {
    let client = Client {
        client_id: fhir_ui_client_id.to_string(),
        name: "FHIR server UI".to_string(),
        kind: ClientKind::Public,
        redirect_uris: vec![server_origin
            .join("/ui/callback")
            .context("build the UI's redirect URI")?],
        allowed_scopes: vec![Scope::fhir_user_all(Permission::ALL).to_string()],
        allowed_grant_types: vec![
            AllowedGrantType::AuthorizationCode,
            AllowedGrantType::RefreshToken,
        ],
        secret_hash: None,
        registered_at: Utc::now(),
        disabled_at: None,
        registration_source: RegistrationSource::ServerDefined,
        software_id: None,
        refresh_policy: FHIR_UI_REFRESH_POLICY,
    };
    tx.upsert_client(&client)
        .context("seed the FHIR server UI client")?;
    Ok(())
}

/// The client of an app the server's own catalog lists: public (PKCE, no
/// secret), with exactly `app`'s registration, server-defined and registered
/// under its catalog entry. Upserted on every boot, like
/// [`ensure_essential_clients`]. The entry's id is the server's to give: a
/// client registered under it otherwise loses it, since one client at most
/// holds a `software_id`.
fn ensure_server_defined_app_client(
    tx: &mut impl ClientsTx,
    app: &ServerDefinedApp,
) -> anyhow::Result<()> {
    let ServerDefinedApp {
        client_id,
        software_id,
        name,
        redirect_uris,
        allowed_scopes,
        allowed_grant_types,
    } = app.clone();
    for holder_id in tx
        .client_ids_with_software_id(&software_id)
        .context("read the catalog entry's holders")?
    {
        if holder_id == client_id {
            continue;
        }
        let holder = tx
            .client_by_id(&holder_id)
            .context("read the catalog entry's holder")?
            .context("the catalog entry's holder vanished during seeding")?;
        tx.set_client_name_and_software_id(&holder_id, &holder.name, None)
            .context("release the catalog entry")?;
    }
    let client = Client {
        client_id,
        name,
        kind: ClientKind::Public,
        redirect_uris,
        allowed_scopes,
        allowed_grant_types,
        secret_hash: None,
        registered_at: Utc::now(),
        disabled_at: None,
        registration_source: RegistrationSource::ServerDefined,
        software_id: Some(software_id),
        refresh_policy: SERVER_DEFINED_APP_REFRESH_POLICY,
    };
    tx.upsert_client(&client).context("upsert the client")?;
    // The upsert keeps a stored row's `software_id`.
    tx.set_client_name_and_software_id(
        &client.client_id,
        &client.name,
        client.software_id.as_deref(),
    )
    .context("register the client under its catalog entry")?;
    Ok(())
}

/// Insert `candidate`, generated before the scope opened, as the active
/// signing key if none is active; otherwise leave the existing keys alone.
/// Idempotent — safe to call on every boot.
fn ensure_some_active_signing_key(
    tx: &mut impl SigningKeysTx,
    candidate: Option<SigningKey>,
) -> anyhow::Result<()> {
    let existing = tx.active_signing_key().context("read signing keys")?;
    if existing.is_some() {
        return Ok(());
    }
    let mut key = candidate.context("the active signing key vanished during seeding")?;
    key.is_active = true;
    tx.insert_signing_key(&key).context("insert signing key")?;
    Ok(())
}

/// Ensure the essential clients — the host app's client
/// ([`crate::WILDFLOWER_HOST_APP_CLIENT_ID`]) and the browser-session client
/// ([`crate::BROWSER_SESSION_CLIENT_ID`]) — match the code's definitions.
/// Upserted on every boot so their policy always matches: the host app's
/// client is allowed `host_app_client_scopes` (the live app sources them from
/// `tauri-shared-config.json`; see [`crate::default_host_app_client_scopes`]),
/// and the browser-session
/// client the Owner's scopes ([`crate::OWNER_SCOPES`]), the most any browser
/// session may hold. This corrects stored rows that have drifted
/// (registration time and any admin disable are preserved).
///
/// Both are public with no redirect URIs. The host app's client is allowed
/// every grant type; the browser-session client none, since its tokens are
/// minted only at `/oauth/sign-in` (a same-device session) and by the pairing
/// page's poll (a paired session), neither of them OAuth, so no OAuth flow
/// can be run as it and `/oauth/token` never mints its token.
fn ensure_essential_clients(
    tx: &mut impl ClientsTx,
    host_app_client_scopes: &[String],
) -> anyhow::Result<()> {
    let wildflower_host_app_client = Client {
        client_id: crate::WILDFLOWER_HOST_APP_CLIENT_ID.to_string(),
        name: "Wildflower Host".to_string(),
        kind: ClientKind::Public,
        redirect_uris: vec![],
        allowed_scopes: host_app_client_scopes.to_vec(),
        allowed_grant_types: AllowedGrantType::ALL.to_vec(),
        secret_hash: None,
        registered_at: Utc::now(),
        disabled_at: None,
        registration_source: RegistrationSource::ServerDefined,
        software_id: None,
        refresh_policy: HOST_APP_REFRESH_POLICY,
    };
    tx.upsert_client(&wildflower_host_app_client)
        .context("seed the host app's client")?;
    let browser_session_client = Client {
        client_id: crate::BROWSER_SESSION_CLIENT_ID.to_string(),
        name: "Wildflower Browsers".to_string(),
        kind: ClientKind::Public,
        redirect_uris: vec![],
        allowed_scopes: crate::owner_scopes(),
        allowed_grant_types: vec![],
        secret_hash: None,
        registered_at: Utc::now(),
        disabled_at: None,
        registration_source: RegistrationSource::ServerDefined,
        software_id: None,
        refresh_policy: BROWSER_SESSION_CLIENT_REFRESH_POLICY,
    };
    tx.upsert_client(&browser_session_client)
        .context("seed the browser-session client")?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use wildflowerhealthio_shared_structures::authorization_app::AuthorizationAppBase;
    use wildflowerhealthio_shared_structures::launcher::LauncherBase;

    /// The configuration of a server at `https://hopper.relay.example` whose
    /// host app's client is allowed `host_app_client_scopes`, its FHIR server
    /// UI's client is `fhir-ui-client`, and whose launcher and Authorization
    /// app are the published ones.
    fn config_with(host_app_client_scopes: &[String]) -> AuthorizationServerConfig {
        AuthorizationServerConfig {
            server_origin: Url::parse("https://hopper.relay.example").expect("origin"),
            host_app_client_scopes: host_app_client_scopes.to_vec(),
            fhir_ui_client_id: "fhir-ui-client".to_owned(),
            launcher_base: LauncherBase::parse("https://launcher.wildflowerhealth.io/")
                .expect("launcher base"),
            authorization_app_base: AuthorizationAppBase::parse(
                "https://authorization.wildflowerhealth.io/",
            )
            .expect("authorization app base"),
            launcher_url: Url::parse("https://launcher.wildflowerhealth.io/").expect("url"),
            authorization_url: Url::parse("https://authorization.wildflowerhealth.io/")
                .expect("url"),
            server_defined_apps: vec![],
        }
    }

    /// The host app's client is seeded under
    /// [`crate::WILDFLOWER_HOST_APP_CLIENT_ID`] with the scopes threaded
    /// through `open_and_seed_store` (from `AuthorizationServerConfig`, which
    /// the live app sources from `tauri-shared-config.json`), NOT a hardcoded
    /// scope list: a regression that re-hardcodes the scopes here, letting
    /// them drift from the config, fails this test.
    #[test]
    fn seeds_the_host_app_s_client_with_the_configured_scopes() {
        let pool =
            wildflowerhealthio_persistence::open_in_memory_pool().expect("open in-memory pool");
        let scopes = vec!["openid".to_string(), "fhirUser".to_string()];
        let store = open_and_seed_store(pool, &config_with(&scopes)).expect("seed store");

        let seeded = store
            .read(|tx| tx.client_by_id(crate::WILDFLOWER_HOST_APP_CLIENT_ID))
            .expect("query client")
            .expect("the host app's client seeded under its constant id");
        assert_eq!(seeded.name, "Wildflower Host");
        assert_eq!(seeded.allowed_scopes, scopes);
    }

    /// The three clients seeding rewrites are server-defined, so a request is
    /// held to their registrations; the two it ensures, the Launcher's and the
    /// Authorization app's, are trusted on first use like every other client.
    #[test]
    fn the_clients_seeding_rewrites_are_server_defined() {
        let pool =
            wildflowerhealthio_persistence::open_in_memory_pool().expect("open in-memory pool");
        let store =
            open_and_seed_store(pool, &config_with(&crate::default_host_app_client_scopes()))
                .expect("seed store");
        let source_of = |client_id: &str| {
            store
                .read(|tx| tx.client_by_id(client_id))
                .expect("query client")
                .map(|client| client.registration_source)
        };
        for client_id in [
            crate::WILDFLOWER_HOST_APP_CLIENT_ID,
            crate::BROWSER_SESSION_CLIENT_ID,
            "fhir-ui-client",
        ] {
            assert_eq!(
                source_of(client_id),
                Some(RegistrationSource::ServerDefined),
                "{client_id}"
            );
        }
        for client_id in [
            crate::LAUNCHER_CLIENT_ID,
            crate::AUTHORIZATION_APP_CLIENT_ID,
            "41525769337d543d1206bfcca47f2e99",
        ] {
            assert_eq!(
                source_of(client_id),
                Some(RegistrationSource::TrustedOnFirstUse),
                "{client_id}"
            );
        }
    }

    /// An app the server defines gets its client on every boot, exactly as
    /// configured, server-defined and under its catalog entry, whether the row
    /// is new or one a migration seeded with another registration; a client
    /// the entry was registered to otherwise loses it. The Owner's disable and
    /// refresh policy are kept.
    #[test]
    fn an_app_the_server_defines_holds_its_catalog_entry_after_every_boot() {
        // The Server Docs row, which `0007` seeds with two redirects.
        const SERVER_DOCS: &str = "664a01e8614050cd82ffe90350b81413";
        let app = |client_id: &str, software_id: &str| ServerDefinedApp {
            client_id: client_id.to_owned(),
            software_id: software_id.to_owned(),
            name: "Docs".to_owned(),
            redirect_uris: vec![Url::parse("https://docs.example/").expect("url")],
            allowed_scopes: vec!["launch".to_owned(), "wildflower/*.cruds".to_owned()],
            allowed_grant_types: vec![AllowedGrantType::AuthorizationCode],
        };
        let pool =
            wildflowerhealthio_persistence::open_in_memory_pool().expect("open in-memory pool");
        let store = SqliteGrantStore::new(pool.clone()).expect("open grant store");
        let squatter = Client {
            software_id: Some("docs-entry".to_owned()),
            ..crate::domain::test_fake::client("squatter", &["openid"])
        };
        store
            .write(|tx| tx.insert_client(&squatter))
            .expect("another client under the entry");
        let config = AuthorizationServerConfig {
            server_defined_apps: vec![app(SERVER_DOCS, "docs-entry"), app("new-app", "new-entry")],
            ..config_with(&crate::default_host_app_client_scopes())
        };
        open_and_seed_store(pool.clone(), &config).expect("first boot");
        let disabled_at = chrono::DateTime::from_timestamp(1_000, 0);
        store
            .write(|tx| tx.set_client_disabled(SERVER_DOCS, disabled_at))
            .expect("the Owner disables it");
        open_and_seed_store(pool, &config).expect("next boot");

        let stored = |client_id: &str| {
            store
                .read(|tx| tx.client_by_id(client_id))
                .expect("query client")
                .expect("row present")
        };
        for (client_id, software_id, disabled_at) in [
            (SERVER_DOCS, "docs-entry", disabled_at),
            ("new-app", "new-entry", None),
        ] {
            let client = stored(client_id);
            assert_eq!(
                client,
                Client {
                    client_id: client_id.to_owned(),
                    name: "Docs".to_owned(),
                    kind: ClientKind::Public,
                    redirect_uris: vec![Url::parse("https://docs.example/").expect("url")],
                    allowed_scopes: vec!["launch".to_owned(), "wildflower/*.cruds".to_owned()],
                    allowed_grant_types: vec![AllowedGrantType::AuthorizationCode],
                    secret_hash: None,
                    registered_at: client.registered_at,
                    disabled_at,
                    registration_source: RegistrationSource::ServerDefined,
                    software_id: Some(software_id.to_owned()),
                    refresh_policy: SERVER_DEFINED_APP_REFRESH_POLICY,
                },
            );
        }
        assert_eq!(
            stored("squatter"),
            Client {
                software_id: None,
                ..squatter
            }
        );
    }

    /// Seeding inserts each client it owns with that client's refresh
    /// policy, and a later boot keeps a policy the Owner changed since.
    #[test]
    fn seeding_inserts_each_owned_client_s_refresh_policy_and_keeps_the_owner_s() {
        let pool =
            wildflowerhealthio_persistence::open_in_memory_pool().expect("open in-memory pool");
        let config = config_with(&crate::default_host_app_client_scopes());
        let seed = || open_and_seed_store(pool.clone(), &config).expect("seed store");
        let store = seed();
        let policy_of = |store: &SqliteGrantStore, client_id: &str| {
            store
                .read(|tx| tx.client_by_id(client_id))
                .expect("query client")
                .map(|client| client.refresh_policy)
        };
        assert_eq!(
            policy_of(&store, crate::WILDFLOWER_HOST_APP_CLIENT_ID),
            Some(HOST_APP_REFRESH_POLICY)
        );
        assert_eq!(
            policy_of(&store, crate::BROWSER_SESSION_CLIENT_ID),
            Some(BROWSER_SESSION_CLIENT_REFRESH_POLICY)
        );
        assert_eq!(
            policy_of(&store, "fhir-ui-client"),
            Some(FHIR_UI_REFRESH_POLICY)
        );

        let owner_s_policy = RefreshPolicy {
            idle_ttl: Some(Duration::minutes(15)),
            ..FHIR_UI_REFRESH_POLICY
        };
        assert!(store
            .write(|tx| tx.set_client_refresh_policy("fhir-ui-client", &owner_s_policy))
            .expect("set the policy"));
        let reseeded = seed();
        assert_eq!(policy_of(&reseeded, "fhir-ui-client"), Some(owner_s_policy));
    }

    /// With the standalone defaults, the host app's client may be granted
    /// `openid` alone: the Owner's authority is not the host client's.
    #[test]
    fn the_default_host_app_s_client_is_allowed_openid_only() {
        let pool =
            wildflowerhealthio_persistence::open_in_memory_pool().expect("open in-memory pool");
        let store =
            open_and_seed_store(pool, &config_with(&crate::default_host_app_client_scopes()))
                .expect("seed store");

        let seeded = store
            .read(|tx| tx.client_by_id(crate::WILDFLOWER_HOST_APP_CLIENT_ID))
            .expect("query client")
            .expect("the host app's client seeded");
        assert_eq!(seeded.allowed_scopes, vec!["openid".to_string()]);
    }

    /// The browser-session client is seeded as a public client with no redirect
    /// URIs and no grant type, allowed exactly the Owner's scopes, whatever the
    /// host app's client is allowed.
    #[test]
    fn seeds_the_browser_session_client_with_the_owner_s_scopes() {
        let pool =
            wildflowerhealthio_persistence::open_in_memory_pool().expect("open in-memory pool");
        let store =
            open_and_seed_store(pool, &config_with(&["openid".to_string()])).expect("seed store");

        let seeded = store
            .read(|tx| tx.client_by_id(crate::BROWSER_SESSION_CLIENT_ID))
            .expect("query client")
            .expect("the browser-session client seeded");
        assert_eq!(seeded.kind, ClientKind::Public);
        assert!(seeded.redirect_uris.is_empty());
        assert!(seeded.allowed_grant_types.is_empty());
        assert_eq!(seeded.allowed_scopes, crate::owner_scopes());
    }

    /// The Launcher's client id and scopes are exactly what the launcher's
    /// `src/sign-in.ts` signs in as and asks for, and the Authorization app's
    /// are exactly what its `src/config.ts` does: each file is the one place
    /// its app writes them, so neither the boot path nor the migration-seeded
    /// rows (held to the same constants in `db/clients.rs`) can drift from
    /// the app unnoticed.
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
                format!("const CLIENT_ID = '{}'", crate::LAUNCHER_CLIENT_ID),
            ),
            (
                LAUNCHER_SIGN_IN_TS,
                format!("const LAUNCHER_SCOPE = '{}'", LAUNCHER_SCOPES.join(" ")),
            ),
            (
                AUTHORIZATION_WEB_CONFIG_TS,
                format!(
                    "const AUTHORIZATION_CLIENT_ID = '{}'",
                    crate::AUTHORIZATION_APP_CLIENT_ID
                ),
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

    /// Where no row holds them, boot inserts the Launcher's and the
    /// Authorization app's clients, each returning to the folder of the app's
    /// configured page, with its scopes and its refresh policy, trusted on
    /// first use.
    #[test]
    fn ensures_the_launcher_s_and_the_authorization_app_s_clients_where_no_row_holds_them() {
        use diesel::RunQueryDsl as _;

        let pool =
            wildflowerhealthio_persistence::open_in_memory_pool().expect("open in-memory pool");
        SqliteGrantStore::new(pool.clone()).expect("migrate");
        diesel::sql_query(format!(
            "DELETE FROM clients WHERE client_id IN ('{}', '{}')",
            crate::LAUNCHER_CLIENT_ID,
            crate::AUTHORIZATION_APP_CLIENT_ID
        ))
        .execute(&mut pool.get().expect("a connection"))
        .expect("delete the migration-seeded rows");
        let config = AuthorizationServerConfig {
            launcher_url: Url::parse("https://launcher.wildflowerhealth.io/pr-7/?theme=dark")
                .expect("url"),
            authorization_url: Url::parse(
                "https://manage.example/team/authorization/index.html?iss=x",
            )
            .expect("url"),
            ..config_with(&crate::default_host_app_client_scopes())
        };
        let store = open_and_seed_store(pool, &config).expect("seed store");
        let stored = |client_id: &str| {
            store
                .read(|tx| tx.client_by_id(client_id))
                .expect("query client")
                .expect("ensured at boot")
        };

        let launcher = stored(crate::LAUNCHER_CLIENT_ID);
        assert_eq!(
            launcher,
            Client {
                client_id: crate::LAUNCHER_CLIENT_ID.to_owned(),
                name: "Wildflower Launcher".to_owned(),
                kind: ClientKind::Public,
                redirect_uris: vec![
                    Url::parse("https://launcher.wildflowerhealth.io/pr-7/").expect("url")
                ],
                allowed_scopes: LAUNCHER_SCOPES.iter().map(|s| (*s).to_owned()).collect(),
                allowed_grant_types: vec![
                    AllowedGrantType::AuthorizationCode,
                    AllowedGrantType::RefreshToken,
                ],
                secret_hash: None,
                registered_at: launcher.registered_at,
                disabled_at: None,
                registration_source: RegistrationSource::TrustedOnFirstUse,
                software_id: None,
                refresh_policy: LAUNCHER_REFRESH_POLICY,
            }
        );
        let authorization_app = stored(crate::AUTHORIZATION_APP_CLIENT_ID);
        assert_eq!(
            authorization_app,
            Client {
                client_id: crate::AUTHORIZATION_APP_CLIENT_ID.to_owned(),
                name: "Wildflower Authorization".to_owned(),
                redirect_uris: vec![
                    Url::parse("https://manage.example/team/authorization/").expect("url")
                ],
                allowed_scopes: AUTHORIZATION_APP_SCOPES
                    .iter()
                    .map(|s| (*s).to_owned())
                    .collect(),
                registered_at: authorization_app.registered_at,
                refresh_policy: AUTHORIZATION_APP_REFRESH_POLICY,
                ..launcher
            }
        );
    }

    /// The redirect boot registers for an app's page is the one the app
    /// presents there. The table is shared with the launcher's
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

    /// Where a row holds the Launcher's client, every boot sets its
    /// registration to exactly the configured launcher's: what the Owner
    /// approved since (a preview's redirect, another scope) and the redirects
    /// of a launcher configured before are gone, a disable is cleared, and
    /// the name, registration time and `software_id` are kept.
    #[test]
    fn every_boot_defines_the_launcher_s_registration() {
        let pool =
            wildflowerhealthio_persistence::open_in_memory_pool().expect("open in-memory pool");
        let migrated = SqliteGrantStore::new(pool.clone())
            .expect("migrate")
            .read(|tx| tx.client_by_id(crate::LAUNCHER_CLIENT_ID))
            .expect("query client")
            .expect("the migrations seed the launcher's client");
        let launcher_at = |launcher_url: &str| AuthorizationServerConfig {
            launcher_url: Url::parse(launcher_url).expect("url"),
            ..config_with(&crate::default_host_app_client_scopes())
        };
        let seed_and_read = |config: &AuthorizationServerConfig| {
            open_and_seed_store(pool.clone(), config)
                .expect("seed store")
                .read(|tx| tx.client_by_id(crate::LAUNCHER_CLIENT_ID))
                .expect("query client")
                .expect("ensured at boot")
        };
        let defined_for = |root: &str| Client {
            redirect_uris: vec![Url::parse(root).expect("url")],
            ..migrated.clone()
        };

        let first = seed_and_read(&launcher_at("https://apps.example/launcher/?theme=dark"));
        assert_eq!(first, defined_for("https://apps.example/launcher/"));

        let store = SqliteGrantStore::new(pool.clone()).expect("open grant store");
        store
            .write(|tx| {
                tx.upsert_client(&Client {
                    redirect_uris: [
                        first.redirect_uris.clone(),
                        vec![Url::parse("https://apps.example/launcher/pr-7/").expect("url")],
                    ]
                    .concat(),
                    allowed_scopes: [first.allowed_scopes.clone(), vec!["openid".to_owned()]]
                        .concat(),
                    ..first.clone()
                })?;
                tx.set_client_disabled(crate::LAUNCHER_CLIENT_ID, Some(Utc::now()))?;
                tx.set_client_name_and_software_id(
                    crate::LAUNCHER_CLIENT_ID,
                    "Wildflower Launcher",
                    Some("launcher-entry"),
                )
            })
            .expect("the Owner approves a preview, and the row is disabled");
        assert_eq!(
            seed_and_read(&launcher_at("https://apps.example/launcher/")),
            Client {
                software_id: Some("launcher-entry".to_owned()),
                ..defined_for("https://apps.example/launcher/")
            },
            "a later boot drops the preview and the scope, and enables the row"
        );

        assert_eq!(
            seed_and_read(&launcher_at("https://other.example/")),
            Client {
                software_id: Some("launcher-entry".to_owned()),
                ..defined_for("https://other.example/")
            },
            "another launcher replaces the first"
        );
    }

    /// A row boot gives its first `wildflower/` scope gets the tighter
    /// refresh policy an approval's widening would: a week unused, outliving
    /// the browser session, becomes two hours, ending with it.
    #[test]
    fn ensuring_a_first_wildflower_scope_tightens_the_refresh_policy() {
        let pool =
            wildflowerhealthio_persistence::open_in_memory_pool().expect("open in-memory pool");
        let store = SqliteGrantStore::new(pool.clone()).expect("migrate");
        let narrowed = Client {
            allowed_scopes: vec!["openid".to_owned()],
            ..store
                .read(|tx| tx.client_by_id(crate::AUTHORIZATION_APP_CLIENT_ID))
                .expect("query client")
                .expect("the migrations seed the Authorization app's client")
        };
        let lax_policy = RefreshPolicy {
            idle_ttl: Some(Duration::days(7)),
            max_ttl: None,
            ends_with_browser_session: false,
        };
        store
            .write(|tx| {
                tx.upsert_client(&narrowed)?;
                tx.set_client_refresh_policy(crate::AUTHORIZATION_APP_CLIENT_ID, &lax_policy)
            })
            .expect("narrow the row by hand");

        let reseeded =
            open_and_seed_store(pool, &config_with(&crate::default_host_app_client_scopes()))
                .expect("seed store")
                .read(|tx| tx.client_by_id(crate::AUTHORIZATION_APP_CLIENT_ID))
                .expect("query client")
                .expect("ensured at boot");
        assert_eq!(
            reseeded.refresh_policy,
            RefreshPolicy {
                idle_ttl: Some(Duration::hours(2)),
                max_ttl: None,
                ends_with_browser_session: true,
            },
            "the policy a client trusted on first use with a `wildflower/` scope starts with"
        );
        assert!(reseeded.allows_scopes(
            &AUTHORIZATION_APP_SCOPES
                .iter()
                .map(|s| (*s).to_owned())
                .collect::<Vec<_>>()
        ));
    }

    /// The UI's client is seeded under the configured id as a public client
    /// that may only return to this server's `/ui/callback` and only ask for
    /// `user/*.cruds`.
    #[test]
    fn seeds_the_fhir_ui_client_for_this_servers_origin() {
        let pool =
            wildflowerhealthio_persistence::open_in_memory_pool().expect("open in-memory pool");
        let store =
            open_and_seed_store(pool, &config_with(&["openid".to_string()])).expect("seed store");

        let seeded = store
            .read(|tx| tx.client_by_id("fhir-ui-client"))
            .expect("query client")
            .expect("the UI client is seeded under the configured id");
        assert_eq!(
            (
                seeded.kind,
                seeded.redirect_uris,
                seeded.allowed_scopes,
                seeded.secret_hash
            ),
            (
                ClientKind::Public,
                vec![url::Url::parse("https://hopper.relay.example/ui/callback").expect("url")],
                vec!["user/*.cruds".to_string()],
                None
            )
        );
    }
}
