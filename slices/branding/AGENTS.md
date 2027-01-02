# AGENTS.md — slices/branding

Shared Wildflower chrome for every web surface — the marketing homepage and the
apps alike: the full site header and footer, a slim brand bar for SMART-launched
apps and the Tauri desktop shell, the app icon, and the layout tokens that
position them. The homepage and the apps render the **same** `SiteHeader` /
`SiteFooter`; only the `NavContext` differs, so marketing anchors stay on the
homepage and go to the published homepage from an app. Links into the apps
go to their published origins from everywhere.

## Package roles

- **`branding-core`** — the pure layer: the site origin, each hosted app's
  slug (`APP_SLUGS`: its origin `https://<slug>.wildflowerhealth.io/` and its
  `wildflowerhealthio/<slug>-web` Pages repository), navigation link data
  as discriminated unions (anchor, absolute, and section links), the `NavContext`
  type that lets the same header/footer resolve hrefs differently on the
  marketing site vs. from an app, the `anchorHref` / `navHref`
  resolvers, and `APP_DESCRIPTIONS` — the per-app introduction copy
  (name, tagline, status, first-person "why" paragraphs, homepage anchor, and
  launch link text) that the homepage's app rows and each app's landing page
  both render. `titledColumnOf` (`titled-column.ts`) pairs that name, as a
  title, with the width of the column the app draws every screen in, for the
  apps listed in `TITLED_COLUMN_MAX_WIDTHS`; `smart-app-react`'s
  `TitledColumn` and the first-paint plugin read it. An entry's
  `launchesFromUrl` says the app's root starts its SMART launch from `?iss=`
  (and `&launch=`); `SMART_APP_LAUNCH_PAGES` lists the entries that set it,
  each at its published origin (`sectionUrl`). The
  launcher's Home on a plain SMART server lists its apps from these. Beside it, `TELEMETRY_CONSENT_COPY` is the telemetry consent
  dialog's words and the copy version a visitor's answer is stored with
  (`telemetry-react` renders it; raising the version asks everyone again), and
  `WILDFLOWER_HOST_TELEMETRY_CONSENT_COPY` the same dialog worded for the
  Tauri host, with the same switch labels.
  It also owns `restoreRedirectedUrl` — the app half of the GitHub
  Pages 404 contract (see "The 404 redirect" below).
