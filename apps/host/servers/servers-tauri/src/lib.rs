//! Tauri host glue for the servers: the install's servers on the unit
//! runner, the notifications about them, the `server-status` event, and the
//! base's commands, launching a server's launcher and opening the consent
//! waiting on it included. Every decision lives in [`wildflowerhealthio_servers`], which needs no
//! webview to be tested; this crate is only the glue.
//!
//! [`host_servers`], called once from the app's `setup()`:
//!
//! - pushes every server in `servers.json` to the app's
//!   [`TauriUnitRunner`](wildflowerhealthio_tauri_unit_runner::TauriUnitRunner) as a unit whose
//!   id is its domain, with its run policy and a factory that builds a fresh
//!   [`ServerUnit`](wildflowerhealthio_servers::ServerUnit) for each run (see
//!   [`ServerUnits::push`]). An unreadable registry is logged, and no server
//!   runs;
//! - emits the [`SERVER_STATUS_EVENT`] to the base for each server whose
//!   status on `TauriUnitRunner` changed, with its certificate's state (its
//!   run's, or what its cache says) and the newest consent waiting on it;
//! - posts a stop notification for each new stop of a server's run, read from
//!   `TauriUnitRunner`'s statuses, and a notification for each new consent
//!   waiting on a server, opening the request as the server's page's Open
//!   does: on the desktop each one at once, in the default browser, and on a
//!   phone one at each arrival of the app in the foreground; on a phone each
//!   consent notification offers Deny, and on Android an ongoing notification
//!   with Open and Deny stays while a request is pending; and shows on
//!   the app icon's badge how many servers have a consent request pending,
//!   counted through a run that stops as its notification stays, and
//!   cleared once none does (`pending_consent_badge`);
//! - puts the [`ServersState`] the commands read in the app's managed state.
//!
//! The commands write the registry, then push the server they changed. One
//! async mutex orders each command's registry write and its push, so
//! `TauriUnitRunner` always ends up with the record as last written.
//!
//! - [`servers_list`], invoked as `invoke('servers_list')`, answers with
//!   every registered server, its status on `TauriUnitRunner` and its
//!   certificate's state, as [`ListedServer`](wildflowerhealthio_servers::ListedServer)s,
//!   or with the error `servers.json` couldn't be read with.
//! - [`server_add`], invoked as
//!   `invoke('server_add', { relay, credentials })`, enrols a tunnel at a
//!   relay, from a claim code or its name and token, and registers the server
//!   with the app's default launcher and Authorization app (see
//!   [`wildflowerhealthio_servers::add_server`]), answering with the server's domain.
//! - [`server_set_credentials`], invoked as
//!   `invoke('server_set_credentials', { domain, token })`, replaces a
//!   registered server's token, checked with its relay the same way, or
//!   replaced at once for a rathole relay (see
//!   [`wildflowerhealthio_servers::set_server_credentials`]).
//! - [`server_set_run_policy`], invoked as
//!   `invoke('server_set_run_policy', { domain, choice })`, stores the
//!   [`RunPolicyChoice`](wildflowerhealthio_servers::RunPolicyChoice) as a run policy and
//!   gives `TauriUnitRunner` that policy, answering with it.
//! - [`server_update`], invoked as `invoke('server_update', { domain,
//!   launcherUrl, authorizationUrl, certificateAuthority })`, sets the
//!   launcher, the Authorization app and the certificate authority, and
//!   pushes the server again only when a field its runs read changed.
//! - [`server_remove`], invoked as `invoke('server_remove', { domain })`,
//!   takes the server off `TauriUnitRunner`, waiting for its run to end, then
//!   deletes its folder and its record.
//! - [`server_launch`], invoked as `invoke('server_launch', { domain })`,
//!   opens the server's launcher in the in-app browser (on iOS replacing the
//!   view an earlier launch opened; on Android joining it while it opens), at its
//!   launcher URL with `iss` and a `launch` its running authorization server minted for
//!   any client (see [`wildflowerhealthio_servers::ServerLaunchMinter`]),
//!   through the server's `/oauth/sign-in`, which first signs the browser in
//!   as the Owner with a code the same authorization server minted (see
//!   [`wildflowerhealthio_servers::ServerSignInCodeMinter`]); a server that
//!   isn't running, reachable through its relay and holding a valid
//!   certificate answers why at once. It never changes the run policy.
//! - [`server_open_authorization_app`], invoked as
//!   `invoke('server_open_authorization_app', { domain })`, opens the
//!   server's Wildflower Authorization app the same way: at its Authorization
//!   URL with `iss`, through the same sign-in, in the same in-app browser,
//!   once the same checks pass.
//! - [`server_open_pending_consent`], invoked as
//!   `invoke('server_open_pending_consent', { domain })`, opens the newest
//!   consent waiting on the server at its page, `then=back` (see
//!   [`wildflowerhealthio_servers::consent_sign_in_url`]), through the same
//!   sign-in, in the same in-app browser, once the same checks pass, stacked
//!   over the views showing rather than replacing them; on iOS the base
//!   closes its view once the request is decided or expires.
//!   [`server_open_notified_consent`], invoked as
//!   `invoke('server_open_notified_consent', { notificationId })` for a
//!   tapped notification, opens the consent of the server whose consent
//!   notification it is once the server can open it, answering at once, and
//!   nothing for any other notification; for the ongoing consent
//!   notification (Android) it opens the request that notification names.
//!   The tap wins over the arrival in the foreground it brings: it ends every
//!   other consent open still waiting.
//! - [`server_deny_notified_consent`], invoked as
//!   `invoke('server_deny_notified_consent', { notificationId })` for the
//!   Deny on a consent notification, denies the request that notification
//!   named, with the run's own Owner authority, once the server's run
//!   reports, answering at once; a request already decided stays as it was.
//! - [`server_duplicate_certificate_limit`], invoked as
//!   `invoke('server_duplicate_certificate_limit', { domain })`, answers with
//!   how much of its CA's duplicate-certificate limit the server has used, as
//!   this device's certificate history records it, or `null` for a CA with
//!   no limit to reach, as staging.
//! - [`server_order_certificate`] and [`server_force_new_certificate`],
//!   invoked as `invoke('server_order_certificate', { domain })` and
//!   `invoke('server_force_new_certificate', { domain })`, restart a running
//!   server's ordering, ordering if needed or forced, the latter first
//!   dropping its cached certificate, so it orders now even while a failed
//!   order backs off; each is refused for a server that isn't running, and
//!   once the CA's duplicate-certificate limit looks used up.
//!
//! Parameters are top-level and camelCase in the invoke payload, which Tauri
//! maps onto the commands' snake_case parameters; answers are camelCase. The
//! enrolment commands trim the token's surrounding whitespace, as the relay
//! does, and refuse one left empty. Enrolment gets a
//! [`ReqwestRelayClient`](wildflowerhealthio_servers::ReqwestRelayClient) for a relay's site,
//! built when it asks for one.
//!
//! The token goes in and never comes back: no command answers with it or
//! logs it. A failure the command reaches answers with its error serialised
//! as `{"kind", "message"}`; every value a user types is checked there. A
//! payload Tauri can't decode into the parameters is rejected by Tauri before
//! the command runs, with a plain string naming the parameter.
//!
//! The app registers every command in its `invoke_handler` and grants them
//! to the `main` webview only, through its app-defined
//! `allow-server-enrolment` (`server_add`, `server_set_credentials`) and
//! `allow-server-management` (the rest, the launch and consent openings
//! included) permissions.

