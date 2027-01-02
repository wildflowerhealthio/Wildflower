# AGENTS.md — apps/launcher

The **launcher**: the web app that manages a Wildflower server, published at
<https://launcher.wildflowerhealth.io/>, and the packages beside it that only
the launcher uses: the TypeScript halves of the server features it manages
(databases, the request log) and its apps. The app itself is
[`launcher-web`](./launcher-web/AGENTS.md).

Where a feature also has a server half, its Rust crate lives with the server
the host runs, in
[`apps/host/wildflower-server/`](../host/wildflower-server/AGENTS.md).

## Packages

- [`launcher-web`](./launcher-web/AGENTS.md) — the app, published at
  <https://launcher.wildflowerhealth.io/>: cross-origin to the server it signs in to, signing in by SMART
  redirect and holding its session (the server and its bearer) for every
  request. It boots only after the telemetry consent dialog is answered, and
  mounts the settings and route fragments of the packages it composes
  (`routes.config.ts`).
- [`apps-core-js`](./apps-core-js) and [`apps-react`](./apps-react) — the
  launcher's apps: the apps set up on the signed-in server, the Owner's home
  screen as the server keeps it, and launching.
  - **Set-up apps** (`set-up-apps/`): the server's list of clients
    (`GET /authorization/clients`, `authorization-core`'s
    `AuthorizationServerHttpApiClient`, over the session's transport) is the
    one place the launcher learns what apps there are. `setUpAppOf` makes a
    `SetUpApp` (`softwareId`, `clientId`, name, launch page, optional logo) of
    each client registered for a catalog entry (a `SoftwareId`, the one
    definition the home screen holds an app by) that names a `LaunchPage`
    (`initiateLoginUri`: `https`, or `http` to a loopback host, with no
    fragment, `iss` or `launch`, the server's own rule for it); any other
    client is none a launcher can open. A client turned off is still set up.
    Of several clients for one `softwareId`, `readSetUpApps` shows the first;
    `$set-context` refuses to launch any of them (`409`), and the launch says
    so in the server's words. `readServerCatalogSoftwareIds`
    reads the server's own catalog (`GET <FHIR base>/apps`, a `404` reading as
    none) for its entries' ids alone, as the App Catalog reads it: a `fetch`
    with no credentials and no headers at all, so never the session's bearer
    nor the `traceparent` and `b3` headers `HttpClient` propagates by default.
    `SERVER_CATALOG_SOFTWARE_IDS` names its two apps, the App Catalog and the
    Server Docs; `readServerCatalog` reads its entries whole, as the App
    Catalog does. Apps are added to and removed from the server in the App
    Catalog; the launcher adds none but one the server came with and that
    was removed, which Settings offers to restore (`makeRestorableApps`:
    an entry of the server's own catalog no set-up app is registered for,
    with the registration its entry asks for).
  - **The home screen** (`home-screen/`) is one `Basic` the launcher owns on
    the signed-in server, kept as SMART App State: `code`
    `https://launcher.wildflowerhealth.io|home-screen` (the published
    origin, so a preview and production share it), `subject` the absolute
    `<FHIR base>/Person/owner`, and the home screen as versioned JSON in one
    extension's `valueString` (`home-screen-payload.ts`, version 2): an
    ordered list of apps (each by its `softwareId` alone; its name, logo and
    launch page are the server's) and bookmarks (minted id, name, optional
    subtitle, `https` URL), then `keptOff`, the `softwareId`s of the apps
    kept off it (written only when there is one): offered once and declined,
    or taken off it by hand; an item that is no `softwareId` is dropped, not
    the home screen. Adding an app takes it off that list, and an app Home
    finds no longer set up leaves it with its tile, so setting it up again
    offers it again (set up again before any Home page read the list in
    between, it stays kept off). Other launchers, newer ones among them, write the
    same resource, so: at this build's version each entry is read on its own,
    and an entry or property it doesn't understand is kept and written back in
    place; a later version is read-only; an earlier version is an older
    launcher's, shown as such, of which only the bookmarks are read; text
    that is no home screen at all is damaged; only those two may be replaced
    on Home (`startNewHomeScreen`, after a confirmation, keeping an older
    launcher's bookmarks, which is all it keeps of what was stored); Settings'
    reset uses it too, over a home screen this build can show. A write
    changes only the
    home screen's `valueString` and sends every other field and extension back
    as read (`rewriteHomeScreenResource`). An entry's key is an app's
    `softwareId` or a bookmark's id (`entryKeyOf`). `readHomeScreen` searches
    by code and subject and uses the lowest id should there be several;
    `saveHomeScreen` writes over the version read (`PUT /Basic/{id}` with
    `If-Match` built from `meta.versionId`, since the `ETag` header can't be
    read cross-origin), or creates the first with `If-None-Exist`, failing
    with `HomeScreenChangedElsewhere` on a `412` or when a create finds one; a
    write whose answer holds no stored resource reads the home screen again.
    The decisions that join the home screen to the set-up apps are pure, in
    `home-screen-apps.ts`: `makeHomeTiles` (every bookmark, and each app that
    is set up, in the home screen's order), `makeAppsNotOnHomeScreen` (the
    set-up apps it doesn't show, by name), `makeAppsOfferedForHomeScreen`
    (those it neither shows nor keeps off, in the server's order), `makeFirstHomeScreen` (the set-up
    apps the server's own catalog lists, in its order) and
    `withoutAppsNotSetUp`. `setUpHomeScreen` is the first run, whenever no
    home screen is found: it writes `makeFirstHomeScreen` of the server's
    catalog and the set-up apps the page has read. Any app holding a
    wildcard scope can read and write this resource (#2039).
  - **Launching** (`launch/`): `launchSetUpApp` posts HALO's `$set-context`
    with the app's `softwareId` as `appID` and, when the launch is for a
    patient, a `patient` reference to `Patient/<id>`, and answers its launch
    page with `iss` (the signed-in FHIR base, `SignedInFhirBase`, which the
    composing app provides) and the minted `launch` added, nothing else: the
    patient is never in that URL. `readLaunchPatients` lists who a launch can
    be for: the first page (`LAUNCH_PATIENTS_PAGE_SIZE`, 50) of the server's
    `GET /Patient?_sort=family`, read with the session's bearer, so under
    the launcher's `system/*.cruds`. The answer is read with `fhir-r4`'s
    `LoosePatientSearchset`: each match decoded on its own as a
    `PatientMinimal`, so one that doesn't read is left out and counted
    (`droppedEntryCount`, which `readLaunchPatients` hands on beside the
    patients) while the others are kept. The endpoint is the launcher's own
    (`http-api-definition/patients.ts`), as every request of its goes through
    an `HttpApi` client: `fhir-r4`'s typed `Patient` search declares no
    `_sort`, and fails the whole searchset over one patient its strict
    schema refuses.
  - **What the server serves** (`server-support.ts`): `readServerSupport`
    reads the SMART configuration's `registration_endpoint`, through which
    apps are set up on the server (by the App Catalog), so a server without
    one can hold no app to show, and the CapabilityStatement's `set-context`
    operation; a server advertising both has what the launcher needs. Read once a page
    (`apps-react`'s `server-support-query.ts`); a yes is remembered in the
    tab's `sessionStorage` for that FHIR base, a no is asked again on the
    next load. A call that fails later is only that call's failure.
  - `apps-react` is the home screen and the `/settings/apps` pages. The set-up
    apps are one query (`set-up-apps/set-up-apps-query.ts`), stale as soon as
    read, so a page showing them reads them again whenever the window regains
    focus, and on a mount later than its own navigation's (one read per
    navigation: a mount within a second of a read shows what it gave, and a
    mount on a failed read doesn't send it again). A
    failed read is tried once more, not the query client's three times; a
    sign-in that is over, or without the scope, not at all. Each page's loader
    but Home's waits only on the home screen, and starts the rest without waiting on it
    (`readSetUpAppsUnlessServerNeedsUpdate`): what the server advertises
    (remembered for the tab once it is a yes) and, alongside, the set-up
    apps, which no page shows, nor says it couldn't read, until the first has
    answered. Home's loader alone also waits on that read, the first time (until it and what the
    server advertises have each answered or failed once) and for at most a second (`readSetUpAppsWaitingTheFirstTime`), so the loading screen gives way to the
    tiles and not to a Home that is still reading. A read
    that fails after one succeeded keeps the apps already read. A server that
    doesn't advertise what the launcher needs gets one state saying it needs
    an update, the same on Settings → Apps, and nothing is shown of its apps or
    written (`useSetUpAppsReading`); once that is known their read stops, and
    isn't made again. No page depends on the list of clients
    as a whole: while it is unread, or its read failed, Home and Settings → Apps show the home screen's
    bookmarks, no app (nothing names one) and nothing offered to add, and say
    above them "Couldn’t read the apps set up on your server. Try again in a
    moment." with Try again (`SetUpAppsUnreadNotice`), which stays, reading
    "Trying…" and keeping focus, while the list is read again; Home with no
    tile while the first read is under way says "Reading the apps set up on
    your server…"; a sign-in without the
    scope to read it is named by the app's own renderer instead; no failure
    is ever printed as it is; nothing is taken off the home screen; and a
    launch of an app says the apps couldn't be read (or, on a server that
    needs an update, that it needs one). The home screen
    (`routes/_auth/home/`) shows the stored home screen's tiles in its order
    once it is read; beyond that only the first run waits on the server's
    support, and Home's first load for at most the second above. A first run (`home-screen/first-run.ts`, wherever it starts) says
    "Setting up your home screen…". One rule, `homeScreenCanBeChanged`,
    decides whether any page offers to change the home screen: one a newer
    launcher saved shows only that, with a quiet "Check for a newer version";
    one an older launcher saved, or a damaged one, says which and offers
    Start a new home screen, which asks first. The tiles are a
    grid of icons, each name beneath its icon and cut at two lines, as a
    phone's home screen draws them (`-tiles.module.css`): columns sized in
    `rem`, so a larger text size gives fewer, larger ones; the whole tile is
    its link, whose accessible name and tooltip give the name in full, and
    for a bookmark its subtitle after it, which the grid doesn't draw, in
    either mode. A logo that is missing or doesn't load leaves a square
    with the name's first letter (`AppIcon`). An app's tile opens at once
    (`-launch.ts`, here or in a new tab, or through
    `/home/launch/$id` keyed by the entry's key, which opens an entry on the
    home screen, or the App Catalog for Settings' link, and says which case
    any other key is). Opened here, its tile stays pressed until the page
    leaves, or the launch fails or is dropped. Home opens one app at a time in
    its tab, for the patient it shows as picked (`-launching-entry.ts`):
    another launch here, another pick, leaving Home, or its return from the
    back-forward cache drops the launch on its way, which then neither moves
    the tab nor says anything. Unless Home has left and come back, an app's page
    already loading is stopped, and Home's other requests with it; Safari stops
    only a page on the launcher's own site, so an app on another site can still
    open there. A launch into a new tab neither drops one here nor is dropped
    with it, but fails if it is still waiting on the server at such a stop.
    Should the page not leave after all (Stop, or a phone
    opening the page in its own app), the tile stays pressed, and can be
    tapped again. A bookmark is a plain link. Above the tiles, unless
    arranging, Home asks who apps are opened for (`-launch-patient-picker.tsx`,
    `patients-react`'s `PatientRadioGroup` under "Open apps for"): "No
    patient", which a tab starts with, or one of the server's patients, by
    name and birth date. The pick is React state in one
    `PickedLaunchPatientProvider` (`launch-patient/`), which
    `launcher-web`'s `/_auth/home` layout puts over Home and
    `/home/launch/$id` for the signed-in server, whose FHIR base its loader
    reads, keyed by that base. Pages read and change it with `usePickedLaunchPatient`, and a
    launch is handed it (`LaunchContext`'s `launchPatient`) and sends its id.
    Underneath, the provider keeps it in the tab's `sessionStorage` for that
    FHIR base, as the option it was shown as, only so a reload or a sign-in
    round trip keeps it (`picked-launch-patient.ts` alone reads and writes
    it there); never in the stored home screen, so it lasts until the tab
    closes or signs out. Kept text whose `id` is no FHIR id, or is dots
    alone, reads as no pick. A tab that starts with storage of its own
    (right-click → "Open in new tab") starts with "No patient". Only a
    patient whose id a launch can send is offered (`PickableLaunchPatient`,
    `fhir-r4`'s `IdSchema` and not dots alone). The patients read are cached by FHIR base, and a failed read
    is tried once more, as far as the launcher's query client would try it
    at all (never for a 401 or a 403 missing a scope). While
    they are being read Home says so; when they can't be read it says
    "Couldn’t read the patients on your server. Apps still open for …." (the
    patient picked, or "with no patient") with Read the patients again,
    unless an earlier read is still shown; either way the choice still offers "No patient" and the patient already
    picked. A long list scrolls within itself, so the tiles stay in reach,
    and a full page says "Only the first 50 patients on your server are
    listed." Patients the server listed that don't read as a patient, or
    whose id a launch can't send, are counted beneath the list ("1 patient
    on your server can’t be listed here."), never left out unsaid. A server with no
    patient gets a sentence in place of the choice. A bookmark gets no
    patient: nothing is launched for it. Above the tiles, Home
    offers each app set up on the server that the home screen neither shows
    nor keeps off (`-offered-apps.tsx`): its icon, "… is set up on your
    server. Add it to your home screen?", then Add to home screen or No,
    thanks, either answer kept with the home screen, so it is asked once;
    not while arranging. Focus then goes to the next offer, else to the app
    just added, else to the first tile. Taking an app's tile off keeps it
    off too. An app no longer set up
    shows no tile, and is taken off the home screen by a change queued behind
    every other (`home-screen/apps-not-set-up.ts`) that reads the list of
    clients afresh once the home screen it changes is read, so the list is
    never older than that home screen; a read that fails takes nothing off.
    It is tried once per answer of the server, by content (the apps the list
    names and the apps the home screen holds and keeps off), so a save that keeps failing
    is not tried again and again. A refused launch shows the outcome's text under a plain
    sentence and goes nowhere; one refused as not registered reads the list
    of clients again and says the app isn't set up on the server any more.
    The problem is kept in the page's memory, the URL carrying only the
    entry's key, so no link can put words on Home. Every change to the home
    screen on a page goes through one queue
    (`home-screen/home-screen-changes.ts`), each over the one before, and
    shows at once but for a reset, which shows once stored; a
    change from Settings with no home screen yet sets one up first; a failed
    write reads the home screen again; a change made elsewhere first is
    re-read and the Owner told. Arranging and Settings say how many entries
    from a newer launcher are hidden. Settings → Apps opens the App Catalog,
    where apps are added, when it is set up, or says that is where they are
    added; lists the home screen's entries; then lists the set-up apps not on
    it ("Not on your home screen", by name), each with Add to home screen
    beneath its name and host, so a phone's width cuts neither, focus then
    following the app to the list above. An app's row shows its logo; it
    says to tap a bookmark only when one is listed. Then, under "Came
    with your server", each app the server's own catalog lists that isn't
    set up now, with Restore (`-restorable-apps.tsx`): it asks once, then
    registers the app's client again from its entry there (RFC 7591,
    `app-catalog-core-js/registration`'s `addCatalogApp`, over the session)
    and puts it on the home screen; a refusal is said above the list in
    the App Catalog's words, and focus then goes to the home screen's list.
    Last, Reset home screen (`-reset-home-screen.tsx`), offered over a stored
    home screen this build can show: it asks first, saying the apps, bookmarks
    and apps kept off are cleared, and the entries from a newer launcher hidden
    there when there are any, and that apps stay set up on the server; then
    writes the home screen a first run writes (the set-up apps the server's
    own catalog lists, nothing kept off, so Home offers every other set-up app
    again), queued with the page's other changes
    (`useHomeScreenChanges`' `resetHomeScreen`) and over the home screen as
    read once its turn comes (the first run's, when none is stored; one this
    build may not change fails it, as it fails a change). Unlike a change it
    shows only once stored, clearing the failure of an earlier change, and
    focus then goes to the home screen's list. A failed reset is said above
    its button, opening "Your home screen wasn’t reset.", and the home screen
    read again; focus goes back to the button once, when it can be pressed;
    asking again, or the page's next change, clears the failure. Home's new
    start and the reset share `runStartNewHomeScreen` (`first-run.ts`), and
    every write that needs the set-up apps reads them with
    `readSetUpAppsOnPage`. It changes nothing of the apps set up on the
    server.
    The page's "+" adds a bookmark, and a bookmark's page edits or removes it, focus then going
    to the list's heading. Removing a tile in edit mode is announced in a
    live region of its own (dnd-kit's takes only drag announcements); Dismiss
    on a launch notice puts focus back on its tile, on the first tile left
    when that one was taken off, or on the Settings gear when none is left.
    With nothing on the home screen, Home says to add apps in Settings, or,
    with none set up on the server, that apps are added in the App Catalog,
    with a link to its own address opened for this server
    (`appCatalogPageFor`, `?iss=`), as Settings → Apps gives when the App
    Catalog isn't known to be set up. Neither page calls a home screen
    holding apps it can't yet name empty, and a launch that failed because
    the list couldn't be read isn't said again beneath the page's own
    notice. A tile loads its app's
    logo from the host its client named, which sees the reader's IP address;
    logos are sent no referrer. The launcher's walkthrough
    (`-home-walkthrough.ts`) points at the controls carrying
    `walkthroughAnchor` and at the tiles of the App Catalog and the Server
    Docs by their `softwareId`s (`appTileAnchor`), the apps a first run puts
    on the home screen; it waits until the list of clients is read; a step
    whose tile isn't on the page drops out, so with nothing on the home
    screen only the Settings gear's step shows.
- `databases/` — `databases-core-js`, the `/databases` `HttpApi` and client,
  and `databases-react`, the `/settings/databases` screen.
- `request-log/` — `request-log-core-js`, the `/requests` `HttpApi` and client,
  and `request-log-react`, the `/settings/requests` activity page.

## Rules

- **The app composes; the packages beside it own the features.** `launcher-web`
  imports the packages here; none of them imports the app. Within a group a
  `-react` package depends on its `-core-js`, never the reverse.
- **A group is the slice it came from.** Packages that came from one slice sit
  in a folder named for it (`databases/`, `request-log/`), carrying that slice's AGENTS.md and docs; a lone package sits
  directly here.
- **A server-wire change edits both folders.** The OpenAPI snapshot each
  `-core-js` drift test reads is committed beside
  its Rust crate in `apps/host/wildflower-server/`; see that folder's
  AGENTS.md for regenerating one.

## References

- [apps/AGENTS.md](../AGENTS.md) — the rules every app follows
- [apps/host/wildflower-server/AGENTS.md](../host/wildflower-server/AGENTS.md)
  — the Rust halves of the features here
- [Architecture / slice layering](../../slices/AGENTS.md)
