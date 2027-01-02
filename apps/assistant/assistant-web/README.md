# assistant-web

The first-party Assistant SMART-on-FHIR app: a chat with Claude over a
patient's record, using the user's own Anthropic API key. One HTML entry,
`index.html`: the app root, which starts a SMART launch its URL carries (an
EHR's `iss` and `launch`, or a lone `iss`), completes the handshake and renders
the app when a callback is in the URL, and shows the standalone connect menu,
where the user picks a FHIR server, on a bare visit.

The page settles on a patient and, under it, mounts the chat
(`assistant-react`'s `AssistantChat`) about that patient's record.

## Boot structure

The entry runs on `smart-app-react`, the chrome every first-party SMART app
boots through (see [slices/smart-app-react/AGENTS.md](../../../slices/smart-app-react/AGENTS.md)),
exactly as `apps/plots/plots-web` does.

`src/main.tsx` is the `index.html` entry: it imports the design-system
stylesheet module (`react-tundraish/styles`), completes a GitHub Pages 404
redirect, wires the OS colour-scheme listener, and renders `<AppRoot />` inside
`<StrictMode>`.

`src/app-root.tsx` exports `AppRoot`: `<SmartAppRoot app="assistant"
registration={smartRegistration} telemetry={smartAppTelemetry}>` around
`<App />`. `SmartAppRoot` shows the telemetry consent dialog first, then
starts a launch the URL carries under a loading line or renders one of the
other two branches (`smartAppTelemetry` in `src/config.ts` names the app's
Sentry project through the `VITE_SENTRY_DSN_ASSISTANT_WEB` build variable; see
`.env.example`), owns the single `QueryClientProvider`, and branches, latched
on mount, on whether a SMART callback is in the URL — the slim `BrandBar`
above `<App />` when launched, the full Wildflower chrome with
`APP_DESCRIPTIONS.assistant`'s `AppLanding` beside `ConnectMenu` on a bare
visit. The package exports `AppRoot` via the `source` condition for future
aggregator-shell composition.

## The page

- **Patient** (`src/app.tsx`'s `App`, over `smart-app-react`'s
  `usePatientChoice`). The URL's `?patient=`, else the launch's
  patient (`connection.launchPatientId`). With neither, the page is `smart-app-react`'s
  `PatientPicker` ("All patients" first, then name and birth date per row from
  `fetchPatientPage`, a "More patients" button while the server has more);
  choosing writes `?patient=<id>`, or `?patient=*` for All patients, to the
  URL. Under the title, `PatientChoiceLine` names the choice —
  `Name · born YYYY-MM-DD` from one `fetchPatient` read, or "All patients" —
  with a "Change patient" link back to the picker.
- **Body**, under the chosen patient: `AssistantChat`, keyed per choice. For
  one patient it waits for the `Patient` read the choice line makes
  (`patientQuery`, one cache entry for both) and passes the `Patient`
  record, whose name and birth date the system prompt states; for All
  patients it mounts at once. While it is mounted the page is the window's
  height (`100dvh`, with `interactive-widget=resizes-content` in
  `index.html` so the on-screen keyboard shrinks it too, in Chromium and
  Firefox on Android; iOS Safari lays the keyboard over the page) and does not
  scroll: the brand bar, the title and the patient line stay put, and the
  chat takes the rest. A window too short for the chat's floor, or for its
  key setup, scrolls the page as before.

## Where the bundle is served

`vp build` writes this package's default `dist/`, and that build is served in
one place: **the published site**, at
<https://assistant.wildflowerhealth.io/>.
`.github/workflows/deploy-pages-site.yml` publishes `dist/` to the root of the
`gh-pages` branch of `wildflowerhealthio/assistant-web`, which Pages serves at
that origin ([apps/wildflower-site AGENTS.md](../../wildflower-site/AGENTS.md)), and
each pull request that changes it previews the same build under
`https://assistant.wildflowerhealth.io/pr-<n>/`.
The published page launches standalone against any SMART server, such as the
[SMART Health IT sandbox](https://launch.smarthealthit.org/). Nothing ships on
device.

## Registration

`src/config.ts` names the OAuth client each build signs in as and the scope
string, `ASSISTANT_SCOPE` (`launch openid fhirUser system/*.cruds`). In a
production build both are those of the app's entry in the
[App Catalog](../../app-catalog/AGENTS.md), from which the launcher registers
the app; `app-catalog-web`'s `catalog-registrations.test.ts` holds them to it.
How a tile launches the app is in
[Apps Explanation](../../../docs/Apps/Explanation.md#the-launchers-home-screen).

The scope asks for everything; the Owner narrows it on the consent prompt, and
the grant, not the string, decides what the agent can do.

The marketing site's `suggested_apps.json` publishes the same registration.

## Running locally

```bash
vp run -F @wildflowerhealthio/assistant-web dev     # strictPort, from dev-app-ports.json
```

Open the printed `http://localhost:<port>/`, pick a server on the connect menu
(a Wildflower server, or the SMART Health IT sandbox), sign in, and choose a
patient (or All patients) in the app.

A dev build signs in as its own client, which no Wildflower server holds in
advance: its first sign-in there asks the Owner, with a warning.

The port has a single source, `dev-app-ports.json`, which `vite.config.ts` reads
through the shared `devAppServer` helper in the root `vite.config.base.ts`.