mod certificate_commands;
mod commands;
mod consent_denials;
mod consent_requests;
mod launch_commands;
mod notifications;
mod pending_consent_badge;
mod server_status;
mod server_units;
#[cfg(test)]
mod test_authorization_server;
#[cfg(test)]
mod test_statuses;
mod waiting_consent_opens;

use std::path::{Path, PathBuf};
use std::sync::Arc;

use tauri::{AppHandle, Manager};
use tauri_plugin_log::log;
use tokio::sync::Mutex;
use url::Url;
use wildflowerhealthio_servers::{JsonServerRegistry, ServerDetail, ServerRecord, ServerRegistry};
use wildflowerhealthio_tauri_unit_runner::TauriUnitRunner;
use wildflowerhealthio_wildflower_server::WildflowerServerConfig;

pub use certificate_commands::{
    server_duplicate_certificate_limit, server_force_new_certificate, server_order_certificate,
};
pub use commands::{
    server_add, server_remove, server_set_credentials, server_set_run_policy, server_update,
    servers_list,
};
pub use consent_denials::server_deny_notified_consent;
pub use launch_commands::{
    server_launch, server_open_authorization_app, server_open_notified_consent,
    server_open_pending_consent,
};
pub use server_status::SERVER_STATUS_EVENT;
pub use server_units::{ServerConfigBuilder, ServerUnits};

