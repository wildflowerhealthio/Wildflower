# AGENTS.md — apps/launcher

The **launcher**: the web app that manages a Wildflower server, published at
<https://launcher.wildflowerhealth.io/>, and the packages beside it that only
the launcher uses: the TypeScript halves of the server features it manages
(databases, the request log) and its apps. The app itself is
[`launcher-web`](./launcher-web/AGENTS.md).

Where a feature also has a server half, its Rust crate lives with the server
the host runs, in
[`apps/host/wildflower-server/`](../host/wildflower-server/AGENTS.md).

## Packages

- [`launcher-web`](./launcher-web/AGENTS.md) — the app, published at
  <https://launcher.wildflowerhealth.io/>: cross-origin to the server it signs in to, signing in by SMART
  redirect and holding its session (the server and its bearer) for every
  request. It boots only after the telemetry consent dialog is answered, and
  mounts the settings and route fragments of the packages it composes
  (`routes.config.ts`).
- [`apps-core-js`](./apps-core-js) and [`apps-react`](./apps-react) — the
  launcher's apps: the HALO catalogs it offers them from, adding and removing
  one at the server, the Owner's home screen as the server keeps it, and
  launching.
  - **Catalogs** (`catalogs/`): `readLauncherCatalogs` reads Wildflower's App
    Catalog, then the signed-in server's own (`readServerCatalog`), looked for
    at `GET [FHIR base]/apps`; a server that refuses it (4xx) publishes none,
    and adds no section to Browse apps. `readCatalog` reads one
    `CatalogSource` (its base URL and, if it has one, the
    undecoded copy of it this build carries) at `GET [base]apps`
    over `catalogTransport`, a CORS simple request: a `fetch` with no
    credentials and no headers at all, so never the session's bearer nor the
    `traceparent` and `b3` headers `HttpClient` propagates by default
    (`withTracerPropagation(false)`), either of which would send a preflight
    GitHub Pages refuses. It is shared by every catalog because HALO's
    `GET /apps` is public. A catalog that cannot be fetched or decoded gives
    its bundled copy, decoded only then, or reads as unreadable when it has none
    or the copy does not decode. `WILDFLOWER_CATALOG_SOURCE` is Wildflower's
    App Catalog; the build inlines
    `apps/app-catalog/app-catalog-web/public/apps.json`, imported by path, as
    committed when the launcher was built.
  - **Adding and removing** (`catalog-app-registration/`), at the
    authorization server's client registration endpoint over the session's
    transport with its bearer: `requestedRegistrationOf` is the RFC 7591
    metadata an entry's `preassignedCredentials` ask for (`software_id` its
    catalog `id`), or that the entry asks for none in advance or can't be sent;
    `readCatalogAppStanding` answers where the app stands
    (`CatalogAppStanding`), read by `GET /authorization/register/{clientId}`
    (`readStoredClient`, the one place that decides it): an app whose client
    the server says it keeps (`wildflower_kept`) comes with the server, ready
    to open with nothing to add or remove.
    `addCatalogApp`
    and `removeCatalogApp` take the metadata a standing carries and answer
    where it then stands. `whatAddingTrustsOf` reads, from that same
    metadata, what Add's confirmation shows. An app whose scopes lack `launch`
    starts from its own app and is not read. The registration calls use the
    fixed path `/authorization/register` on the session's server, not the
    advertised URL: the transport sends the bearer only with server-relative
    requests. The endpoint's `HttpApi`
    (`http-api-definition/client-registration.ts`) is defined here, under no
    drift test; it belongs in `authorization-core`, under that package's
    drift test.
  - **The home screen** (`home-screen/`) is one `Basic` the launcher owns on
    the signed-in server, kept as SMART App State: `code`
    `https://launcher.wildflowerhealth.io|home-screen` (the published
    origin, so a preview and production share it), `subject` the absolute
    `<FHIR base>/Person/owner`, and the home screen as versioned JSON in one
    extension's `valueString` (`home-screen-payload.ts`): an ordered list of
    catalog apps (catalog base URL, catalog `id`, and a last-known `name`
    shown only once no catalog lists the app) and bookmarks (minted id,
    name, optional subtitle, `https` URL). Other launchers, newer ones
    among them, write the same resource, so: at this build's version each
    entry is read on its own, and an entry or property it doesn't understand
    is kept and written back in place; a later version is read-only;
    only text that is no home screen at all is damaged, and only that may be
    replaced (`startNewHomeScreen`, after a confirmation); a write changes
    only the home screen's `valueString` and sends every other field and
    extension back as read (`rewriteHomeScreenResource`). An entry's key is
    its catalog and `id` together, or a bookmark's id (`entryKeyOf`).
    `readHomeScreen` searches by code and subject and uses the lowest id
    should there be several; `saveHomeScreen` writes over the version read
    (`PUT /Basic/{id}` with `If-Match` built from `meta.versionId`, since the
    `ETag` header can't be read cross-origin), or creates the first with
    `If-None-Exist`, failing with `HomeScreenChangedElsewhere` on a `412` or
    when a create finds one; a write whose answer holds no stored resource
    reads the home screen again. `setUpHomeScreen` is the first run, whenever
    no home screen is found: it creates the default home screen, Wildflower
    Health's launchable apps in the bundled copy
    (`AppCatalog.WILDFLOWER_HEALTH_PUBLISHER_ID`), then those in the server's
    own catalog, and adds no app to the server; the public catalog is not read
    live for it. Any app holding a
    wildcard scope can read and write this resource (#2039).
  - **Launching** (`launch/`): `launchCatalogApp` posts HALO's `$set-context`
    with the app's catalog `id` as `appID` and answers its `launchUrl` with
    `iss` (the signed-in FHIR base, `SignedInFhirBase`, which the composing app
    provides) and the minted `launch` added, nothing else.
  - **What the server serves** (`server-support.ts`): `readServerSupport`
    reads the SMART configuration's `registration_endpoint` and the
    CapabilityStatement's `set-context` operation; a server advertising
    both has what the launcher needs. Read once a page
    (`apps-react`'s `server-support-query.ts`); a yes is remembered in the
    tab's `sessionStorage` for that FHIR base, a no is asked again on the
    next load. A call that fails later is only that call's failure.
  - `apps-react` is the home screen and the `/settings/apps` pages. The
    home screen (`routes/_auth/home/`) shows the stored home screen's tiles
    in its order as soon as it is read, without waiting on what the server
    advertises; only the first run waits on that. A server that doesn't
    advertise what the launcher needs gets one state saying it needs an
    update, the same on Settings → Apps and Browse apps, and nothing is
    read of its apps or written. A first run (`home-screen/first-run.ts`,
    wherever it starts) says "Setting up your home screen…"; a tile whose
    app the server doesn't hold asks to add it. One rule,
    `homeScreenCanBeChanged`, decides whether any page offers to change the
    home screen: one a newer launcher saved shows only that, with a quiet
    "Check for a newer version"; a damaged one offers Start a new home
    screen, which asks first. A catalog app's tile takes its name, icon and
    short description (cut at two lines) from the catalog and opens at once
    (`-launch.ts`, here or in a new tab, or through `/home/launch/$id` keyed
    by the entry's key); once its app is known not to be added, a tap asks
    to add it with Add's confirmation; an app no catalog lists offers Remove.
    A bookmark is a plain link. A refused launch shows the outcome's text
    under a plain sentence and goes nowhere; the problem is kept in the
    page's memory, the URL carrying only the entry's key, so no link can put
    words on Home. Every change to the home screen on a page goes through
    one queue (`home-screen/home-screen-changes.ts`), each over the one
    before; a change from Browse or Settings with no home screen yet sets
    one up first; a failed write reads the home screen again; a change made
    elsewhere first is re-read and the Owner told. Arranging and Settings say
    how many entries from a newer launcher are hidden. Settings → Apps lists
    the home screen's entries under Browse apps; its "+" adds a bookmark, and
    a bookmark's page edits or removes it, focus then going to the list's
    heading. Removing a tile in edit mode is announced in a live region of
    its own (dnd-kit's takes only drag announcements); Dismiss on a launch
    notice puts focus back on its tile. Browse apps
    (`/settings/apps/browse`) lists each catalog's apps with search, at most
    `MOST_APPS_SHOWN_PER_CATALOG` of a catalog at once; each row reads where
    its entry stands (keyed by the catalog's base URL and the whole entry,
    shared with the home screen's tiles, `catalog-apps/`) and offers Add,
    which also puts the app on the home screen, Remove, which also takes it
    off, or Add to home screen for an added app the home screen doesn't show,
    the only one offered for an app that comes with the server;
    one change at a time, each button named with the app. Add asks first,
    showing what it trusts the app with (`AddAppDialog`, from the metadata it
    sends, never the catalog's prose). A refusal shows on the row as an
    alert, the server's `error_description` beneath. Browsing loads each
    app's icon from the host the catalog names, which sees the reader's IP
    address; icons are sent no referrer. The launcher's walkthrough
    (`-home-walkthrough.ts`) points at the controls carrying
    `walkthroughAnchor` and at the tiles of the Synthetic Data Loader,
    Importer, Medications and Plots by their catalog ids (`appTileAnchor`),
    each on the home screen a first run writes.
- `databases/` — `databases-core-js`, the `/databases` `HttpApi` and client,
  and `databases-react`, the `/settings/databases` screen.
- `request-log/` — `request-log-core-js`, the `/requests` `HttpApi` and client,
  and `request-log-react`, the `/settings/requests` activity page.

## Rules

- **The app composes; the packages beside it own the features.** `launcher-web`
  imports the packages here; none of them imports the app. Within a group a
  `-react` package depends on its `-core-js`, never the reverse.
- **A group is the slice it came from.** Packages that came from one slice sit
  in a folder named for it (`databases/`, `request-log/`), carrying that slice's AGENTS.md and docs; a lone package sits
  directly here.
- **A server-wire change edits both folders.** The OpenAPI snapshot each
  `-core-js` drift test reads is committed beside
  its Rust crate in `apps/host/wildflower-server/`; see that folder's
  AGENTS.md for regenerating one.

## References

- [apps/AGENTS.md](../AGENTS.md) — the rules every app follows
- [apps/host/wildflower-server/AGENTS.md](../host/wildflower-server/AGENTS.md)
  — the Rust halves of the features here
- [Architecture / slice layering](../../slices/AGENTS.md)
