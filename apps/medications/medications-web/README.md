# medications-web

The first-party Medications SMART-on-FHIR app. One HTML entry, `index.html`: the
app root, which starts a SMART launch its URL carries (an EHR's `iss` and
`launch`, or a lone `iss`), completes the handshake and renders the app when a
callback is in the URL, and shows the standalone connect menu, where the user
picks a FHIR server, on a bare visit.

## Boot structure

The entry runs on `smart-app-react`, the chrome every first-party SMART app
boots through (see [slices/smart-app-react/AGENTS.md](../../../slices/smart-app-react/AGENTS.md)).

`src/main.tsx` is the `index.html` entry: it imports the design-system
stylesheet module (`react-tundraish/styles` — tundra-css, react-tundraish and
the self-hosted fonts, in that order),
completes a GitHub Pages 404 redirect, wires the OS colour-scheme listener,
and renders `<AppRoot page={openSmartAppPage(import.meta.url)} />` inside
`<StrictMode>`: the page's one history and its basepath, which the
router navigates and runs under once it is built.

`src/app-root.tsx` exports `AppRoot`: `<SmartAppRoot app="medications"
registration={smartRegistration} telemetry={smartAppTelemetry}
basepath={page.basepath}>` around `<App page={page} />`. `SmartAppRoot` shows the telemetry consent dialog first, then
reads on mount which arrival the URL is:

- **A launch request** (`iss`, with or without an EHR's `launch`) — shows a
  loading line under `BrandBar` and starts the sign-in redirect, sending a
  failed launch back to the app root as `?launchError`.
- **A sign-in's return** — renders `<BrandBar />` (a slim brand link back to
  the marketing site, with the telemetry status control at its end) above
  `<App />`.
