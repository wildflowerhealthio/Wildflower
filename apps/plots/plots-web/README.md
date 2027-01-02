# plots-web

The first-party Plots SMART-on-FHIR app: a patient's
Observations and prescribed medication doses on one time axis, with up to four
value axes, so a dose change can be read against the numbers it is meant to
move. One HTML entry, `index.html`: the app root, which starts a SMART launch
its URL carries (an EHR's `iss` and `launch`, or a lone `iss`), completes the
handshake and renders the app when a callback is in the URL, and shows the
standalone connect menu, where the user picks a FHIR server, on a bare visit.

A bare visit's connect menu also offers "Demo in this browser" (`openDemo`):
the app with no sign-in, on a FHIR server in the page holding the published synthetic
patients
(`synthetic-data-published-snapshot/open-demo`, loaded only then). "Empty server in this
browser", `SmartAppRoot`'s own, opens the app the same way on a server with
no records.

The chart, the table, the scatter, the series panel, the range presets, the
view switch and the page layout are
[`plots-react`](../plots-react/AGENTS.md)'s;
reading a record into series, the catalogue, the range presets, the views and
the URL codec are [`plots-core-js`](../plots-core-js/AGENTS.md)'s.
This package is the SMART shell around them and the wiring between them.

## Boot structure

The entry runs on `smart-app-react`, the chrome every first-party SMART app
boots through (see [slices/smart-app-react/AGENTS.md](../../../slices/smart-app-react/AGENTS.md)),
exactly as `apps/medications/medications-web` does.

`src/main.tsx` is the `index.html` entry: it imports the design-system
stylesheet module (`react-tundraish/styles`), completes a GitHub Pages 404
redirect, wires the OS colour-scheme listener, and renders `<AppRoot />` inside
`<StrictMode>`.

`src/app-root.tsx` exports `AppRoot`: `<SmartAppRoot app="plots"
registration={smartRegistration} telemetry={smartAppTelemetry}>` around
`<App />`. `SmartAppRoot` shows the telemetry consent dialog first, then
starts a launch the URL carries under a loading line or renders one of the
other two branches (`smartAppTelemetry` in `src/config.ts` names the app's Sentry project
through the `VITE_SENTRY_DSN_PLOTS_WEB` build variable; see
`.env.example`), owns the single `QueryClientProvider`, and branches, latched on mount, on whether a SMART
callback is in the URL — the slim `BrandBar` above `<App />` when launched, the
full Wildflower chrome with `APP_DESCRIPTIONS.plots`'s `AppLanding`
beside `ConnectMenu` on a bare visit. The package exports `AppRoot` via the
`source` condition for future aggregator-shell composition.

## The page

The page is three steps, one component or hook each: settle on a patient, read
their record, lay it out.

- **Patient** (`src/app.tsx`'s `App`, over `smart-app-react`'s
  `usePatientChoice`). The URL's `?patient=`, else the launch's
  `client.patient.id`. With neither, the page is `smart-app-react`'s
  `PatientPicker` ("All patients" first, then name and birth date per row from
  `fetchPatientPage`, a "More patients" button while the server has more);
  choosing writes `?patient=<id>`, or `?patient=*` for All patients, to the
  URL. All patients reads every patient's Observations and MedicationRequests
  unscoped and charts them together. Under the title, `PatientChoiceLine`
  names the choice — `Name · born YYYY-MM-DD` from one `fetchPatient` read, or
  "All patients" — with a "Change patient" link back to the picker.
- **Record read** (`src/use-record-read.ts`'s `useRecordRead`). One
  `useInfiniteQuery` per record source, scoped to the patient (`null` for All
  patients) — `fetchObservationPage` and `fetchMedicationRequestPage`
  (MedicationRequests decode with a required `id`) — each drained to its last
  page by `react-kitchen-sink`'s `useFetchEveryPage`, so the sources page
  concurrently and the chart re-renders as pages arrive, with no scrolling to load them. Each read's
  `pagedQueryStatusOf` is folded into one `RecordRead` — `loading`, `failed`
  (a first page failed) or `read` — with `readRecord` over what has landed,
  whether the record is complete, whether more is loading, which reads a later
  page halted, and what the chart leaves out.
- **Layout** (`src/patient-record.tsx`). `groupForPanel` lays the series out
  for `SeriesPanel` (observation categories first, Medications last); the
  selected series, in selection order, are shown over
  `xDomain(range, now, Series.extentOfAll(selected))` in the view
  `shownViewOf` picks: as `MultiAxisChart` (which puts the point and level
  series on axes with `ValueAxis.assign`), as
  `SeriesTable`, or as `ScatterChart` of the two value series
  `scatterAxesOf` names. A scatter the selection can't make shows the chart,
  with Scatter disabled and `ScatterUnavailableNote` above the toolbar saying
  why. A scatter whose two series the record doesn't hold yet (a source
  still paging, or a link from another patient's record) shows the chart too,
  with Scatter left enabled. The page keeps each value series' colour with `useColourSlots`, above
  the view switch, and hands it to the chart and the scatter, so a series
  keeps its colour across views.
- **URL state** (`src/use-url-selection.ts`). The selection, the range and
  the view live only in the URL, beside `usePatientChoice`'s `?patient=`: read once
  with `decodeSelection`, written back with `withSelection` (which keeps every
  other key) through `history.replaceState` after every change. Every change
  is an updater over the latest selection, so two made in one tick both land.
  Once every read has its last page, selected ids with no series in this
  record are dropped from the selection and the URL.
- **Status**, in `smart-app-react`'s read-status lines, shared with the
  medications app: `Loading…` until every read has its first page;
  `Loading more…` in the layout's status slot while any still pages; a failed
  later page is an inline `Could not load …` line that keeps every series
  already listed; a failed handshake or first page replaces the body.
- **What the read left out**, under the view: `n undated records skipped` and
  `n records couldn't be read` — the latter counts both what the sources could
  not read and page entries that did not decode (a MedicationRequest without an
  `id` among them). A record that was read and whose own status retracts it
  (`entered-in-error`, `cancelled`) is in neither.
- **Walkthrough** (`src/plots-walkthrough.ts`, on `walkthrough-react`). Once
  every read has its first page, `RecordView` shows the Plots walkthrough on a
  first visit: the patient line (anchored in `App`), then the series panel,
  the chart, the range presets and the view switch, which carry
  `plots-react`'s `PlotsWalkthroughAnchor`. The chart's step is skipped while
  the view is the table or the scatter. The footer under the view holds a
  Show walkthrough again button, as the app has no settings or menu; it calls
  `reopen` rather than adding a search param, because the page has no router
  and a launch drops the URL's query.

### Adding a record source

When `plots-core-js` adds a source to `SERIES_SOURCES` and
`RecordResources`, `useRecordRead` stops compiling until the source's read is
wired: a `RecordSourceRead` (its query name, its status-line subject, and how
to fetch a page from the patient scope or a `next` link), its line in
`sourceReadings`, and its resources in the `readRecord` call. Status,
completeness, failures and the left-out counts are folded over every source
alike; the page components do not change.

## Where the bundle is served

`vp build` writes this package's default `dist/`, and that build is served in
one place: **the published site**, at
<https://plots.wildflowerhealth.io/>.
`.github/workflows/deploy-pages-site.yml` publishes `dist/` to the root of the
`gh-pages` branch of `wildflowerhealthio/plots-web`, which Pages serves at
that origin ([apps/wildflower-site AGENTS.md](../../wildflower-site/AGENTS.md)), and
each pull request that changes it previews the same build under
`https://plots.wildflowerhealth.io/pr-<n>/`.
The published page launches standalone against any SMART server, such as the
[SMART Health IT sandbox](https://launch.smarthealthit.org/). Nothing ships on
device.

## Registration

`src/config.ts` names the OAuth client each build signs in as and the scope
string, `PLOTS_SCOPE`. In a production build both are those of the app's entry
in the [App Catalog](../../app-catalog/AGENTS.md), from which the launcher
registers the app; `app-catalog-web`'s `catalog-registrations.test.ts` holds
them to it. How a tile launches the app is in
[Apps Explanation](../../../docs/Apps/Explanation.md#the-launchers-home-screen).

## Running locally

```bash
vp run -F @wildflowerhealthio/plots-web dev     # strictPort, from dev-app-ports.json
```

Open the printed `http://localhost:<port>/`, pick a server on the connect menu
(a Wildflower server, or the SMART Health IT sandbox), sign in, and choose a
patient (or All patients) in the app.

A dev build signs in as its own client, which no Wildflower server holds in
advance: its first sign-in there asks the Owner, with a warning.

The port has a single source, `dev-app-ports.json`, which `vite.config.ts` reads
through the shared `devAppServer` helper in the root `vite.config.base.ts`.
