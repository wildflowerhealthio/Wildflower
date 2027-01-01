# ohif-viewer-web

The [OHIF Viewer](https://ohif.org) with the
[FHIR Viewer mode](https://ohif.org/modes/fhir-viewer) (the
`@ohif/fhir-viewer` extension from `node-on-fhir/ohif-fhir-viewer`), published
at <https://ohif-viewer.wildflowerhealth.io>. It launches from an EHR with
SMART on FHIR URL parameters and reads imaging studies from the FHIR server
that launched it.

This package builds nothing from source. OHIF is a ten-minute webpack build
with its own pnpm workspace, so that build lives in
[`wildflowerhealthio/ohif-viewer-dist`](https://github.com/wildflowerhealthio/ohif-viewer-dist),
which pins the upstream commits, links the extension and its bundled mode,
publishes each build as a GitHub Release (`ohif-viewer.tar.gz` plus its
SHA-256) and serves the same build on its own GitHub Pages site for a
standalone look. This package pins one of those releases and owns everything
Wildflower-specific: the runtime configuration, the site section, the header
nav link.

## Layout

- `prebuilt.json` — the pinned release: `{ "pin": { "url", "sha256" } }`, or
  `{ "pin": null }` while no release is pinned.
- `config/app-config.js` — OHIF's runtime `window.config`. Laid over the
  archive's own copy at build time, so changing it is an ordinary PR here with
  no rebuild upstream.
- `src/prebuilt.ts` — pin validation, digest checking and the stub page (pure,
  unit-tested).
- `src/build.ts` — the `build` script: download, verify, extract, overlay.
- `src/app-config.test.ts` — runs `config/app-config.js` as a browser would and
  checks the basename derivation and the launch wiring.

## Build

```bash
vp run -F @wildflowerhealthio/ohif-viewer-web build   # dist/ = pinned release + config/app-config.js
vp run -F @wildflowerhealthio/ohif-viewer-web dev     # vp preview of dist/
vp test                       # unit tests
```

`build` downloads the pinned archive, refuses it unless its SHA-256 matches the
pin, extracts it into `dist/` (`tar` must be on `PATH`), checks `index.html`
arrived, and writes `config/app-config.js` over the archive's `app-config.js`.
With `"pin": null` it writes a one-page stub saying the viewer is not pinned,
so `vp run pack` and the viewer's Pages deploy stay green.

## SMART launch

The published viewer is path-agnostic: the prebuilt bundle is built with a
relative `PUBLIC_URL`, and `app-config.js` derives `routerBasename` from its
own script URL. The same build therefore serves its own origin's root,
`ohif-viewer.wildflowerhealth.io/`, and a PR preview under
`ohif-viewer.wildflowerhealth.io/pr-N/`.

An EHR launches the `fhir-viewer` route under the basename, the launch URL of
the viewer's App Catalog entry ([Client and scopes](#client-and-scopes)):

```text
https://ohif-viewer.wildflowerhealth.io/fhir-viewer?iss=<FHIR base URL>&launch=<launch id>
```

The FHIR data source (the default, per `app-config.js`) discovers the server's
SMART configuration and redirects to authorize. It derives its redirect URI from
the page it was launched on, so the server redirects back to
`https://ohif-viewer.wildflowerhealth.io/fhir-viewer` with the code, the
redirect the entry registers.

GitHub Pages serves a site-wide `404.html` for unknown paths. That page probes
ancestor directories for an `index.html`, finds the viewer's (`/index.html` on
its origin, `/pr-N/index.html` in a preview), and
redirects there with the requested path in `?redirect=`. The redirect restoration block
in `config/app-config.js` reads that parameter and rewrites the URL with
`history.replaceState` before the OHIF router initialises, so deep links like
`/fhir-viewer?iss=…` work on a fresh page load.

The first-party apps do the same through `restoreRedirectedUrl` in
`branding-core` (`spa-redirect.ts`). This viewer cannot: the bundle is
downloaded prebuilt and has no entry module of ours to call it from, so the
block here is a hand-rolled copy of those steps and has to track them.

`?iss=` without `launch` sets the FHIR server without an OAuth redirect, for
standalone testing.

### Client and scopes

The launcher registers the viewer from its entry in the
[App Catalog](../app-catalog/AGENTS.md), whose launch URL and redirect are both
`https://ohif-viewer.wildflowerhealth.io/fhir-viewer`
([Apps Explanation](../../docs/Apps/Explanation.md#the-launchers-home-screen)).
`app-config.js` sends the entry's client ID as `smartClientId` and its scopes as
`smartScope`; `app-catalog-web`'s `catalog-registrations.test.ts` holds the two
together. `?client_id=` on the launch URL or a value saved from the SMART
Preferences panel still overrides the client ID, for launching from another FHIR
server.

The scopes are `patient/` reads of `Patient`, `ImagingStudy` and
`DocumentReference`, because the viewer shows one person: the token reaches
only the patient it names, and when the launch names nobody the consent card
asks who it is for. The image download, `GET /api/dicom/files/{id}`
(`slices/ohif-server-rust`), takes a `patient/` or `user/` read of
`DocumentReference` and reads the file with the caller's own token, so the FHIR
server refuses another patient's file.

A study or file filed under no patient is not shown. The viewer finds studies by
`ImagingStudy?patient=…` and files by `DocumentReference?patient=…`, so it never
lists them, and a `patient/` scope could not read them either: a resource with
no `subject` is in no patient's compartment. The DICOM importer leaves `subject`
unset when a file's header names no patient.

### Dev build

`vp run -F @wildflowerhealthio/ohif-viewer-web dev` previews `dist/` on the port
`dev-app-ports.json` names. Served from a loopback origin, `app-config.js` sends
a client ID no server holds in advance, so its first sign-in asks the Owner,
with a warning.

## Updating the viewer

1. Bump the upstream pins in `ohif-viewer-dist` and let its workflow publish a
   release.
2. Copy the release's asset URL and the contents of `ohif-viewer.tar.gz.sha256`
   into `prebuilt.json`.
3. `vp run -F @wildflowerhealthio/ohif-viewer-web build`, then
   `vp run -F @wildflowerhealthio/ohif-viewer-web dev` to look at it; the PR
   preview, `https://ohif-viewer.wildflowerhealth.io/pr-<n>/`, shows it live.
