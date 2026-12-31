# AGENTS.md — slices/app-catalog-core-js

A HALO 2.0.0-DFT-preBallot App Catalog as data: the `AppCatalog` namespace,
and how a reader finds apps in one. Pure: no React, no DOM. Two apps use it:
the App Catalog, whose site publishes Wildflower's own catalog
([apps/app-catalog](../../apps/app-catalog/AGENTS.md)), and the launcher,
which offers apps from the catalogs it reads
([apps/launcher](../../apps/launcher/AGENTS.md)).

- **The schema.** The HALO application object as Effect Schema (`App`, told
  apart by its `type`: a `SmartApp` with its `launchUrl`, or a
  `BackendService` with its onboarding endpoints; with their `Contact`,
  `Publisher`, `PreassignedCredentials` and `Intent`), each of HALO's
  conditional rules a filter naming the rule, the document (`Catalog`, no two
  apps sharing an `id`) and the closed `Tag` list with its `TAG_LABELS`.
- **Where Wildflower's catalog is published.** `CATALOG_BASE_URL`, its
  origin, and `CATALOG_URL`. The `./location` subpath holds its paths under
  that origin (`CATALOG_PATH`, `CATALOG_JSON_PATH`) as plain strings, so a
  page or a build step can name them without the schema.
- **Finding apps.** `search` by typed words, `filter` by tag and publisher,
  and `tagsOf` and `publishersOf`, the choices with their app counts.
- **An app's scopes in words.** `scopePhraseOf`: what a scope lets the app do
  and whose records it covers, in the words `scopes-core` gives it.
  `requestedAccessOf`: what the app asks for as a whole, what it can access
  apart from what its sign-in needs.

The catalog itself, `apps.json`, is not here: it is
`apps/app-catalog/app-catalog-web/public/apps.json`.
