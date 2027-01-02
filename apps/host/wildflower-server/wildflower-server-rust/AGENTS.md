# AGENTS.md — apps/host/wildflower-server/wildflower-server-rust

The **Wildflower server**: the API the Tauri host runs, served only on the
tunnel, at `https://<domain>`. Part of the host app, `apps/host/`, in the
[`wildflower-server/`](../AGENTS.md) group beside the server slices' crates
only it composes. Rust-only, no `-core`.

## Package roles

- **`wildflower-server-rust`** — `set_up(config, host, observers)` opens the
  host's databases, sets up every server slice (the authorization server, FHIR R4, OHIF,
  request log, databases), gates them into one inner router, starts the
  tunnel and the reachability monitor, and binds no port;
  `WildflowerServer::serve(shutdown)` serves the tunnel listener until
  `shutdown` is cancelled. It derives the server's public origin from its domain once
  and hands it to fhir-r4-rust (HFS's `base_url`) and the
  tunnel front. The root fallback is here too (`http/root_fallback.rs`): a request
  no slice route claims goes to the FHIR API when `fhir-r4-rust`'s
  `is_fhir_r4_route` says it is FHIR's, and gets the unmatched-route `404`
  otherwise.
  - **The server's own app catalog** (`http/server_catalog.rs`) is
    `catalog/apps.json`, served as committed at `GET /apps` to anyone: the App
    Catalog and Server Docs, which the Owner may remove and add back. The
    authorization server's migration `0059` sets their clients up; a test in
    `tests/serve.rs` holds each client to its entry, so a changed entry needs a
    migration too.
  - **Retired tables** (`retired_tables.rs`): a slice's tables are dropped
    here once its crate is gone, continuing its migration namespace.
  - **One listener.** The **tunnel listener** is the server's only listener,
    so while the relay can't be reached nothing can reach the server, in
    development too. The tunnel has no route on the server and binds no
    port: its rathole client hands each visitor's stream over in process, on
    a channel `set_up` creates. At most 64 connections are open at once,
    handshaking or served (`tunnel_listener::Limits`; an upgraded connection,
    a WebSocket, leaves the count); a stream taken past that is closed before
    its handshake. One visitor address (an IPv4 address or an IPv6 `/64`,
    those with none sharing one) holds at most 16 of them; a connection
    past that is closed once its PROXY header is read. Each stream runs its opening
    handshake on a task of its own (`handshake_tunnel_connection`), at most
    32 at once, the rest waiting on the channel: its PROXY protocol v2
    header, when it opens with the whole signature, is read for the
    visitor's address, then its TLS is accepted, both under one 5 s timeout.
    A malformed or late header, a failed or late handshake, or an SNI naming
    another host closes the connection; a TLS-ALPN-01 validation handshake
    (ALPN `acme-tls/1`) is answered and closed. `TunnelListener::serve`
    serves HTTP/1 on the rest and closes a connection that sends no
    request head for 30 s (hyper's header read timeout); a request in flight
    has no deadline. The tunnel router adds the forwarded-request
    report, the tunnel front and, outermost so even a `421` is readable
    cross-origin, CORS. Inside the report, the authorization server's limit
    on starting authorization requests (on `/oauth/authorize`, `HEAD`
    included, `/oauth/device_authorization`, `/oauth/pair/start` and the
    limited page's `ask-to-widen` only) asks the
    `AuthorizationStartLimit` `set_up` hands it
    (`adapters/authorization_start_limit.rs`), so its `429` is reported: an
    allowance per visitor address (an IPv4 address or an IPv6 `/64`, from
    the PROXY header; a connection with none shares one) and one shared by
    all, spent before the request is parsed. A browser signed in as the
    Owner is never limited, and a request that didn't come through the
    tunnel listener (no `TunnelVisitor`) isn't either. The front answers
    `421` (unreported) unless every host the request names (each `Host`, and the request target's authority)
    is the server's domain, and drops every `Forwarded` and `X-Forwarded-*`
    header, so neither the layers inside nor HFS see a visitor-supplied one.
    Every request is served at the public origin, which every reader takes
    from config. The
    visitor's address rides the request as its `TunnelVisitor` connect info,
    which the forwarded-request report and the authorization start limit
    read. `WildflowerServer` holds the tunnel's
    daemon, so it dials for exactly as long as the server serves.
  - **The device certificate** (`adapters/acme_certificate.rs`) is
    the tunnel listener's certificate for the server's domain, from
    rustls-acme over TLS-ALPN-01, the CA reaching the device through the
    relay and the tunnel like any visitor. `set_up` starts it for the run and
    hands its resolver to the tunnel listener's `TunnelTlsAcceptor`, and
    `WildflowerServer` holds it like the tunnel daemon, ordering and
    renewing until it is dropped: a valid cached certificate is deployed, a missing or expired one
    is ordered at once, and it is renewed once a third of its lifetime is
    left. A failed order is retried by rustls-acme with backoff while the
    server keeps running; until a certificate is deployed, tunnel handshakes
    fail. Where it comes from is the host's
    `WildflowerServerConfig::device_certificate`, a `DeviceCertificateConfig`
    built from the server's record: its `certificate_authority` (Let's
    Encrypt's staging or production CA), ordered from at the directory the
    CA names (`CertificateAuthority::directory_url`), so the issuer a state
    or history reports is always the CA ordered from. Only the production
    CA's certificates are browser-trusted
    (`CertificateAuthority::is_browser_trusted`). Tests order from
    `CertificateAuthority::UnreachableForTests`, which only the
    `test-support` feature has: nothing answers at its directory, and
    `CertificateAuthority::LocalForTests`, a fake CA the tests run on
    loopback over plain HTTP. The order has no contact.
    The host's `RunningCertificateControl`
    (`WildflowerServer::certificate_control`) restarts a run's ordering, as
    rustls-acme has no "order now": `restart` takes a `CertificateOrderKind`,
    and the run drops its `AcmeState`, ending any order or backoff it waited
    on, and starts a fresh one from the same config, publishing on the same
    channel. `IfNeeded` (order if needed) keeps the cache, so a valid cached
    certificate is deployed again and anything else ordered at once; `Forced`
    first removes the server's cached certificate for its CA, its key with
    it, leaving the install's account. The tunnel listener serves from
    `SwappableAcmeResolver`, which each restart swaps to the new state's
    resolver, so after a forced order the server serves no certificate, and
    its run is `Ordering` with none held, until the new state deploys one.
    rustls-acme 0.15 can't revoke, so a replaced certificate stays valid
    until it expires. Either kind fails with
    `CertificateControlError::RunStopped` once the run has stopped. The CA's
    duplicate-certificate limit is
    `CertificateAuthority::duplicate_certificate_limit` (Let's Encrypt
    production: 5 per exact name per 7 days; none for staging), and
    `DuplicateCertificateLimit::from_deployments_in_window` estimates how
    much of it is used from the history's certificates from that CA in the
    window; the CA's own refusal is the authority.
    Keys are files: the certificate and its key in `certificate_dir`, the
    server's own, and the account key, one per CA, in `acme_account_dir`,
    shared by the install's servers. Starting the certificate makes both
    folders readable by this user only, and a folder that can't be created
    fails `set_up`.
  - **The certificate's state** (`domain/certificate_state.rs`) is a
    `CertificateState`: its status (`NotIssued`, `Ordering`,
    `NoRenewalNeeded`, `RenewalDue`, `Expired`, `OrderFailing`), its issuer,
    the certificate `held` (`IssuedCertificate`: validity and the SHA-256
    fingerprint of its leaf) and the last error (`CertificateOrderError`: an
    order's, rate limited, with when to retry, a challenge that didn't reach
    the device, the CA unreachable, or other; or `Cache`, the certificate or
    account cache unreadable or unwritable). Only an order's error with no
    valid certificate held makes a run `OrderFailing`: rustls-acme keeps
    ordering through a cache fault. A run keeps
    what it has observed of its certificate as an `ObservedCertificate`,
    built from rustls-acme's events and the certificate read from the cache
    entry rustls-acme last loaded or stored (`LastEntryCertCache`), derives
    its state from that, and publishes it on
    `ServerObservers::certificate_tx` at start, on each event, and when the
    certificate's renewal falls due or it expires, which it checks against
    the wall clock at least once a minute, since a suspended device's
    monotonic clock stops. A cache entry is read as
    rustls-acme reads it before deploying it (a PKCS #8 ECDSA key, then the
    chain), so an entry it refuses is never a certificate held, and one it
    refuses at start is dropped. `RenewalDue` is a third or less of the
    lifetime left, rustls-acme's renewal point. Any server
    without a run's state has what its cache says
    (`cached_certificate_state`): `NotIssued`, `NoRenewalNeeded`,
    `RenewalDue` or `Expired`, or `CacheUnreadable` with the error when the
    cache can't be read or holds an entry that isn't a certificate; never
    `Ordering` or `OrderFailing`. `Expired` is only ever the cache's, and
    renews when the server starts. In a run, a cache that can't be read is a
    `cache` error, as above.
  - **The certificate history** (`adapters/certificate_history.rs`) is
    `history.json` in the server's `certificate_dir`, a JSON array of
    `CertificateHistoryEntry` (`{deployedAt, issuer, fingerprint, notBefore,
    notAfter}`). A run appends each certificate it deploys unless the history
    records it already, replacing the file atomically;
    `read_certificate_history` reads it.
  - **`/health`** follows `draft-inadarei-api-health-check-06`
    (`wildflowerhealthio_shared_structures::health_check`): `application/health+json`,
    uncached, `200` for `pass`/`warn` and `503` for `fail`, with exactly two
    checks, a functional breakdown: `server` (a `wildflower.sqlite` pool
    connection answering `SELECT 1`) and `connectivity` (from the tunnel
    daemon's published `TunnelState`: `pass` while connected, `warn` while
    connecting or reconnecting, `fail` once the relay has refused its token or
    has no tunnel of its name). The overall status is the worst check's. Each
    check is in-process and bounded at 1 s. The route is public and unauthenticated, so the report
    carries only statuses: no output, observed values, errors or versions.
  - **Reachability** is the server's own: the reachability monitor GETs
    `https://<domain>/health`, out to the relay and back down the
    tunnel, 400 ms after start and every 400 ms until it answers, each bounded
    at 3 s, and publishes `ServerHealth` (`Unreachable { error }` while it
    doesn't, when the reason changes, then `Reachable(HealthReport)`) on the
    host's `ServerObservers::server_health_tx`. The first answer ends the
    probing: every app already reaches the server through the same relay, and
    the next run confirms reach again. The probe trusts only publicly trusted
    CAs, so it fails while no certificate is deployed, and against a staging
    certificate. `WildflowerServer` holds the monitor
    like the tunnel daemon, so it also stops when the server stops serving.
    The forwarded-request report logs the probes like any other forwarded
    request.
  - **Session cookies.** A browser on the server's own pages carries a
    cookie and no `Authorization`: the browser session's
    `__Host-browser_session`, whose value is the token `/oauth/sign-in`
    issued to the browser-session client, or the FHIR web UI's
    `__Host-hfs_session`, which names a UI session holding a bearer. The inner
    router, under both listeners, is wrapped in one cookie→bearer layer per
    cookie, the UI's outermost
    (`http/middleware/session_cookie_bearer.rs`'s
    `present_session_cookie_bearers`): a request from the server's origin with
    no `Authorization` gets a live session's bearer, `__Host-hfs_session`'s
    when it carries both, unless it sends `Wildflower-Session: browser`
    (the authorization server's `SESSION_HEADER` and
    `BROWSER_SESSION_HEADER_VALUE`), when it gets the browser
    session's bearer or none, never `__Host-hfs_session`'s; a browser session
    cookie it accepts has its use recorded with the authorization server
    (`standing_browser_session`, then `record_browser_session_cookie_use`,
    which moves the session's last-seen time at most once every five
    minutes); a browser session cookie whose token has expired or been
    revoked is skipped and cleared on the response; and a write carrying
    either cookie from any other origin gets `403`, which is also the Origin
    check on the pages' `POST /oauth/sign-out`. No route is singled out;
    the gates check the token's scopes and revocation. The Wildflower host
    app mints the one-time same-device sign-in codes through
    `WildflowerServer::same_device_sign_in_code_minter`, and waits for a
    consent it opened to settle through
    `WildflowerServer::pending_consent_watcher`, in-process.
  - Layout: `config.rs` at the crate root, the host's inputs
    (`WildflowerServerConfig` with its `DeviceCertificateConfig`, and
    `ServerObservers`); `domain/`
    `ServerHealth` and the reachability monitor with its `HealthProbe` port,
    `CertificateAuthority`, `CertificateState` with the
    `ObservedCertificate` a run derives it from, and
    `CertificateHistoryEntry`;
    `adapters/` ports implemented here (fhir-r4's
    `SoftwareIdLaunchMinter` from the authorization server, the authorization
    server's `AuthorizationStartGate` as the limit on starting
    authorization requests over kitchen-sink's `RateLimiter`, the monitor's
    `HealthProbe` over reqwest), the device certificate over rustls-acme
    with its state, and
    the certificate history file; `http/` the
    server's own middleware (CORS, the
    forwarded-request report, the tunnel front, the session cookies'
    bearer), the tunnel listener with its PROXY header reader and its TLS
    acceptor, the `/health` checks, the root fallback and the `404`; `live_bindings/` composition only: `set_up`, `WildflowerServer`
    and the database catalogue.
  - The `test-support` feature adds `WildflowerServer::tunnel_stream_tx`
    for `tests/serve.rs`, which hands the tunnel listener connections the way
    the tunnel does, over TLS with a self-signed certificate it puts in the
    certificate cache, and `CertificateAuthority::UnreachableForTests`, the
    CA every test that runs a server orders from. Only dev-dependencies
    enable it: the crate's own and `servers-rust`'s. The
    `serve_on_loopback` example, which needs it, hands a browser's connections on this
    machine over the same way ([Standalone Server How-To](./docs/Standalone%20Server%20How-To.md)).
  - `tests/scope_claims.rs` pins a seam between two slices this crate
    composes: the authorization server's bearer gate inserts the `ScopeClaims` databases'
    `Scoped<…>` capabilities read. It drives both real crates together, since
    each slice's own tests fabricate the extension.

## Layering

- **No `tauri` dependency**, so the crate compiles and tests without GTK, in the
  non-Tauri partition of `scripts/checks/rust.sh`.
- **The host hands in what it owns.** `WildflowerServerConfig` carries the values
  `apps/host/host-app` derives at build time (`tauri-shared-config.json`),
  from its platform paths (the server's folder, the FHIR SearchParameter
  bundle dir) or from the server's record (the tunnel's relay settings, the
  domain, the launcher and Authorization app URLs the host opens for it,
  which `/oauth/sign-in` may send a browser on to, and the
  `DeviceCertificateConfig` its
  `ServerRecord::device_certificate_config` builds: the CA, the server's
  certificate folder and the install's ACME account folder). The server reads none of the host's build-time
  configuration or platform paths itself.
- **The host watches the server through `ServerObservers`.** Host-owned
  senders: the server's `ServerHealth` through its public origin, published by
  the reachability monitor until it first answers, on a channel the host makes
  for each run; the tunnel's `TunnelState`, published by the tunnel daemon for
  as long as the server runs, on a channel the host makes for each run; the
  server's `CertificateState`, published by the device certificate for as
  long as the server runs, on a channel the host makes for each run; the
  authorization server's newest pending consent, published as the run starts and
  after each change to its pending consents, on a channel the host makes for
  each run. Each forwarded request (every request through the tunnel) goes
  to the request-log slice, reported by the forwarded-request layer as a
  `ForwardedRequest` record: the visitor's address (from its
  `TunnelVisitor`), the path reduced to its route, the status, and the
  `RequestCaller` or `RequestRefusal` the authorization server bearer gates
  stamped on the response. A full report channel drops the report; it never
  delays a response.
- **Background tasks die with the runtime.** Slices `tokio::spawn` long-lived
  tasks onto the runtime that runs `set_up`; cancelling `shutdown` stops the
  listeners, not those tasks (the tunnel's supervisor, the reachability
  monitor and the device certificate's ordering and renewal are the exception: they
  stop when `serve` returns, and the FHIR API's bulk-export worker runs inside
  `serve`, stopping with `shutdown`). The host runs
  each server as a unit on the unit runner, which gives each run a dedicated
  runtime and shuts it down when the run ends, which is what ends them.

## References

- [wildflower-server AGENTS.md](../AGENTS.md) — the group this crate sits in.
- [slices/AGENTS.md](../../../../slices/AGENTS.md) — slice layering rules this
  crate follows.
- [Server Runs Explanation](../../servers/docs/Server%20Runs%20Explanation.md)
  — how the host runs, restarts and watches each server, as a `ServerUnit`.
- [Origins Explanation](../../../../docs/Origins/Explanation.md) — the one
  listener, and the one origin every request is served at.
- [Shared Diesel Pool Explanation](../../../../docs/Persistence/Shared%20Diesel%20Pool%20Explanation.md)
  — the pool `set_up` builds and shares across the diesel-backed slices.
