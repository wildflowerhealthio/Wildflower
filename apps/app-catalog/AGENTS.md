# AGENTS.md — apps/app-catalog

The **App Catalog**: Wildflower's
[HALO 2.0.0-DFT-preBallot App Catalog](https://simplifier.net/guide/halo/Home/HALO-Components/App-Catalog),
the SMART on FHIR apps worth trying with a Wildflower server, published at
`https://app-catalog.wildflowerhealth.io/apps`. The catalog is not a SMART
app: it has no OAuth client and no home-screen tile.

## Packages

The catalog's schema, and how a reader finds apps in one, are
[`slices/app-catalog-core-js`](../../slices/app-catalog-core-js/AGENTS.md),
which the launcher reads catalogs with too.

- **`app-catalog-web`** — the site at the catalog's origin. Its
  `public/apps.json` is the catalog, hand-edited; the build publishes it as
  both `/apps` and `/apps.json`. See its [README](./app-catalog-web/README.md).

## Rules

- **The catalog is a committed file, decoded by a test.** Every edit goes
  through `public/apps.json`; `src/catalog.test.ts` holds Wildflower Health's
  entries to `branding-core`, and `src/catalog-registrations.test.ts` holds each
  one's client id and scopes to the app's own config: the launcher registers an
  app from its entry
  ([Apps Explanation](../../docs/Apps/Explanation.md#the-launchers-home-screen)).
- **A page reads the catalog from `/apps`**, as any HALO client does, so an
  edit reaches readers when it is published. The launcher's bundled copy is
  only a fallback, labelled as such, and is as old as the launcher's last
  build ([apps/launcher/AGENTS.md](../launcher/AGENTS.md)).

## References

- [slices/app-catalog-core-js/AGENTS.md](../../slices/app-catalog-core-js/AGENTS.md) — the catalog's schema, search and filters
- [apps/AGENTS.md](../AGENTS.md) — product folders and the names a product takes
- [apps/wildflower-site/AGENTS.md](../wildflower-site/AGENTS.md) — how each hosted app is published