- **`branding-react`** — the browser UI adapter: `SiteHeader`, `SiteFooter`,
  `BrandBar`, `AppIcon`, `AppLanding`, `AppLandingPage`, and the `branding-react/styles.css`
  layout tokens (`--content-max-width`, `--page-padding-x`, `--header-height`,
  `--radius-pill`, `--prose-max-width`, and the `--shadow-float-panel` used by
  the header's collapsed nav dropdown).
- **`icons`** — not a package: each app's own icon, as a 1024×1024 original,
  and the Python that draws it and scales it for the sites that ship it. The
  Wildflower logo is not among them. See its [README](./icons/README.md).

## The 404 redirect

GitHub Pages serves one `404.html` for every path it has no file for, read
from the root of the site, and every published site (the apex, each app's own
origin, the staging site of the marketing previews) carries the same one:
`branding-core/github-pages/404.html`, which the deploys copy to each site's
root. It probes ancestor directories for an `index.html`, redirects to the
deepest one that answers, and passes the requested path along, site-absolute,
as `?redirect=<path>` (an app-relative route named like the app's own
directory, `pr-7` below a preview's `/pr-7/`, would read as the app root). A
PR preview sits in `pr-<n>/` beside its app's production build, so the first
`pr-<n>` segment is a floor the probe never climbs past: a link into a closed
preview is not found rather than handed to production with a route it lacks.
`not-found-page.test.ts` runs the page's script against both.
`restoreRedirectedUrl(window)` is the other half: each
first-party SPA entry (`apps/medications/medications-web`, `apps/importer-web`,
`apps/fhir-sync-pebble/fhir-sync-pebble-web`, `apps/strength/strength-web`, `apps/watch-lifts/watch-lifts-web`, `apps/server-docs-web`, `apps/authorization/authorization-web`,
`apps/app-catalog/app-catalog-web`) calls it as its first statement,
before the router, the SMART callback check, or the `?server=` read — it puts
the route back in the address bar with `history.replaceState` and drops the
`redirect` parameter, leaving every other parameter and the fragment alone.

`apps/ohif-viewer-web` is the exception: it is a prebuilt bundle with no entry
module of ours, so `config/app-config.js` hand-rolls the same steps. The two
must stay in step — `spa-redirect.ts` is the reference.

A dev server has no `404.html`, and Vite's SPA fallback serves `index.html` at
the deep path itself, so an entry that takes its basename from the path it
loaded at (`apps/launcher/launcher-web`'s `main-web`) would boot under the wrong
basename. `redirectedUrl` is the redirect `404.html` performs, for a server
that knows the basename; `apps/launcher/launcher-web`'s dev-server plugin
(`src/dev-server/deep-link-redirect.ts`) applies it so a dev deep link takes
the same `?redirect=` detour as the published site.

## The app landing page

A SMART app visited without a launch (`apps/medications/medications-web`,
`apps/importer-web` and `apps/fhir-sync-pebble/fhir-sync-pebble-web`, all
through `smart-app-react`'s `SmartAppRoot`) renders `AppLandingPage`. So does
the hosted launcher's landing (`apps/launcher/launcher-web`'s `routes/index.tsx`,
`app="app"`), whose connect menu also carries its "Sign in to …" row for a
server already chosen. `AppLandingPage` is the one page shell: `SiteHeader`
(links resolved `fromApp`), then `AppLanding` inside `main`, then
`SiteFooter`, in a full-height column that keeps the footer at the bottom of
the viewport. A surface passes it the app and its connect menu, and keeps no
page CSS of its own. `AppLanding` takes the app's `AppSectionId`
and its connect menu as children: it lays out the introduction from
`APP_DESCRIPTIONS` on the left (the app name as the page's `h1`, the tagline,
the paragraphs, and a "Read about the rest of the project" link to the app's
homepage anchor via `anchorHref(fromApp, …)`) beside the connect menu on the
right, stacking on phones. The status line is homepage-only: an app someone
has reached is usable. The optional `guide` (a titled, numbered how-to with a
closing note — the Importer's HAR-capture steps) is the reverse: landing-only,
rendered after the paragraphs, never on the homepage. The connect menu's own heading is an `h2` for this
reason.

## The NavContext idea

All chrome components take a `NavContext` that says where the marketing page
lives relative to the current surface (`marketingBase`):

- `onMarketingSite` (`marketingBase: ''`) — anchors resolve to fragment-only
  hrefs like `#built`.
- `fromApp` (`marketingBase: 'https://wildflowerhealth.io/'`) — anchors
  resolve to absolute URLs like `https://wildflowerhealth.io/#built`.

Section links resolve to each app's published origin (`sectionUrl`,
`https://medications.wildflowerhealth.io/`) from every context, so a PR
preview of one app links the other apps' production builds; links within an
app are relative. `navHref` dispatches over the link kind, and the brand link
checks `marketingBase === ''` to choose between `#top` and the marketing
site's URL.

## Consuming the styles

Import `branding-react/styles.css` once at the app root, **after**
`react-tundraish/styles.css` and **before** the app's own stylesheets. The order
only governs override precedence for same-named tokens; the layout tokens'
`var(--space-N)` references resolve at computed-value time whatever the sheet
order. In source mode the `*.module.css` rules arrive through the JS import
chain; in built consumers they are bundled into `dist/style.css` via the
`default` export condition. `branding-react`'s JS entry imports this stylesheet
itself, so an app that renders any of its components gets the tokens without
importing them (the first-party SMART apps rely on this).

## Deploy contract

`APP_SLUGS` in `branding-core/src/site.ts` names each hosted app's origin and
its Pages repository, `wildflowerhealthio/<slug>-web`, whose `gh-pages` branch
holds its production build at the root and its PR previews in `pr-<n>/`.
`scripts/ci/pages-sites.ts` derives each app's site from it, and its tests
hold the sites to it. The core tests pin the slugs.

## Guardrails

- **This slice is Wildflower-specific.** Generic UI primitives belong in
  `global/react-tundraish`; this slice carries the brand identity, link data,
  and layout tokens that only make sense for Wildflower surfaces.
- **`branding-core` is the pure layer.** No DOM, no React, no platform imports.
  `branding-react` depends on `branding-core`, never the reverse.
- **`--header-height` must stay in sync with `.site-header__inner` padding and
  the icon size.** The derivation is `padding-top + padding-bottom + icon-size +
  border = 71px`; see the comments in `styles.css` and `site-header.module.css`.
- **App copy lives in `APP_DESCRIPTIONS`, not in a component.** The homepage
  rows (`built`, `infrastructure`, `dev-tools`) and the apps' landing pages
  render the same entries; editing the copy in one component would fork the
  story. The server-docs row is not a SMART app with a landing page, so its
  copy stays inline on the homepage. The launcher's entry (`launcher`) is the
  reverse: it has a landing page but no homepage row, so it is described but
  left out of `APP_SECTION_IDS`, the homepage's list.
- **`SiteHeader`/`SiteFooter` are the one chrome, used by the homepage and the
  apps.** `apps/wildflower-site/marketing-site-web` consumes them just like the apps do (passing
  `onMarketingSite`); it no longer keeps a page-local header/footer. A change to
  the chrome — header, footer, brand bar, icon, layout tokens — is made once, in
  this slice, and every surface picks it up. Both the homepage and the apps show
  `HEADER_NAV_GROUPS` (grouped links into the apps); only the anchors'
  hrefs differ by `NavContext`. The `SiteFooter` is the minimal "not a company"
  footer (paragraph + contact + mono stamp) carrying `id="note"`; the homepage's
  `app.test.tsx` asserts an element exists for every `MARKETING_ANCHORS` id
  (`#note` among them, plus the anchors `AppLanding`'s "rest of the project"
  links resolve to).
- **`SiteHeader` is static, no backdrop, one hairline.** The app links always
  sit behind a hamburger dropdown, in titled groups. `titleAs`
  picks the element wrapping the brand lockup — `'div'` by default so an app's
  own page heading (and the homepage's hero manifesto) stays the only `h1`; a
  surface whose brand _is_ the page heading passes `'h1'`.

## References

- [slices/AGENTS.md](../AGENTS.md) — slice layering rules.
- [Doc Comments Reference](../../docs/Documentation/Doc%20Comments%20Reference.md)
  — TSDoc conventions.