- **A refusal or a bare visit** — renders the full Wildflower chrome:
  `<SiteHeader>`, the app's `<AppLanding>` introduction beside `<ConnectMenu>`,
  the telemetry status control, `<SiteFooter>`, with nav links resolving as
  absolute URLs back to `wildflowerhealth.io`. Its "Demo in this browser"
  (`openDemo`) opens `<App />` with no sign-in, on a FHIR server in the page
  holding the published synthetic patients
  (`synthetic-data-published-snapshot/open-demo`, loaded once the sign-in the
  button starts, to that server, comes back:
  `scripts/demo-loads-when-opened.test.ts` walks what the page imports as it boots
  and fails if any of it is the demo's). "Empty server in this browser",
  `SmartAppRoot`'s own, opens it the same way on a server with no records.

The app and the connect menu share the root's single
`QueryClientProvider`.

`smartAppTelemetry` in `src/config.ts` names the app's Sentry project through
the `VITE_SENTRY_DSN_MEDICATIONS_WEB` build variable (see `.env.example`).
Nothing is reported until the visitor says yes.

`AppRoot` takes the `page` the app's router runs over and an optional
`search` (defaults to the live URL's) so every arrival is testable without
URL manipulation. The package exports
`AppRoot` via the `source` condition for future aggregator-shell composition.

## The patient

The page reads one patient's `MedicationRequest`s, or every patient's, and
whose is the path. One patient's requests are searched with `patient=`; All
patients searches unscoped.

- **`/`**: never a page. It replaces itself with the route the launch
  started on, else the launch's patient's page, else the picker (see "The
  router and the OAuth callback").
- **`/patients`**: `smart-app-react`'s `PatientPicker` ("All patients"
  first, then every patient by name and birth date). A patient opens
  `/patients/<id>`, All patients opens `/medications`; either is a pushed
  entry, so Back returns to the picker.
- **`/patients/$patientId/…`**: one patient's tabs, Medications, Calendar,
  Interactions and Savings. The bare path opens Medications, replacing
  itself in history.
- **`/medications`, `/calendar`, `/savings`**: every patient's tabs, at the
  top level (a layout route adding nothing to the path,
  `routes/_all-patients/`). There is no every-patient Interactions:
  interactions are between one person's medications, so `/interactions` is
  no page.

Under the app's title, `PatientChoiceLine` names the patient, or All patients, with a
"Change patient" link that pushes `/patients`, so Back closes the picker on
the tab it was opened over; it sits above the chunk bar. A path param is the
string the address bar holds, so a numeric-looking id such as `1.50` is
never read as a number.

A patient's page's loader reads the patient first (`smart-app-react`'s
`requirePatient`, on the cache the patient line reads), so an id the server
has no patient under (a 404 or 410) shows "This server has no patient …" in
place of the page; any other failed read leaves the page
up, its patient line saying the read failed. The page remounts per patient
(`remountDeps` on the patient id).

## Tabs

Once the handshake completes, `<App />` hands the page to a TanStack router
(file routes under `src/routes/`, the tree generated into the git-ignored
`src/routeTree.gen.ts` by the router plugin in `vite.config.ts`). One
patient's page and every patient's are the same component
(`routes/-medications-page.tsx`, which reads whose medications from the
path, as the read does): the patient line, the chunk bar and, when any
request could not be read, a banner counting them, over
`react-tundraish`'s `RouteTabs`, its links under the page's own path, each
tab a child route over the same loaded `MedicationRequest`s. Each tab's
component lives in `routes/-tabs/<tab>/` with the files only it uses, and
the route files (`routes/patients/$patientId/<tab>.tsx`, and
`routes/_all-patients/<tab>.tsx` for all but Interactions) mount it:

- **Medications** — `medication-sponsorship-react`'s list with sponsorship
  chips, growing a page at a time as its end scrolls into view.
- **Calendar** — `medication-calendar-react`'s prescription calendar.
- **Interactions** — `medication-interaction-react`'s three-group report
  over the current (active, deduplicated) medications, checked against the
  bundled DDInter catalog. Opening it, by its tab or a link, reads every
  remaining page and starts the catalog's download alongside the list's
  first page (`enterInteractions`, the route's `onEnter`): the report waits
  behind a gate for the full list, unless the reader asks to see it as pages
  arrive.
- **Savings** — `medication-sponsorship-react`'s savings-program breakdown
  of the same current medications, with the province picker.

The page shows the Medications walkthrough (`routes/-medications-walkthrough.ts`,
on `walkthrough-react`) once its first page has landed: on a first visit, and
again when the Show walkthrough again link in the footer under the tabs opens
the open tab with `?walkthrough=show`, which both page routes validate. The
footer holds the link because the app has no settings or menu. Its steps point
at the patient line and the tabs, which carry `walkthroughAnchor`, so they are
on the page whichever tab is open; All patients has no Interactions tab, so its
step is skipped there.

A path no route names (a stale bookmark, `/index.html`), one under a patient
too, shows the no-page card under the app's title ("There's no page at …",
`smart-app-react`'s `NoPageCard`; the router's `notFoundMode` is `'root'`),
offering the picker. Calendar and Savings render from the pages loaded so far, under a
banner offering to load the rest. Every route reads the read through
`routes/-medication-read.ts`, one query on the page's cache whose landed
requests are converted to views once per page, and the reader's choices
that span tabs (the load-everything request, the interactions gate's escape,
the province) from the page store in the router context
(`src/page-state.ts`, a `react-kitchen-sink` subscribable store).

### The router and the OAuth callback

The history, the basepath, and building the router only once the SMART
handshake has completed are `smart-app-react`'s; the ordering rules are its
[Routing a SMART app](../../../slices/smart-app-react/AGENTS.md#routing-a-smart-app).
`<App />` builds the router under its `SmartHandshakeGate`, once, for the
visit, with a context fixed for it: the page's query cache, the one runtime
the handshake builds, and the page store. A deep link such as
`/patients/123/calendar` (or `/pr-<n>/patients/123/calendar` in a preview)
is served by the 404 page's redirect to the app root and restored there. The
OAuth redirect URI is the app's basepath (`SmartAppRoot`'s `basepath`), so
every launch returns there, whichever route it
started on. The callback lands on `/`, whose redirect (`appRootRedirect`)
opens the route a launch started at (`/patients/123/calendar?iss=…&launch=…`),
with its own query; for one started at the root, its patient's page, else
the picker (`launchStartRoute`).

### Bundled catalogs

`src/data/` holds the build-time data, each decoded once at module load:

- `innovicares.json` / `rxhelp.json` → `src/routes/-tabs/savings/-catalogs.ts` (sponsor programs).
- `ddinter/ddinter.json` → `src/routes/-tabs/interactions/-interaction-catalog.ts` (drug
  interactions).
  Regenerate it from DDInter's download CSVs
  (<https://ddinter.scbdd.com/download/>, `ddinter_downloads_code_<letter>.csv`)
  with

  ```bash
  vp run -F @wildflowerhealthio/medications-web data:ddinter -- <directory holding the CSVs>
  ```

  The script (`scripts/convert-ddinter.ts`) runs `node --conditions=source` so
  the core's converter resolves from source without a build; the file is
  single-line JSON and is excluded from `vp fmt` in the root `vite.config.ts`.
  See [apps/medications/AGENTS.md](../AGENTS.md)
  for the bundled data's provenance and coverage.

## Where the bundle is served

`vp build` writes this package's default `dist/`, and that build is served in
one place: **the published site**, at
<https://medications.wildflowerhealth.io/>.
`.github/workflows/deploy-pages-site.yml` publishes `dist/` to the root of the
`gh-pages` branch of `wildflowerhealthio/medications-web`, which Pages serves at
that origin ([apps/wildflower-site AGENTS.md](../../wildflower-site/AGENTS.md)), and
each pull request that changes it previews the same build under
`https://medications.wildflowerhealth.io/pr-<n>/`. Nothing ships on
device.

## Registration

`src/config.ts` names the OAuth client each build signs in as and the scope
string, `MEDICATIONS_SCOPE`. In a production build both are those of the app's
entry in the [App Catalog](../../app-catalog/AGENTS.md), from which the launcher
registers the app; `app-catalog-web`'s `catalog-registrations.test.ts` holds
them to it. How a tile launches the app is in
[Apps Explanation](../../../docs/Apps/Explanation.md#the-launchers-home-screen).

An EHR launch and a standalone connect request the same scopes:

```text
launch openid fhirUser system/MedicationRequest.rs system/Medication.rs system/Patient.rs
```

`system/` scopes only, with no `launch/patient`: the patient is picked in the
app, so the authorization server binds none to the token. `system/Patient.rs`
reads the patients the picker lists and the one named under the H1.

## Running the dev server

```bash
vp run -F @wildflowerhealthio/medications-web dev     # strictPort, from dev-app-ports.json
```

Open the printed `http://localhost:<port>/` and pick a server on the connect
menu. A dev build signs in as its own client, which no Wildflower server holds
in advance: its first sign-in there asks the Owner, with a warning.

The port has a single source, `dev-app-ports.json`, which `vite.config.ts` reads
through the shared `devAppServer` helper in the root `vite.config.base.ts`.
