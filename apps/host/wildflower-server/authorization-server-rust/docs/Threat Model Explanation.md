# Threat Model Explanation

What the authorization server protects and how each credential can be
attacked. The general model is the
[Threat Model Explanation](../../../../../docs/Security/Threat%20Model%20Explanation.md).
Every term here is defined in the
[Jargon Explanation](../../../../../slices/authorization/docs/Jargon%20Explanation.md),
which this doc assumes rather than repeats.

## Credentials, in order of power

| Credential                          | Who holds it                                    | Lifetime                        | Power                                                                         |
| ----------------------------------- | ----------------------------------------------- | ------------------------------- | ----------------------------------------------------------------------------- |
| The signing key                     | `wildflower.sqlite`, plaintext                  | Forever; never rotated          | Mint any token for this origin.                                               |
| Same-device sign-in code            | The host app, in a URL, briefly                 | 60 s, single use                | Becomes a same-device session.                                                |
| Same-device browser session         | `__Host-browser_session` on the Owner's browser | 8 h                             | `OWNER_SCOPES`: all records, all approvals, all client management.            |
| Launcher / Authorization app bearer | Page memory                                     | 15 min, refreshed under a `sid` | Owner-equivalent for data and approvals, less what its browser session lacks. |
| Paired browser session              | A paired browser                                | 24 h                            | Exactly the scopes the Owner ticked, all of `OWNER_SCOPES` unless unticked.   |
| A SMART app's access token          | The app                                         | 15 min                          | The granted resource scopes its browser session holds, on this origin only.   |
| A refresh token                     | The app, if granted `offline_access`            | App's policy, ≤ 365 d, rotating | New access tokens for the same grant.                                         |
| An authorization code               | The redirect                                    | 60 s, single use                | One token exchange, with the PKCE verifier.                                   |
| A pairing or request id             | The requesting page                             | 5 min                           | Polls one request's state.                                                    |

## What the server enforces

