# derivation-web

The first-party Derivation SMART-on-FHIR app, for checking and generating the
values worked out of a person's own record. One HTML entry, `index.html`: the
app root, which starts a SMART launch its URL carries (an EHR's `iss` and
`launch`, or a lone `iss`), completes the handshake and renders the app when a
callback is in the URL, and shows the standalone connect menu, where the user
picks a FHIR server, on a bare visit.

A bare visit's connect menu also offers "Demo in this browser" (`openDemo`):
the app with no sign-in, on a FHIR server in the page holding the published
synthetic patients (`synthetic-data-published-snapshot/open-demo`, loaded only
then). "Empty server in this browser", `SmartAppRoot`'s own, opens the app the
same way on a server with no records.

Once a patient is picked it shows each rule's values for them: the rules
page, a rule's days, and one day's values with what each was worked out
from. See [apps/derivation/AGENTS.md](../AGENTS.md#pages).

## Boot structure

The entry runs on `smart-app-react`, the chrome every first-party SMART app
boots through (see [slices/smart-app-react/AGENTS.md](../../../slices/smart-app-react/AGENTS.md)),
exactly as `apps/strength/strength-web` does, router included (see
"Routing a SMART app" in `slices/smart-app-react/AGENTS.md`).

`src/main.tsx` is the `index.html` entry: it imports the design-system
stylesheet module (`react-tundraish/styles`), completes a GitHub Pages 404
redirect, wires the OS colour-scheme listener, opens the page the router runs
over (`openSmartAppPage`), and renders `<AppRoot page={page} />` inside
`<StrictMode>`.

`src/app-root.tsx` exports `AppRoot`: `<SmartAppRoot app="derivation"
registration={smartRegistration} telemetry={smartAppTelemetry}
basepath={page.basepath} openDemo={openDemo}>` around `<App page={page} />`, which builds the
router (`src/router.ts`) once the handshake is done. `SmartAppRoot` shows the telemetry consent dialog first, then
starts a launch the URL carries under a loading line or renders one of the
other two branches (`smartAppTelemetry` in `src/config.ts` names the app's
Sentry project through the `VITE_SENTRY_DSN_DERIVATION_WEB` build variable;
see `.env.example`), owns the single `QueryClientProvider`, and branches,
latched on mount, on whether a SMART callback is in the URL — the slim
`BrandBar` above `<App />` when launched, the full Wildflower chrome with
`APP_DESCRIPTIONS.derivation`'s `AppLanding` beside `ConnectMenu` on a bare
visit.

## The pages

- **Patient** (`src/routes/patients/`). `/` opens the route the launch
  started on, else the launch's patient's rules, else `/patients`,
  `smart-app-react`'s `PatientPicker` ("All patients" first, then name and
  birth date per row). A patient opens `/patients/<id>`; All patients opens
  `/rules`, which says a rule works on one person's record. Under the title,
  `PatientChoiceLine` names the choice with "Change patient", which pushes
  the picker.
- **Rules, a rule, a day**, under the patient: see
  [apps/derivation/AGENTS.md](../AGENTS.md#pages).

## Where the bundle is served

`vp build` writes this package's default `dist/`, and that build is served in
one place: **the published site**, at
<https://derivation.wildflowerhealth.io/>.
`.github/workflows/deploy-pages-site.yml` publishes `dist/` to the root of the
`gh-pages` branch of `wildflowerhealthio/derivation-web`, which Pages serves at
that origin ([apps/wildflower-site AGENTS.md](../../wildflower-site/AGENTS.md)), and
each pull request that changes it previews the same build under
`https://derivation.wildflowerhealth.io/pr-<n>/`.

## Registration

`src/config.ts`'s `clientId` is the `derivation` tile's client,
`e21bfc2b2c812bad0a38c900e676f75f`, in a production build and the
`derivation-dev` tile's, `c6b6223e362a805ae64852c76db544b9`, under the vite
dev server (random ids, not the tile ids). Each must equal the `client_id` of
the app row it is launched through — a launch checks the caller's grant against
that client's scopes, and `/authorize` matches the redirect against that
client's registered URIs — and its scope string, `DERIVATION_SCOPE`, must equal
the client's allowed scopes; `authorization-server-rust`'s `seeding.rs` test
reads `config.ts` to hold both clients to it.

- **`derivation`** is a row (apps migration `0027_seed_derivation_app`)
  launching `https://derivation.wildflowerhealth.io/?launch={launch}&iss={origin}`.
  Its public OAuth client (the authorization server migration
  `0054_seed_derivation_client`) redirects to
  `https://derivation.wildflowerhealth.io/`, with the data apps' refresh
  policy: a week idle, 30 days at most, outliving the browser session.
- **`derivation-dev`** is seeded in debug builds only, at runtime rather
  than by a migration: a row on the dev server's port
  (`apps-rust/src/dev_seed.rs`) and its client, redirecting to
  `http://localhost:<port>/` (`authorization-server-rust/src/seeding.rs`).

The App Catalog (`app-catalog-web/public/apps.json`) and the marketing site's
`suggested_apps.json` publish the same client registration.

## Running locally

```bash
vp run -F @wildflowerhealthio/derivation-web dev     # strictPort, from dev-app-ports.json
```

**Standalone**: open the printed `http://localhost:<port>/`, pick a server on the
connect menu, sign in, and choose a patient in the app.

**From a Wildflower host**: debug builds of the host seed a `derivation-dev`
row on that port plus its own OAuth client (`apps-rust`'s `seed_dev_apps` /
`authorization-server-rust`'s `seed_dev_app_clients`), so the homescreen
carries a "Wildflower Derivation (Dev)" tile that launches whatever is serving
that port. A launch with a patient in context opens on that patient. The port
has a single source, `dev-app-ports.json`.
