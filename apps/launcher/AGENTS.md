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
  `apps-react` is the homescreen and the `/settings/apps` pages, among them
  `/settings/apps/browse` (`browse.tsx`, reached from Settings → Apps'
  Browse apps row): the apps of each catalog, searched with
  `app-catalog-core-js`'s `search`, at most `MOST_APPS_SHOWN_PER_CATALOG`
  of a catalog at once, each row linking to the app's `helpUrl`. It says
  whether each list is the current one or the one that came with this
  version of the launcher, and names each catalog by host and path when it
  shows more than one. Browsing loads each app's icon from the host the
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