- **One verifier behind every gate.** Signature, `iss` = `aud` = the server's
  origin, `exp`, the `jti` denylist, the subject's revocation epoch and the
  session's `sid`. The `/authorization` session gate, the bearer gate in front
  of the other slices and HFS's in-process verifier all run it
  ([Origins Explanation](../../../../../docs/Origins/Explanation.md#iss-and-aud-are-the-servers-origin)).
- **Scope checks that cannot be forgotten.** A handler reaches data only
  through a capability whose construction is the check
  ([Scope-Gated Endpoints Explanation](../../../../../docs/Authorization/Scope-Gated%20Endpoints%20Explanation.md)).
- **Approvals delegate nothing the approver lacks.** Code-flow consent is
  clamped to the request; device and pairing consent are expandable only up
  to the client's registration or `OWNER_SCOPES`; every approval needs the
  approval scopes, and a client trusted on first use needs an explicit
  acknowledgment plus `Client.c` and `Client.u`.
- **Registering a client takes a `wildflower/Client.*` scope.** The
  registration endpoint (`/authorization/register`, RFC 7591 and 7592) is no
  open registration: it takes `wildflower/Client.c` to register,
  `wildflower/Client.r` to read and `wildflower/Client.d` to delete. That
  bearer stands in for RFC 7591's initial access token and RFC 7592's
  registration access token, so no per-client token is issued. Who holds
  those scopes: the Owner's browser sessions, and every client whose token
  covers them, which today means the Launcher, the Wildflower Server API
  Console (seeded with `wildflower/*.cruds`), and any client the Owner
  approved on first use with that wildcard. The Assistant and the host app
  cannot register or delete. The Wildflower Authorization app holds
  `wildflower/Client.r`, `.u` and `.d` (`AUTHORIZATION_APP_SCOPES` in
  `src/domain/host_ensured_client.rs`): it can delete a client and cannot
  register one. Every other holder of `.d` named here also holds `.c`, so
  any of them can delete a client and register the same `client_id` with its
  own redirect URI and scopes: later requests under that id carry the app's
  trusted name with no "new app" warning.
- **What a registration gives.** It creates a public client trusted on
  first use, with no secret. Its `redirect_uris` and `allowed_scopes` spare
  the Owner the "new app" warning on a code request inside them. Its
  `allowed_scopes`, if its grant types include the device code, also make
  the device flow available to it for any scope they cover, and are what
  the device consent card offers, ticked, and caps
  an approval at: the registrant chooses what a device card for that client
  proposes. Every request still needs the Owner's approval, or a standing
  grant the Owner approved, and an approval still delegates nothing the
  approver lacks. A registration cannot change a stored one: metadata
  outside it is refused, and metadata within it fills only an empty
  `software_id`, `initiate_login_uri` or `logo_uri` and a name still equal to
  the `client_id`. The registrant also chooses where a launcher sends the
  browser to launch the app, and its icon. That page gets the server's address
  and a `launch` value, never a token: only the client's own
  `/oauth/authorize` can spend the launch, and its code goes only to a
  registered redirect. It cannot write
  over or delete a server-defined client or one the host ensures, and no
  caller can delete its own client through this endpoint. A `software_id` is held by one client at most:
  a registration that would give a client one another client holds is refused.
- **A `client_id` has one shape wherever a client is created.** The
  registration endpoint and trust on first use at `/oauth/authorize` hold a
  `client_id` that names no client to the same rule: not blank, at most 255
  characters, no control character (Unicode Cc) and none of the twelve
  bidirectional formatting characters, and not `.` or `..`. So each client
  they create can be disabled, read and deleted by its id, and its id can't
  reorder itself on the consent card. It can still look like another
  client's: other invisible format characters (such as U+200B), leading or
  trailing whitespace, and a different Unicode normalisation of the same
  letters all pass. A request under any other id that names no client
  renders a local error page and reaches nobody.
- **No `wildflower/Client.*` scope removes the Owner's way in.** The host
  app's client and the browser-session client are server-defined; the
  Launcher's and the Authorization app's are ensured by the host. All four
  are essential. For the Launcher's and the Authorization app's:
  - a holder of `wildflower/Client.c` can't register over either (`403
    HostEnsuredClient`), whether or not a row holds it;
  - a holder of `wildflower/Client.d` can't delete either (the same `403`),
    with or without a row;
  - a holder of `wildflower/Client.u` can't disable either (`409
    EssentialClient`), and can change either's refresh policy, which no boot
    resets;
  - an Owner's approval of a request outside either's registration (a
    preview's redirect, a phishing page under the trusted name) widens it
    until the server next starts or its apps are reset.

  Every boot, and every reset of the server's apps (below), sets each
  registration to exactly what the host's
  configuration and the build define: the folder of the configured page as
  the one redirect, the app's own scopes and grant types. It drops what an
  approval added and the redirect of a page configured before, enables a
  disabled row, and inserts a missing one, so the device running the host
  app sets both apps by configuring them. When a build's constants ask for
  more scopes, that boot widens the row with no Owner approval, by design:
  these apps are the server's own. A standing grant for a dropped redirect
  stays but brings nothing back: a request to an unregistered redirect
  always goes to the Owner with the warning. Only direct access to
  `wildflower.sqlite` removes or disables one, until the next boot.

- **What a launch minted by `$set-context` gives.** The FHIR server's
  `$set-context` mints a SMART launch for the one client registered under a
  `software_id`. It takes `wildflower/launch`, which no wildcard covers:
  holders are the Owner's browser sessions, the Launcher, Server Docs, and any client the Owner granted it. A launch binds the
  client and, when the caller names one, a patient, and nothing else: no
  scopes, no approval. It is consumed once, by that client's
  `/oauth/authorize`, within five minutes, and the request it starts still
  needs the Owner's approval or a standing grant. A disabled client gets no
  launch.
- **Binding a patient at launch grants nothing by itself.** `$set-context`
  takes a reference to a `Patient` on this server and binds its bare id; it
  doesn't check that the patient exists or that the caller can read them.
  Naming a patient gains no reach beyond what the app's grant already gives:
  an approval must name that patient, and the token carries that patient and
  no other. A request for a `patient/` scope skips the Owner only when the
  grant's patient limit already admits that patient; otherwise the consent
  card names them, and the Owner approves them or not. So a caller holding
  `wildflower/launch`, the app itself included, can open the app on any
  patient in its limit without a prompt, and on nobody else. A request with
  no `patient/` scope isn't held to the limit: it carries the launch's
  patient as context only, and its `user/` or `system/` scopes reach every
  patient anyway. A patient who doesn't exist leaves the token's `patient/`
  scopes reaching nobody until a `Patient` with that id is stored.
- **The App Catalog can add and remove apps.** Migration `0059` sets up its
  client with `wildflower/Client.crd`, trusted on first use, and its first
  sign-in still needs the Owner's approval. Once approved it holds what every
  bullet above says of `wildflower/Client.c` and `.d`, and nothing else: no
  health data, no `wildflower/Client.u`. Its sign-in ends with the browser
  session, or after two hours unused.
- **Deleting a client ends everything it holds**: its grants, its
  authorization codes, its code, device and session-widening requests in
  any state, the launch contexts bound to it, its refresh-token families
  (expired), its row, and, through its
  revocation epoch moved to now before and again after the write, its live
  access tokens. A client registered again under the same id inherits none
  of it, the Owner's disable included: `wildflower/Client.c` and `.d`
  together undo a disable, which on its own takes `wildflower/Client.u`.
- **A reset is every revoke at once.** `POST /authorization/resets` starts
  the server's access over at one of two depths
  ([Access Reset](./Book/Domain/Access%20Reset%20Explanation.md)). Either
  deletes every grant, pending request, code and launch, ends every access
  token and refresh-token family issued to a client, and revokes every
  browser session but the caller's; the deeper one also deletes every client
  the server doesn't keep and sets the Launcher's and the Authorization
  app's back to their definitions. It takes `wildflower/Grant.d`,
  `wildflower/Token.d`, `wildflower/BrowserSession.d` and
  `wildflower/Client.d` together (`access_resetter_scopes` in
  `src/domain/capabilities/access/resets.rs`). Who holds all four: the
  Owner's browser sessions, every client whose token covers
  `wildflower/*.d`, and the Authorization app, whose own scopes name them.
  The App Catalog, with `wildflower/Client.crd` alone, does not. A reset
  keeps the caller's browser session with what it holds, the server-defined
  and host-ensured clients, the signing keys and the records, so it never
  removes the Owner's way in. Unlike the registration endpoint's delete, the deeper
  reset deletes the caller's own client when the server doesn't keep it.
  One token can outlive the deeper reset, accepted: the epochs move before
  the write and again after it, every client's attempted; if a move in the
  second round fails for an app the write removed, the reset answers an
  error and no retry moves that epoch again, since no row names the app. An
  access token issued to it between the first round and the write then
  works until it expires, at most 15 minutes, unless it was minted under a
  browser session the reset revoked (`AccessResetter::reset` in
  `src/domain/capabilities/access/resets.rs`).
- **A deleted `client_id` can still ask at `/oauth/authorize`.** RFC 7592
  §2.3 has a delete keep the id from being used there; under trust on first
  use, an id with no row reaches the Owner as a new app's request, and gets
  nothing without their approval. `/oauth/token` refuses it as an unknown
  client.
- **A grant's patient limit bounds `patient/` scopes, and nothing else.** A
  standing grant holds one set of scopes and who its `patient/` scopes may
  reach, anyone or a set of patients
  ([Grant](./Book/Domain/Grant%20Explanation.md)). A request for such a scope
  skips the Owner only when its launch names a patient in the limit, and its
  token carries that patient and no other; the FHIR server is what confines
  the scope to them, but for the records that name no patient (under "The FHIR
  server's own authorization"). A `user/` or `system/` scope reaches every patient
  whatever the limit says, so a request for only those isn't held to it.
  When a launch's request reaches the consent card, the card is told whom
  the launch names, and an approval naming anybody else is refused. An
  approval only ever adds. In the code flow, one that would give a patient
  more than it names is refused until the Owner acknowledges it; the
  acknowledgement is a yes, not tied to the list the card showed, so a second
  approval for the same app between the card loading and the tick can add to
  what it covers. A device approval takes none, since nothing is issued on a
  device grant without another approval.
- **Codes carry no more than the browser's session.** An authorization code
  holds its approval's resource scopes narrowed to what the session of the
  browser that made the request holds, and `wildflower/launch` only if that
  session holds it, whoever approved, fast path included
  ([Jargon Explanation](../../../../../slices/authorization/docs/Jargon%20Explanation.md#browser-session)).
  A request asking for more stops at that browser's limited page: nothing is
  issued and the Owner isn't asked until it presses Continue, and only the
  session that made the request can read, continue or cancel it. Once a
  session has pressed Continue for an app, its later requests for that app
  skip the page, unless they carry `prompt=consent`; the bound on the code
  still applies.
- **A session grows only by the Owner's approval.** From the limited page a
  browser can ask the Owner to widen its session by exactly what it lacks of
  the request; the Owner may only untick, can grant no more than they hold,
  and the session keeps its `sid` and expiry. Only that session can poll for
  the answer, and its wider token replaces the narrower one, which is
  revoked thirty seconds later. Filing a widening spends from the
  authorization start limit; asking again while one waits files nothing.
- **Codes and refresh tokens resist theft.** PKCE S256 only, constant-time
  compares, codes bound to client and redirect; refresh families rotate and a
  replay revokes the family; only hashes are stored.
- **The cookie is a bearer only from the server's own pages.** A write with
  the cookie needs the server's `Origin`; CORS never allows credentials; the
  cookie is `__Host-`, `Secure`, `HttpOnly`, `SameSite=Lax`. Its value is the
  session's token, so revoking the session or the `jti` ends it.
- **Untrusted redirects never receive errors.** While a client is `new` or
  `changed`, every failure renders locally.
- **Every authorization response names the server** as `iss`, its origin
  (RFC 9207), so a client can refuse a response from any other server.
- **Consent pages are locked down.** `default-src 'none'`,
  `frame-ancestors 'none'`, no referrer leakage, cache suppressed.
- **Authorization starts are rate-limited**, browser pairings included, per
  visitor address and globally, deferred for a browser that can decide its own
  requests
  (`wildflower-server-rust`'s `authorization_start_limit.rs`).
- **Rows expire and are swept** ([Retention](./Book/Domain/Retention%20Explanation.md)).

## What the server relies on others for

- **The Owner's judgement.** Trust on first use means any page can present a
  known `client_id` with its own redirect; the prompt's redirect origin and
  acknowledgment checkbox are the mitigation.
- **The device's TLS.** The cookie's `Secure` and `__Host-` prefix, and the
  sign-in code travelling in a URL, assume the origin is only ever reached
  over the device-terminated TLS the tunnel provides.
- **The FHIR server's own authorization.** HFS checks the token again, and
  it is what confines a `patient/` scope to the patient the token names. The
  exception is a `Medication`, `Practitioner` or `Organization`, which names
  no patient: a `patient/` scope that reads the type reads any one of them by
  id, whichever patient's record refers to it, and can't list them. A
  `patient/` scope whose token names none reaches nothing, so an approval of
  one must name a patient. Both the consent card and the device page's card
  ask for one.
- **The host app.** It mints sign-in codes in process; whoever can run code
  in that process is the Owner.

## Threats

| Threat                                     | Outcome                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Read of `wildflower.sqlite`                | The signing key: unlimited Owner-equivalent tokens until the key is replaced. Any token with `wildflower/*.r` can download the file over `/databases`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Stolen Owner cookie                        | 8 hours as the Owner from any origin that can send it: only the server's pages can, but an XSS on them or a browser compromise can. Revoke the session.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Stolen launcher bearer                     | 15 minutes Owner-equivalent; the launcher keeps it in memory only ([Auth Token Storage Explanation](../../../../../slices/authorization/docs/Auth%20Token%20Storage%20Explanation.md)).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Sign-in code seen in transit or history    | 60-second window, spent on first use; the first presenter wins.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Phishing with a trusted `client_id`        | A `changed` prompt under a trusted name; the Owner must acknowledge the redirect. Under the Launcher's or the Authorization app's name, an approved redirect lasts until the server next starts or its apps are reset.                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Disabled client keeps calling              | Its live access tokens work until they expire (up to 15 min); the verifier does not consult the client row. Refresh and new grants are refused.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Revoke one grant, lose another             | Revocation is per client: it bumps the client's epoch and expires all its refresh families.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Stolen launcher bearer registers a client  | Within its 15 minutes, a `client_id` no row holds can be registered with the attacker's redirect and scopes, so a later code request under that id shows the Owner no "new app" warning, and a device card for it offers those scopes ticked; the prompt still shows the redirect's origin and still needs the Owner's approval. A `client_id` already registered can't be changed, but every holder of `wildflower/Client.d` can also delete it (see the next row), so the registration scope reaches any client but a server-defined one, one the host ensures, or the caller's own.                                                                                           |
| Stolen launcher bearer deletes a client    | Within its 15 minutes, any client but a server-defined one, one the host ensures (the Launcher's, the Authorization app's) or the caller's own can be deleted, signing that app out everywhere and forgetting any disable the Owner had set. The same bearer can then register the same `client_id` with its own redirect URI and scopes: later requests under that id carry the app's trusted name with no "new app" warning, and only the prompt's redirect origin shows the change.                                                                                                                                                                                           |
| Stolen launcher bearer locks the Owner out | It can't delete, register over or disable the Launcher's, the Authorization app's, the host app's or the browser-session client (`403` or `409`). It can revoke grants, sign browsers out and reset the server's access, which does all of that at once and, at the deeper reset, removes every app the server doesn't keep; the Owner signs in again from the host app on their device. A row removed or disabled by hand is back at the next boot.                                                                                                                                                                                                                             |
| Stolen Authorization app bearer            | Within its 15 minutes, and within what its browser session holds: it can read and revoke grants, sign browsers and apps out, change a client's refresh policy or disable one that isn't essential, delete any client but a server-defined one, one the host ensures or its own, and reset the server's access at either depth. It reads no health data and can't register a client, so it can't put its own registration under a deleted `client_id`. A grant approved before the app asked for `wildflower/Client.d` doesn't cover it: the next sign-in shows the Owner the consent card for the wider scope, and a token without all four delete scopes gets `403` at a reset. |
| Registrant takes a `software_id` first     | Any holder of `wildflower/Client.c` can register a client of its own under a `software_id` no client holds yet, such as a catalog app not yet added. `$set-context` for that app then launches the registrant's client, and the app's own registration is refused until that client is deleted. The launch still reaches the Owner's approval, which shows the registrant's redirect origin.                                                                                                                                                                                                                                                                                     |
| Pairing spam                               | `/oauth/pair/start` shares the authorization start limit; within it, each pairing notifies the Owner.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Request-id guessing on the wait page       | The status poll and the limited page answer only the request's own session; the code still needs the PKCE verifier.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Widening-id guessing                       | The widening's poll answers only the session it widens; the Owner's card needs `wildflower/AuthorizationRequest.r`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Store read failure                         | Verification fails closed (500), never open.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

## Not in scope here

- The relay and the visitor's address: [Relay Explanation](../../../../../docs/Relay/Explanation.md).
- Where the database file sits and who can read it on the device:
  [Host Threat Model](../../../host-app/Threat%20Model%20Explanation.md).
- `__Host-hfs_session`, the FHIR web UI's own cookie, is helios-ui's; the host
  only turns it into a bearer from the server's origin.
