// Runtime configuration for the OHIF viewer published at https://ohif-viewer.wildflowerhealth.io/.
//
// OHIF loads this file (`window.config`) before its bundle, so everything here
// is a plain edit-and-redeploy setting: changing it never needs a rebuild of the
// prebuilt viewer that `prebuilt.json` pins. `src/build.ts` lays this file over
// the archive's own app-config.js. Exercised by `src/app-config.test.ts`.
;(function () {
  // This script is loaded as `./app-config.js` next to the viewer's index.html,
  // so its own URL says where the viewer lives. Deriving the router basename
  // from it lets one path-agnostic bundle serve its own origin's root
  // (ohif-viewer.wildflowerhealth.io/) and a PR preview at
  // ohif-viewer.wildflowerhealth.io/pr-N/ alike.
  var script = document.currentScript
  var basename = '/'
  var loopback = false
  if (script && script.src) {
    var scriptUrl = new URL(script.src)
    basename = scriptUrl.pathname.slice(0, scriptUrl.pathname.lastIndexOf('/') + 1)
    loopback = scriptUrl.hostname === 'localhost' || scriptUrl.hostname === '127.0.0.1'
  }

  // SPA redirect: if we arrived via a 404.html redirect (the site's own or
  // ohif-viewer-dist's), restore the original route so the router picks it up.
  // The first-party apps call `restoreRedirectedUrl` from `branding-core`
  // (`spa-redirect.ts`) for this; a prebuilt bundle has no entry module of ours
  // to call it from, so these are the same steps by hand — keep them in step.
  var params = new URLSearchParams(window.location.search)
  var redirectPath = params.get('redirect')
  if (redirectPath) {
    params.delete('redirect')
    if (redirectPath.indexOf(basename) === 0) {
      redirectPath = redirectPath.slice(basename.length)
    }
    redirectPath = redirectPath.replace(/^\/+/, '/')
    var remaining = params.toString()
    var target = basename + redirectPath.replace(/^\//, '')
    window.history.replaceState(
      null,
      '',
      target + (remaining ? '?' + remaining : '') + window.location.hash
    )
  }

  // Loopback = a client no server holds in advance, published site = the client
  // the viewer's App Catalog entry preassigns. A `?client_id=` on the launch
  // URL or the SMART Preferences panel still overrides this.
  var smartClientId = loopback
    ? 'f9866f7b1d0d8505dc65ef4f749664b5'
    : '941de68e6b59eb9dcc32df8ede89e636'

  window.config = {
    name: 'wildflower/app-config.js',
    routerBasename: basename,
    extensions: ['@ohif/extension-dicom-pdf', '@ohif/fhir-viewer'],
    modes: [],
    customizationService: {},
    // An EHR launches `<basename>fhir-viewer?iss=<fhir base>&launch=<id>`, the
    // launch URL of the viewer's App Catalog entry. The FHIR data source below
    // runs the SMART EHR launch and derives its OAuth redirect from the page it
    // was launched on, so the redirect lands back on `fhir-viewer`, the redirect
    // the entry registers. GitHub Pages serves that path through its 404.html,
    // and the redirect restoration above puts it back before the router starts.
    showStudyList: true,
    maxNumberOfWebWorkers: 3,
    showWarningMessageForCrossOrigin: true,
    showCPUFallbackMessage: true,
    showLoadingIndicator: true,
    strictZSpacingForVolumeViewport: true,
    showErrorDetails: 'always',
    investigationalUseDialog: { option: 'never' },
    defaultDataSourceName: 'fhir',
    dataSources: [
      {
        namespace: '@ohif/fhir-viewer.dataSourcesModule.fhir',
        sourceName: 'fhir',
        configuration: {
          friendlyName: 'FHIR R4 server (SMART on FHIR)',
          // No default server: a SMART launch supplies the FHIR base as `iss`,
          // and the viewer's FHIR panel accepts one by hand for standalone use.
          smartClientId: smartClientId,
          // The scopes the EHR launch requests, replacing the extension's
          // built-in default (`patient/*.read` plus two `fhircast/` scopes the
          // Wildflower server does not implement). Read-only: the launch
          // Patient plus the ImagingStudy and DocumentReference searches the
          // FHIR data source issues. `patient/`, because the viewer shows one
          // person: the token reaches only the patient it names, and the
          // consent card asks who that is when the launch names nobody. The
          // image download (`/api/dicom/files/{id}`) accepts the same
          // `patient/DocumentReference` read. `app-catalog-web`'s
          // `catalog-registrations.test.ts` holds this string to the scopes of
          // the viewer's App Catalog entry.
          smartScope:
            'launch openid fhirUser patient/Patient.rs patient/ImagingStudy.rs patient/DocumentReference.rs',
        },
      },
    ],
  }
})()
