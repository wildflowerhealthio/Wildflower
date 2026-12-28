# AGENTS.md — apps/launcher

The **launcher**: the web app that manages a Wildflower server, published at
<https://launcher.wildflowerhealth.io/>, and the packages beside it that only
the launcher uses: the TypeScript halves of the server features it manages
(databases, the request log, the app registry). The app itself is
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
  TypeScript half of the app registry, whose server half is
  [`apps-rust`](../host/wildflower-server/apps-rust/AGENTS.md). `apps-core-js` is the
  registry's `HttpApi` definition and clients, held to
  `apps/host/wildflower-server/apps-rust/openapi/apps.openapi.json` by its drift test.
  Its root export reads the HALO app catalogs the launcher offers apps
  from (`catalogs/`): `readCatalogs` takes the list of catalogs as a value,
  each a `CatalogSource` (its base URL and, if it has one, the undecoded
  copy of it this build carries), and reads each `GET [base]apps` over
  `catalogTransport`, a CORS simple request: a `fetch` with no credentials
  and no headers at all, so never the session's bearer nor the `traceparent`
  and `b3` headers `HttpClient` propagates by default (`withTracerPropagation(false)`),
  either of which would send a preflight GitHub Pages refuses. It is shared
  by every catalog because HALO's `GET /apps` is public. A catalog that cannot be fetched or decoded gives its bundled
  copy, decoded only then, or reads as unreadable when it has none or the
  copy does not decode, while the others are read as usual.
  `WILDFLOWER_CATALOG_SOURCE` is Wildflower's App Catalog; the build inlines
  `apps/app-catalog/app-catalog-web/public/apps.json`, imported by path, as
  committed when the launcher was built.
  It also adds and removes a catalog app at the authorization server's client
  registration endpoint (`catalog-app-registration/`), over the session's
  transport with its bearer: `requestedRegistrationOf` is the RFC 7591
  metadata an entry's `preassignedCredentials` ask for (`software_id` its
  catalog `id`), or that the entry asks for none in advance (no
  credentials) or can't be sent (no redirect URI, or a client id of `.` or
  `..`); `readCatalogAppStanding` answers where the app stands
  (`CatalogAppStanding`), and `addCatalogApp` and `removeCatalogApp` take the
  metadata a standing carries and answer where it then stands.
  `whatAddingTrustsOf` reads, from that same metadata, what Add's
  confirmation shows: the hosts the app returns the Owner to, the host it
  starts from when it is none of them, and its scopes in words
  (`app-catalog-core-js`'s `scopePhraseOf`). Until the home screen is
  kept on the server, its clients are the only record of what is added: an
  app is added when a client holds its client id, registered for its catalog
  `id` or for none, read by `GET /authorization/register/{clientId}` because
  `GET /authorization/clients` carries no `software_id` (`readStoredClient`,
  the one place that decides it). An app whose scopes lack `launch` starts
  from its own app and is not read. The endpoint's
  `HttpApi` (`http-api-definition/client-registration.ts`,
  `ClientRegistrationHttpApiClient`) is defined here, under no drift test,
  until the authorization server's committed OpenAPI snapshot holds the
  routes; it then belongs in `authorization-core`.
  `apps-react` is the homescreen and the `/settings/apps` pages, among them
  `/settings/apps/browse` (`browse.tsx`, reached from Settings → Apps'
  Browse apps row): the apps of each catalog, searched with
  `app-catalog-core-js`'s `search`, at most `MOST_APPS_SHOWN_PER_CATALOG`
  of a catalog at once, each row's name linking to the app's `helpUrl`. It says
  whether each list is the current one or the one that came with this
  version of the launcher, and names each catalog by host and path when it
  shows more than one. Each row reads where its catalog entry stands (keyed by
  the catalog's base URL and the entry's id) and offers Add or Remove by it
  (`-catalog-app-changes.ts`, `-catalog-app-notes.ts`), one change at a
  time, each button named with the app for a screen reader; a read counts as
  current for ten seconds and is redone when the window regains focus, and a
  change cancels a read in flight. Add asks first, showing what it trusts
  the app with (`AddAppDialog`, from the metadata it sends, never the
  catalog's prose), because a registered app's first sign-in no longer
  warns the Owner; Remove asks first too. A refusal shows on
  the row, outside the name's link and before the buttons, as an alert in
  the danger colour (the row's other text keeps its own), in the Owner's
  words, the server's `error_description` beneath as detail, never retried.
  When a change settles, focus moves to the row's remaining action, or its
  name's link; a row that goes while its change is in flight drops that. The rows are the page's own markup, not `ItemList`: the name
  wraps instead of truncating, and below 768px the buttons sit under the
  text. Adding there does not put an app on the homescreen, which still
  comes from the app registry, and the page says so. Browsing loads each app's icon from the host the
  catalog names, which sees the reader's IP address; icons are sent no
  referrer, and one that does not load as an image leaves a plain square. It has no tag chips: the launcher has no toggle chip. The
  homescreen shows the launcher's walkthrough (`-home-walkthrough.ts`, on
  `walkthrough-react`) on a first visit, and again when Settings' Show
  walkthrough again opens it with `?walkthrough=show`; its steps point at the
  controls carrying `walkthroughAnchor`, and at the tiles of the Synthetic Data
  Loader, Importer, Medications and Plots by their registration ids
  (`appTileAnchor`).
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
