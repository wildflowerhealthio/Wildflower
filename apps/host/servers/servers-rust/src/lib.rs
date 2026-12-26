//! `servers-rust`: the servers this install knows about.
//!
//! A server is a domain, a folder and an enrolment at a relay. Its
//! [`ServerRecord`] holds the relay, the tunnel name and token there, what the
//! relay's `GET /rathole` returned, the launcher apps open from, the page its
//! Wildflower Authorization app opens at, the ACME CA
//! its certificates are ordered from, its [`CertificateAuthority`], and when
//! the user wants it run, its [`RunPolicy`]. Its [`domain`](ServerRecord::domain),
//! `<tunnel name>.<relay domain>`, is its only name: the registry key, the
//! issuer, and its data folder `<data root>/servers/<domain>/`
//! ([`server_dir`](ServerRecord::server_dir)), which holds its databases and
//! its certificates in `certificates/`. Every server orders its certificates
//! with the install's one ACME account, in `<data root>/acme-account/`, from
//! the CA its record names: the three make up the
//! [`device_certificate_config`](ServerRecord::device_certificate_config) a
//! run starts its certificate with. Records hold configuration only; whether
//! a run is up, its tunnel and its certificate are never stored here.
//!
//! The list lives in `<data root>/servers.json`, behind the
//! [`ServerRegistry`] port, and holds any number of servers.
//!
//! A server is added by enrolment ([`add_server`]), from a claim code or a
//! tunnel name and token ([`EnteredCredentials`]). For a Wildflower relay,
//! official or self-hosted, the relay's `GET /rathole` is fetched and
//! checked, then a claim code is redeemed once with `POST /claim` for the
//! tunnel name and token, or an entered tunnel name and token are confirmed
//! with a signed `GET /me`, and only then is the record written. A rathole relay, a rathole
//! server with no Wildflower relay site, is entered as its settings, which get
//! the same checks. [`set_server_credentials`] replaces a server's token the
//! same way, refusing a relay whose identity ([`RelayIdentity`]: its dial
//! address and noise key) is no longer the one the server was added with,
//! and replaces a rathole server's without a request.
//!
//! A registered server's run policy is set by [`set_run_policy`], its
//! launcher, Authorization app and certificate authority by [`update_server`], and it is deleted,
//! folder and all, by [`remove_server`]. Each changes only the server it
//! names. The policy is `UnitRunner`'s [`RunPolicy`], stored in its wire
//! shape; the app stores it here and pushes it to `UnitRunner`, which never
//! reads `servers.json`.
//!
//! A server runs as a [`ServerUnit`] on `UnitRunner`: the host pushes each
//! record to `UnitRunner` with a factory that builds a fresh unit for every
//! run, and the unit reports its health and the newest consent waiting on it
//! ([`PendingConsent`]) as its [`ServerDetail`], with the
//! [`ServerLaunchMinter`] through which the host mints the launch it opens
//! the server's launcher with, once [`ensure_launchable`] says the server can
//! be launched, at its [`launch_url`], and the [`ServerSignInCodeMinter`]
//! through which it mints the code that signs the browser in as the Owner
//! first, at its [`sign_in_url`]; the server's Authorization app opens the
//! same way, at its [`authorization_app_url`], and the consent waiting on it
//! at its page, through [`consent_sign_in_url`], which the
//! [`ServerConsentWatcher`] says when to close. A running server's detail
//! also carries its run's certificate control, which
//! [`running_certificate_control`] finds, to order it a certificate if
//! needed, or force a new one once [`ensure_limit_not_used_up`] says its CA
//! would issue one. What the host notifies about
//! its servers is decided here too: the notifications for each stop of a
//! server's run ([`StopNotificationCoalescer`]) and those for each new
//! consent waiting on a server ([`ConsentNotificationCoalescer`]).
//!
//!  - [`domain`] — [`ServerRecord`], its [`RelayKind`], [`TunnelToken`] and
//!    [`RunPolicy`], [`RegistryError`], enrolment with its [`EnteredRelay`],
//!    [`EnteredCredentials`], [`RelayIdentity`] and [`EnrolmentError`], and
//!    the changes to a
//!    registered server with [`RunPolicyChoice`] and [`ServerChangeError`];
//!    [`ServerDetail`]; launching, with [`ensure_launchable`], [`launch_url`],
//!    [`authorization_app_url`], [`sign_in_url`], [`consent_sign_in_url`]
//!    and [`LaunchError`]; ordering certificates, with
//!    [`running_certificate_control`], [`ensure_limit_not_used_up`] and
//!    [`CertificateOrderRequestError`];
//!    [`PendingConsent`] with its [`ConsentKey`]; and
//!    the [`notifications`](domain::notifications) the host posts:
//!    [`LocalNotification`], the request coalescer, the stop notifications
//!    and the consent notifications. The token is a secret: its `Debug` and `Serialize`
//!    write a redaction marker, and only `servers.json` holds it in full.
//!  - `ports` — the [`ServerRegistry`] port (read all or one, insert, modify,
//!    remove) and the [`RelayClient`] port (`GET /rathole`, signed
//!    `GET /me`, `POST /claim`).
//!  - `adapters` — [`JsonServerRegistry`], which replaces `servers.json`
//!    atomically on every change and refuses a file whose `version` it
//!    doesn't read, and [`ReqwestRelayClient`], which signs `GET /me` with
//!    HTTP Message Signatures (RFC 9421) keyed by the token, so the token is
//!    never sent.
//!  - `live_bindings` — [`ServerUnit`], a server bound to
//!    `wildflower-server-rust` as a unit `UnitRunner` runs, and
//!    [`ServerLaunchMinter`], [`ServerSignInCodeMinter`] and
//!    [`ServerConsentWatcher`], a run's launches, sign-in codes and consent
//!    watch bound to `authorization-server-rust`.

