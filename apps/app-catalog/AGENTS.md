# AGENTS.md — apps/app-catalog

The **App Catalog**: Wildflower's
[HALO 2.0.0-DFT-preBallot App Catalog](https://simplifier.net/guide/halo/Home/HALO-Components/App-Catalog),
the SMART on FHIR apps worth trying with a Wildflower server, published at
`https://app-catalog.wildflowerhealth.io/apps`. The site is also a SMART app:
opened from a launcher, or connected to a Wildflower server, it adds apps to
that server and removes them. Signed out it is the public catalog.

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
  one's client id and scopes to the app's own config, and holds that no entry,
  of this catalog or of the server's own, is one adding isn't offered for: the
  launcher registers an app from its entry
  ([Apps Explanation](../../docs/Apps/Explanation.md#the-launchers-home-screen)).
- **No telemetry.** The site is a public page, so it asks no consent question
  and reports nothing. It imports `ConnectMenu` and `ConnectProvider` from
  `smart-app-react/connect-menu`, never the package's index, which would bring
  the crash reporter into the bundle.
- **It holds no health data** and asks for none: its scopes are `openid launch
  wildflower/Client.crd`, the client a server registers for it
  (`src/server-session/registration.ts`).
- **A page reads the catalog from `/apps`**, as any HALO client does, so an
  edit reaches readers when it is published. The launcher's bundled copy is
  only a fallback, labelled as such, and is as old as the launcher's last
  build ([apps/launcher/AGENTS.md](../launcher/AGENTS.md)).

## References

- [slices/app-catalog-core-js/AGENTS.md](../../slices/app-catalog-core-js/AGENTS.md) — the catalog's schema, search and filters
- [apps/AGENTS.md](../AGENTS.md) — product folders and the names a product takes
- [apps/wildflower-site/AGENTS.md](../wildflower-site/AGENTS.md) — how each hosted app is published
