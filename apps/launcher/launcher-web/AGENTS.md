# AGENTS.md — apps/launcher/launcher-web

The launcher: the web app that manages a Wildflower server, published at
<https://launcher.wildflowerhealth.io/>. Its entry, `main-web` (`src/main-web.tsx`), hands
`session/consented-entry-root.tsx`'s `ConsentedEntryRoot` a `bootApp` that
redeems any sign-in, or opens a server inside the page, and then calls
`app-root.tsx`'s `buildAppTree`
(`RenderAppOptions`), which resolves once the first route has loaded. It runs
cross-origin to its API server and signs in by SMART redirect (`sign-in.ts`),
including when opened with a SMART launch, as the base opens a server's
launcher.

## Guardrails

- **Nothing boots before the telemetry consent dialog is answered.**
  `main-web` mounts `ConsentedEntryRoot`, a `TelemetryConsentGate` around
  the app with the shared `TELEMETRY_CONSENT_COPY`. The answer, kept in the
  page's `localStorage`, starts telemetry (`useConsentedTelemetryStart`, DSN
  `VITE_SENTRY_DSN_LAUNCHER_WEB`, tag `app: launcher-web`) and only then calls
  `bootApp`, once: the sign-in redemption, then `buildAppTree`. So before an
  answer no code is redeemed and no router, `QueryClient` or runtime exists,
  and a stored yes has Sentry running before the router is built. Tests:
  `session/consented-entry-root.test.tsx`.
- **The brand bar is drawn once, in `RootShell`** (`session/root-shell.tsx`):
  `BrandBar`, with the telemetry status control at its end, over every route but
  the landing, which has chrome of its own. It takes the place of the bar the
  HTML's first paint and `LaunchPage` draw, so the bar doesn't move from the
  first paint to Home; a page brings only its `PageHeader`. `global.css` clears
  the screen's top and side insets for all of them. Tests:
  `session/root-shell-brand-bar.test.tsx`.
- **Telemetry never starts from the build's env.** The runtime's
  `effectTelemetryLayer` is `telemetry-web`'s `consentedTelemetryLayer`. The
  `Sentry.*` calls in `app-root.tsx` run unconditionally; they do nothing
  until an answer starts Sentry. The settings screen's Telemetry row
  (`session/telemetry-settings-items.ts`) reads the answer by the gate's copy
  and reopens the dialog. The module-level colour-scheme listener is not
  telemetry, and runs before an answer.
