# AGENTS.md — slices/app-catalog-core-js

A HALO 2.0.0-DFT-preBallot App Catalog as data: the `AppCatalog` namespace,
and how a reader finds apps in one. Pure: no React, no DOM. Two apps use it:
the App Catalog, whose site publishes Wildflower's own catalog
([apps/app-catalog](../../apps/app-catalog/AGENTS.md)), and the launcher,
which offers apps from the catalogs it reads and adds them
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

- **Adding and removing an app** (`src/registration/`, the `./registration`
  subpath), at a server's client registration endpoint (RFC 7591 and 7592).
  `requestedRegistrationOf` is the client metadata an entry's
  `preassignedCredentials` ask for (`software_id` its catalog `id`, with its
  launch page and icon; the server keeps those sent when the app was added,
  and adding it again fills only those it lacks, so a launcher shows and opens
  an added app from what was sent then, without the catalog), or that the entry
  asks for none in advance or can't be sent. `addFailureReasonOf` and
  `removeFailureReasonOf` say why an add or a remove failed, one wording for
  each refusal, which each app phrases its notice around.
  `readCatalogAppStanding` answers where the app stands
  (`CatalogAppStanding`), read by `GET /authorization/register/{clientId}`
  (`readStoredClient`), or `catalogAppStandingAmong` from the server's list of
  clients, one read for every app; and `addCatalogApp` and
  `removeCatalogApp` take the metadata a standing carries and answer where it
  then stands. `whatAddingTrustsOf` reads, from that same metadata, what an
  Add's confirmation shows. An app whose scopes lack `launch` starts from its
  own app and is not read. The calls go to the fixed path
  `/authorization/register` on the server the composing app's `HttpClient`
  sends them to, not the advertised URL, so its bearer goes only to that
  server. The endpoint's `HttpApi` (`client-registration.ts`) is under no
  drift test; it belongs in `authorization-core`, under that package's drift
  test.

The catalog itself, `apps.json`, is not here: it is
`apps/app-catalog/app-catalog-web/public/apps.json`.
