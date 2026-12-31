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

The launcher reads two [HALO app
catalogs](https://simplifier.net/guide/halo/Home/HALO-Components/App-Catalog),
each a JSON array of apps at `GET [base]/apps`:

- **Wildflower's App Catalog**, `https://app-catalog.wildflowerhealth.io/`
  (`apps/app-catalog/`), the apps worth trying with any server;
- **the signed-in server's own**, `GET [FHIR base]/apps`, the apps that belong
  to that server and make no sense in a public catalog. A Wildflower server
  lists Server Docs alone.

HALO defines the path but no way to discover a catalog, so a server's is looked
for at HALO's own path under its FHIR base, with nothing advertised. A refusal
(any 4xx) means the server publishes none. Both catalogs are public: they are
read with no credentials.

The server's catalog is one committed file,
`wildflower-server-rust/catalog/apps.json`, served as it is. The server also
defines each listed app's OAuth client from the same entry on every boot, so
such an app is ready to launch with nobody adding it, and its client can be
neither registered over nor deleted.

## The launcher's home screen

On a Wildflower server the launcher keeps its home screen on the server as
[SMART App State](https://hl7.org/fhir/smart-app-launch/STU2.1/app-state.html):
one `Basic` with the code `https://launcher.wildflowerhealth.io|home-screen`
and the subject `<FHIR base>/Person/owner`, holding an ordered list of catalog
apps (a catalog and the app's `id` in it) and bookmarks (a name, an optional
subtitle and an `https` URL). Each change is one write over the version read
(`If-Match`), so a change made on another device first is never overwritten,
and what a newer launcher wrote there that an older one doesn't understand is
kept as it was. Any app holding a wildcard scope can read and write this
resource (#2039).

When the launcher finds no home screen on the server, it writes one: Wildflower
Health's apps in the public catalog copy it ships with, then Wildflower
Health's in the server's own catalog. Another publisher's app is added from
Browse apps. It does so whenever no home screen is found. It adds no
app to the server.

## Adding an app

An app's OAuth client exists because one of three things happened:

- **the Owner added the app** from the launcher, which registers its catalog
  entry's `preassignedCredentials` at `POST /authorization/register` (RFC 7591)
  with the entry's `id` as `software_id`. A tile whose app the server doesn't
  hold for its catalog entry asks to add it, with the same confirmation as
  Browse apps; removing the app deletes the client (RFC 7592);
- **the Owner approved it at its first sign-in**, which the consent card warns
  is a new app. This is how an app no catalog lists, a PR preview or a dev
  server signs in. Its tile, if a catalog lists it, still asks to add it;
- **the server defines it**: the apps of its own catalog, and the clients in
  [Seeding](../../apps/host/wildflower-server/authorization-server-rust/docs/Book/Assembly/Seeding%20Explanation.md).

A client's redirect URIs are absolute URLs, matched by exact equality at
`/authorize`. An app the server defines is held to the ones it lists; any other
app's new redirect goes to the Owner with a warning.

## Launching

A catalog app's tile launches through HALO's `$set-context`: the launcher
posts the app's catalog `id` as `appID`, the server mints a launch for the
client registered for that `id`, and the tab goes to the catalog entry's
`launchUrl` with `iss` (the FHIR base) and that `launch` added, nothing else.
The app's `/oauth/authorize` must present the `launch` within five minutes, as
that client, and it works once (see the authorization server's
[Jargon Explanation](../../slices/authorization/docs/Jargon%20Explanation.md)).
A refusal stays on the home screen with the server's outcome. A bookmark is a
plain link, with no launch and no credential.

A server whose SMART configuration advertises no `registration_endpoint`, or
whose CapabilityStatement lists no `set-context` operation, is told it needs an
update, and nothing is written to it. `apps-core-js` and `apps-react` in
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