/// The webview the servers' events go to: the base's.
pub(crate) const BASE_WEBVIEW_LABEL: &str = "main";

/// What the servers commands work through: the install's registry and the
/// data root its servers' folders are in, the launcher and Authorization app
/// a new server gets, `TauriUnitRunner`'s server units, and the lock that
/// orders each registry write with its push.
pub struct ServersState {
    pub(crate) registry: Arc<dyn ServerRegistry>,
    /// The directory holding `servers.json` and each server's folder.
    pub(crate) data_root: PathBuf,
    /// The launcher [`server_add`] gives a new server.
    pub(crate) default_launcher_url: Url,
    /// The Authorization app [`server_add`] gives a new server.
    pub(crate) default_authorization_url: Url,
    pub(crate) server_units: ServerUnits,
    /// Held by a command from before its registry write until after it has
    /// pushed the result, so pushes reach `TauriUnitRunner` in the order the
    /// writes were made.
    pub(crate) registry_writes: Mutex<()>,
}

impl ServersState {
    /// The commands' state over `registry`, whose servers' folders are in
    /// `data_root`, giving a new server `default_launcher_url` and
    /// `default_authorization_url` and pushing to `server_units`.
    #[must_use]
    pub fn new(
        registry: Arc<dyn ServerRegistry>,
        data_root: PathBuf,
        default_launcher_url: Url,
        default_authorization_url: Url,
        server_units: ServerUnits,
    ) -> Self {
        Self {
            registry,
            data_root,
            default_launcher_url,
            default_authorization_url,
            server_units,
            registry_writes: Mutex::new(()),
        }
    }
}

/// Run the install's servers on `runner` and post the notifications about
/// them, then manage the [`ServersState`] the commands read: see the
/// [crate docs](crate).
///
/// `data_root` is the directory the host already resolved and created in
/// `setup()`, holding `servers.json`. `default_launcher_url` and
/// `default_authorization_url` are the launcher and Authorization app
/// [`server_add`] gives a new server, the Authorization app also the one a
/// server read from a `servers.json` that stored none gets. Each run of a server reads the config
/// `server_config` builds from its record. Call once per app lifecycle, from
/// `setup()`.
pub fn host_servers(
    app: &AppHandle,
    data_root: &Path,
    default_launcher_url: Url,
    default_authorization_url: Url,
    runner: &TauriUnitRunner<ServerDetail>,
    server_config: impl Fn(&ServerRecord) -> anyhow::Result<WildflowerServerConfig>
        + Send
        + Sync
        + 'static,
) {
    let registry = Arc::new(JsonServerRegistry::in_data_root(
        data_root,
        default_authorization_url.clone(),
    ));
    let server_units = ServerUnits::new(runner.clone(), Arc::new(server_config));
    match registry.read_all() {
        Ok(records) => {
            for record in records {
                log::info!(
                    "[servers] setting {} on the unit runner, run policy {:?}",
                    record.domain(),
                    record.run_policy
                );
                server_units.push(record);
            }
        }
        Err(error) => {
            log::error!("[servers] the registered servers are unreadable, so none runs: {error}");
        }
    }
    notifications::register_consent_notification_actions(app);
    tauri::async_runtime::spawn(server_status::emit_server_statuses(
        app.clone(),
        runner.subscribe(),
        Arc::clone(&registry) as Arc<dyn ServerRegistry>,
        data_root.to_path_buf(),
    ));
    tauri::async_runtime::spawn(consent_requests::notify_consent_requests(
        consent_requests::AppConsentRequestNotifier {
            app: app.clone(),
            registry: Arc::clone(&registry) as Arc<dyn ServerRegistry>,
            data_root: data_root.to_path_buf(),
            server_units: server_units.clone(),
            statuses_rx: runner.subscribe(),
        },
        pending_consent_badge::AppIconBadge { app: app.clone() },
        runner.clone(),
    ));
    tauri::async_runtime::spawn(notifications::post_stop_notifications(
        app.clone(),
        runner.subscribe_stops(),
    ));
    app.manage(ServersState::new(
        registry,
        data_root.to_path_buf(),
        default_launcher_url,
        default_authorization_url,
        server_units,
    ));
}