- **The session is the server and its bearer, together.** authorization-react's
  `makeBearerAuthStateStore`, over the tab's `sessionStorage`, holds it:
  `bootApp` writes both with `writeSession`, from the session `web-entry.ts`'s
  `serverSessionAtBoot` finds (a redeemed redirect sign-in, the only kind, or a
  server inside the page, which has no bearer). The bearer
  lives in page memory and goes on `Unauthed`; the server is kept under
  `web-entry.ts`'s `SIGNED_IN_SERVER_KEY`, so a reload or the expiry bounce
  back to the landing signs back in to it. Every API request reads both
  lazily (`client/app-query-runtime.ts`'s `apiTransport`): it goes to the
  session's server with its bearer, and fails before any sign-in. `?server=`
  and a launch's `iss` choose only which server the page opens
  (`web-entry.ts`'s `chosenServerUrl`): the landing signs in to it, or boot
  opens it when it is inside the page. The settings screen's Logout row
  (`web-entry.ts`'s `logoutSettingsItem`) revokes the bearer at the session's
  server and clears the tab's `sessionStorage`. The session's server is also
  the FHIR base the home screen names its Owner by and a launched app is sent
  as `iss` (`apps-core-js`'s `SignedInFhirBase`, read off the session per
  request). A 403 renders in place (`scope-error-surface.tsx`). A
  401, or a 403's "Request access", signs in again
  (`session/sign-in-again.ts`): the session goes
  `Unauthed`, keeping its server, and the landing signs back in to it with
  the page as `returnTo`. Tests:
  `authorization-react`'s `bearer-auth-state-store.test.ts`,
  `client/app-query-runtime.test.ts`, `web-entry.test.ts`, `app-root.test.tsx`,
  `scope-error-renderer.test.tsx`.
- **`main-web` takes a SMART launch at its root, with its own sign-in.**
  Like everything `bootApp` does, the launch waits for the consent answer, as
  it does in the SMART apps. `bootApp` reads `?iss=` (and the EHR's `launch`)
  with `authorization-core/smart-client`'s `searchAfterArrivingLaunch`, over
  `arrivingSmartLaunchFrom`, the reader the SMART apps share: it takes both
  out of the URL and points `?server=` at the server `iss` names
  (`normalizeServerUrl`), over any `?server=` already there. The landing then
  signs in to that server on arrival, as it does for any `?server=`, through
  `smart-app-react`'s `ConnectProvider`, so the insecure-target refusal and the
  one-sign-in-at-a-time guard apply and the loading screen stays up meanwhile.
  Coming Back to the landing waits for the reader instead.
  Boot holds the launch once per page load (`ehrLaunchIn`, then `sign-in.ts`'s
  `unsentEhrLaunch`, as `RouterContext.ehrLaunch`), and the first sign-in to its server takes it, so
  no other sign-in carries it, even from a landing that mounts again:
  the authorization server accepts a launch once. A sign-in
  that fails on its return leg (a rejected launch among them) points
  `?server=` back at its server (`searchAfterReturnLeg`), so the landing
  shows the problem beside a "Sign in to …" for it. Every return leg loses
  the authorization response, the authorization server's RFC 9207 `iss`
  included (`searchWithoutAuthorizationResponse`), so that `iss` never reads
  as a launch. Tests: `web-entry.test.ts`,
  `sign-in.test.ts`, `routes/index.test.tsx`.
- **A plain SMART server gets only Home.** `main-web` can sign in to a SMART
  on FHIR server that is not a Wildflower server (its SMART configuration
  does not list the `wildflower-server` capability). `sign-in.ts`'s
  `serverKindForSession` turns the redeemed session into
  `session/server-kind.ts`'s `ServerKind.PlainSmart`, carrying the FHIR base
  and the token response's `patient`. For `PlainSmart` the one page is its
  Home, at `/fhir-home` (`routes/fhir-home.tsx`), which offers no way to
  Settings, and the `_auth` and `/settings` gates redirect there
  (`session/home-path.ts`'s `homePathFor`) before any loader runs, so nothing
  calls a Wildflower-only endpoint. `/fhir-home` redirects a Wildflower session to
  `/home` the same way (`session/auth-gated-route-options.ts`).
- **That Home launches every hosted SMART app against the server.** Its list
  is `branding-core`'s `SMART_APP_LAUNCH_PAGES`: every `APP_DESCRIPTIONS` entry
  that `launchesFromUrl`, at its published origin, from a PR preview's
  launcher too. Each tile is a plain link to
  `fhir-r4-react/smart`'s `appLaunchUrl`: SMART Health IT's launcher EHR launch
  (with the session's patient) for one of the launcher's FHIR bases, a
  standalone `?iss=` launch for any other. The list is static; the page calls
  nothing on the server.
- **The servers inside the page are only an address here.** The landing's menu
  offers `smart-app-react`'s demo and empty server
  (`IN_PROCESS_SERVER_PRESET_GROUPS`) before its own presets. The launcher runs
  neither and loads none of their code: `/fhir-home` shows
  `ServerKind.InProcess`'s Home, which calls nothing, and each tile opens the
  app on the app's own server of that kind, so apps share no records and Home
  says so. There is no sign-in: `startSignIn` yields the page's own URL with
  `?server=`, and `serverSessionAtBoot` opens the server that names, or the one
  the tab was using after a reload or Back from an app. A link to a real server
  beats a remembered demo, and so does a sign-in that failed. Home's way out is
  `web-entry.ts`'s `leaveServer`, as Logout's is. No test runs `bootApp` itself:
  after changing it, press each in the built page, reload, and leave. Tests:
  `web-entry.test.ts`, `routes/index.test.tsx`, `routes/fhir-home.test.tsx`.

- **Access is managed in Wildflower Authorization**
  (`apps/authorization/authorization-web`), not here. The settings screen's
  Manage access row (`session/manage-access-settings-item.ts`) links out to
  the `management_endpoint` the session's server advertises in its SMART
  configuration; no settings route manages access. Requests are approved on
  the authorization server's own consent card and device page
  (`apps/host/wildflower-server/authorization-server-web`), so the launcher
  has no approval route either. Tests: `route-tree.test.ts`,
  `routes/settings.test.tsx`.

## References

- [Telemetry Explanation](../../../slices/telemetry/docs/Telemetry%20Explanation.md)
  — "The launcher"
- [Settings Fragments How-To](../../../docs/UI/Settings%20Fragments%20How-To.md)
- [apps/launcher/AGENTS.md](../AGENTS.md) — the folder this app sits in
- [apps/AGENTS.md](../../AGENTS.md)
