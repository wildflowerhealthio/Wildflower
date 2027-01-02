# Apps Explanation

What an "app" is in Wildflower, where the launcher finds one, how it is
launched, and where a user's PHI can and can't go when they launch one.

## What an app is

An app is a thing the user launches from the home screen: an app of a HALO
[catalog](#catalogs), or a bookmark the Owner made. The server keeps no
registry of apps. It holds an OAuth client for each app it knows, and the
launcher keeps the home screen.

The home screen is the server's **launcher**, a web page (the hosted
`launcher-web` at <https://launcher.wildflowerhealth.io> unless the server's
record names another), never a page the server serves. The base opens it with
an EHR launch: the host mints a `launch` through the server's authorization
server and opens the server's launcher URL with `iss`, the server's FHIR base,
and that `launch` in its query (`launch_url` in `servers-rust`), in the in-app
browser, signed in as the Owner with a one-time code. The launcher then
launches apps over the network like any other caller (see
[Launching](#launching)).

An app's assets are served from its own origin, never the host's.
Wildflower's own are published on GitHub Pages by
`.github/workflows/deploy-github-pages.yml`, each on its own origin,
`https://<app>.wildflowerhealth.io/`, and launched from there, so a shipped app
updates when the site deploys rather than when the user installs a new desktop
build. Every app reaches the FHIR server at the server's public HTTPS origin
(`https://<domain>`), the only origin the server is served at, so a launch
needs the network even on-device.

The SMART apps this repository publishes (every app that mounts
`smart-app-react`'s `SmartAppRoot`) send nothing from the browser but their FHIR
traffic until the visitor answers a telemetry consent dialog, which comes before
anything else on the page. Only after a yes do they report to Sentry, each to
its own project: crash reports, which can carry data the app loaded, and
anonymized performance data, each behind its own switch. See the
[Telemetry Explanation](../../slices/telemetry/docs/Telemetry%20Explanation.md).

## Catalogs

Apps are added to a server from Wildflower's App Catalog,
<https://app-catalog.wildflowerhealth.io/> (`apps/app-catalog/`): a [HALO app
catalog](https://simplifier.net/guide/halo/Home/HALO-Components/App-Catalog), a
JSON array of apps at `GET /apps`, public and read with no credentials. The
launcher reads no public catalog: it shows the apps set up on the server, the
clients in its list (`GET /authorization/clients`) registered for a catalog
entry (`softwareId`) that name a launch page.

A server also publishes a catalog of its own at `GET <FHIR base>/apps`, in the
same shape and as public: the two apps that come with it, the App Catalog and
Server Docs. Both are set up once, when the server is new or first updated to a
version that has them. The Owner may remove either, and it stays removed until
its entry here is registered again. The file is
`wildflower-server-rust/catalog/apps.json`.

## The launcher's home screen

On a Wildflower server the launcher keeps its home screen on the server as
[SMART App State](https://hl7.org/fhir/smart-app-launch/STU2.1/app-state.html):
one `Basic` with the code `https://launcher.wildflowerhealth.io|home-screen`
and the subject `<FHIR base>/Person/owner`, holding an ordered list of apps
(each by its `softwareId` alone) and bookmarks (a name, an optional subtitle
and an `https` URL). An app's name, logo and launch page are read from the
server's list of clients; an app no longer set up is taken off the home screen
once that list has been read. Each change is one write over the version read
(`If-Match`), so a change made on another device first is never overwritten,
and what a newer launcher wrote there that an older one doesn't understand is
kept as it was, but for Settings' Reset home screen, which clears it with the
rest after saying so. Any app holding a wildcard scope can read and write this
resource (#2039).

When the launcher finds no home screen on the server, it writes one: the apps
the server's own catalog lists that are set up on it, in the catalog's order.
It does so whenever no home screen is found. It adds no app to the server.

## Adding an app

An app's OAuth client exists because one of three things happened:

- **the Owner added the app** from the App Catalog, signed in to the server.
  It registers its catalog entry's `preassignedCredentials` at
  `POST /authorization/register` (RFC 7591) with the entry's `id` as
  `software_id`, its launch page (`initiate_login_uri`) and its icon
  (`logo_uri`), which the server keeps and lists with the client as they were
  sent when the app was added: adding it again fills only those the client
  lacks. The launcher's Settings → Apps then offers to put it on the home
  screen; removing the app deletes the client (RFC 7592);
- **the Owner approved it at its first sign-in**, which the consent card warns
  is a new app. This is how an app no catalog lists, a PR preview or a dev
  server signs in. It names no `softwareId`, so the launcher shows no tile for
  it;
- **the server set it up itself**: the App Catalog and Server Docs, once, and
  at every start the clients in
  [Seeding](../../apps/host/wildflower-server/authorization-server-rust/docs/Book/Assembly/Seeding%20Explanation.md).

A client's redirect URIs are absolute URLs, matched by exact equality at
`/authorize`. A new one goes to the Owner with a warning, except for a client
whose registration the server defines, which is held to its own.

## Launching

An app's tile launches through HALO's `$set-context`: the launcher posts the
app's `softwareId` as `appID`, the server mints a launch for the client
registered for it, and the tab goes to the client's launch page with `iss` (the
FHIR base) and that `launch` added, nothing else.
Above its tiles, Home asks who apps are opened for: "No patient", which a tab
starts with, or one of the server's patients. The pick is kept for the browser
tab, and each launch sends it to `$set-context` as `patient`, a reference to
`Patient/<id>`, which binds the patient to the launch; it is never in the
app's launch URL. With "No patient" the launch names none, and the app
chooses its own.
The app's `/oauth/authorize` must present the `launch` within five minutes, as
that client, and it works once (see the authorization server's
[Jargon Explanation](../../slices/authorization/docs/Jargon%20Explanation.md)).
A refusal stays on the home screen with the server's outcome; one saying no
client is registered for the app reads the list of clients again and says the
app isn't set up any more. A bookmark is a plain link, with no launch and no
credential.

A server whose SMART configuration advertises no `registration_endpoint`, or
whose CapabilityStatement lists no `set-context` operation, is told it needs an
update, and nothing is shown of its apps or written to it. Apps are set up on a
server through its registration endpoint, by the App Catalog, so a server
without one can hold no app for the launcher to show. `apps-core-js` and `apps-react` in
`apps/launcher/` hold the details.

`$set-context` sits behind the **authorization server bearer gate** and is
scope-gated on the static `wildflower/launch` **umbrella** alone (a _known_
scope, granted explicitly: the `wildflower/*` wildcard does not cover it). What
the launched app may then do is bounded at its own `/oauth/authorize`: its
authorization code carries only what both its approval and the launching
browser's session allow.

A tile is a real link to the launcher's launch route (`/home/launch/{id}`): a
plain click launches in place, and a ctrl/cmd/shift or middle click opens the
new tab inside the click (so no popup blocker stops it) and launches into it on
this page's session. A tab the browser opens by itself from the link has no
session. The signed-in launcher's URLs don't name a server, so that tab lands on
the server picker.

### No launch sets a cookie

No launch plants a session for the app it opens: the server's only cookies,
the browser session's and the FHIR web UI's, are for its own pages. An app earns
its own bearer through its OAuth flow.

## See also

- [Origins Explanation](../Origins/Explanation.md) — the public origin a
  launch's `iss` names.