pub mod domain;

mod adapters;
mod live_bindings;
mod ports;

pub use adapters::{JsonServerRegistry, ReqwestRelayClient, SERVERS_FILE_NAME};
pub use domain::notifications::announced_consents::{
    ongoing_consent_notification_id_for_plugin, AnnouncedConsents, OngoingConsentNotification,
    DENY_CONSENT_ACTION_ID, ONGOING_CONSENT_NOTIFICATION_ID, OPEN_CONSENT_ACTION_ID,
};
pub use domain::notifications::consent_notifications::{
    consent_notification_id_for_plugin, server_of_consent_notification, ConsentNotificationChanges,
    ConsentNotificationCoalescer, ConsentOpening, ConsentRequest,
};
pub use domain::notifications::consent_views::{ConsentViewClaim, ConsentViews, IfShowing};
pub use domain::notifications::local_notification::LocalNotification;
pub use domain::notifications::stop_notifications::{
    ServerStop, StopCause, StopNotificationCoalescer,
};
pub use domain::{
    add_server, authorization_app_url, consent_sign_in_url, ensure_launchable,
    ensure_limit_not_used_up, launch_url, remove_server, running_certificate_control,
    set_run_policy, set_server_credentials, sign_in_url, update_server, CertificateAuthority,
    CertificateOrderRequestError, ConsentKey, EnrolmentError, EnteredClaimDetails,
    EnteredCredentials, EnteredRelay, LaunchError, LaunchViewSignIns, ListedServer, PendingConsent,
    RegistryError, RelayIdentity, RelayKind, RunPolicyChoice, ServerChangeError, ServerDetail,
    ServerRecord, ServerStatus, ServerStatusTracker, ServerUpdate, TunnelToken, SERVERS_DIR_NAME,
};
pub use live_bindings::server_consent_denier::ServerConsentDenier;
pub use live_bindings::server_consent_watcher::ServerConsentWatcher;
pub use live_bindings::server_launch_minter::ServerLaunchMinter;
pub use live_bindings::server_sign_in_code_minter::ServerSignInCodeMinter;
pub use live_bindings::server_unit::ServerUnit;
pub use ports::{NewRecord, RegistryChange, RelayClient, ServerRegistry};
pub use wildflowerhealthio_unit_runner::RunPolicy;
