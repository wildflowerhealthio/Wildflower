//! [`AuthorizationServerConfig`]: what the host tells the authorization
//! server about itself at boot.

use url::Url;
use wildflowerhealthio_shared_structures::authorization_app::AuthorizationAppBase;
use wildflowerhealthio_shared_structures::launcher::LauncherBase;

use crate::domain::client::AllowedGrantType;

/// What the host tells the server about itself, passed to
/// [`crate::setup_authorization_server`]. The live Tauri app reads most of it
/// from `tauri-shared-config.json` and the server's record; standalone and test
/// builds use the crate's defaults.
#[derive(Debug, Clone)]
pub struct AuthorizationServerConfig {
    /// The server's origin, `https://<domain>`, as a typed [`Url`]. Every token
    /// this server mints carries its bare origin (via
    /// [`wildflowerhealthio_shared_structures::origin_string`]) as both `iss` and `aud`, and
    /// the bearer gates accept only tokens that do. Every request is served at
    /// it. See `docs/Origins/Explanation.md`.
    pub server_origin: Url,

    /// The scopes the host app's client may be granted, as wire strings —
    /// seeded as its `allowed_scopes`. The Owner's own authority is
    /// [`crate::OWNER_SCOPES`], not this. The live Tauri app sources these from
    /// `tauri-shared-config.json`; standalone/test builds use
    /// [`crate::default_host_app_client_scopes`].
    pub host_app_client_scopes: Vec<String>,

    /// The `client_id` of the FHIR server's web UI (`helios-ui`), which signs
    /// its users in here with the authorization-code flow. Seeded on every boot
    /// with `{server_origin}/ui/callback` as its one redirect URI (see
    /// `crate::seeding`). The host owns the id and hands the same one to
    /// `fhir-r4-rust`, which sends it as the UI's `client_id`.
    pub fhir_ui_client_id: String,

    /// The hosted launcher, where logout lands the browser (see
    /// [`LauncherBase`]). The live Tauri app sources it from
    /// `tauri-shared-config.json`.
    pub launcher_base: LauncherBase,

    /// The hosted Wildflower Authorization app (see [`AuthorizationAppBase`]):
    /// besides the launcher, this server's own paths and the pages below, a
    /// place `/oauth/sign-in` may send a browser next. The live Tauri app
    /// sources it from `tauri-shared-config.json`.
    pub authorization_app_base: AuthorizationAppBase,

    /// The page the host opens this server's launches in, its own launcher,
    /// which a browser signed in at `/oauth/sign-in` may be sent on to. The
    /// live Tauri app sources it from the server's record.
    pub launcher_url: Url,

    /// The page the host opens this server's Authorization app at, which a
    /// browser signed in at `/oauth/sign-in` may be sent on to. The live Tauri
    /// app sources it from the server's record.
    pub authorization_url: Url,

    /// The apps the server defines itself, those its own app catalog lists.
    /// Each one's client is seeded on every boot with a server-defined
    /// registration, so `$set-context` launches it without the Owner adding
    /// it, and nobody can register over or delete it.
    pub server_defined_apps: Vec<ServerDefinedApp>,
}

/// The registration of an app the server defines itself, as its entry in the
/// server's app catalog publishes it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ServerDefinedApp {
    /// The `client_id` the app compiles in.
    pub client_id: String,
    /// The catalog entry's `id`, which `$set-context` launches the app by.
    pub software_id: String,
    /// What the consent card calls the app.
    pub name: String,
    /// The addresses the app returns to from its sign-in.
    pub redirect_uris: Vec<Url>,
    /// Everything the app may ask for.
    pub allowed_scopes: Vec<String>,
    /// The grants the app may use at `/oauth/token`.
    pub allowed_grant_types: Vec<AllowedGrantType>,
}
