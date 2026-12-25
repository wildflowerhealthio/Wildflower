# strength-web

The first-party Strength SMART-on-FHIR app: a lifter's strength-training program,
the workout due today, and every set they lift, kept on their own FHIR record.
One HTML entry, `index.html`: the app root, which starts a SMART launch its URL
carries (an EHR's `iss` and `launch`, or a lone `iss`), completes the handshake
and renders the app when a callback is in the URL, and shows the standalone
connect menu, where the user picks a FHIR server, on a bare visit.

The screens are [`strength-react`](../AGENTS.md)'s; every
lifting decision — the day due, whether an attempt met its request, where a
load goes next, what a submitted workout and a program start write — is
[`strength-core`](../AGENTS.md)'s. This package is the SMART
shell around them: it reads the record, mints the ids, reads the clock and
writes what core returns.

## Boot structure

The entry runs on `smart-app-react`, the chrome every first-party SMART app
boots through (see [slices/smart-app-react/AGENTS.md](../../../slices/smart-app-react/AGENTS.md)),
exactly as `apps/plots/plots-web` does.

`src/main.tsx` is the `index.html` entry: it imports the design-system
stylesheet module (`react-tundraish/styles`), completes a GitHub Pages 404
redirect, wires the OS colour-scheme listener, opens the page the router runs
over (`smart-app-react`'s `openSmartAppPage(import.meta.url)`: the window's
history, and the served directory read off the entry module's URL as the
basepath), and renders `<AppRoot page={page} />` inside `<StrictMode>`.

`src/app-root.tsx` exports `AppRoot`: `<SmartAppRoot app="strength"
registration={smartRegistration} telemetry={smartAppTelemetry}
basepath={page.basepath}>` around `<App page={page} />`. `SmartAppRoot` shows the telemetry consent dialog first, then
starts a launch the URL carries under a loading line or renders one of the
other two branches (`smartAppTelemetry` in `src/config.ts` names the app's Sentry project
through the `VITE_SENTRY_DSN_STRENGTH_WEB` build variable; see `.env.example`),
owns the single `QueryClientProvider`, and branches, read on mount, on the
URL's arrival — the slim `BrandBar` above `<App />` for a sign-in's return,
the full Wildflower chrome with `APP_DESCRIPTIONS.strength`'s `AppLanding`
beside `ConnectMenu` for a refusal or a bare visit.

## The page

`src/app.tsx`'s `App` completes the handshake under `SmartHandshakeGate`, and
builds the page's router once, over the runtime the gate builds
(`buildSmartRouterContext`), which every read and write runs on. Whose record the
page shows is the path:

- **`/`**: never a page. It replaces itself with the route the launch
  started on, else the launch's patient's page, else the picker (below).
- **`/patients`**: `PatientPicker` ("All patients" first, then every patient
  by name and birth date). A patient opens `/patients/<id>`, All patients
  opens `/workouts`; either is a pushed entry, so Back returns to the picker.
- **`/patients/$patientId`**: one lifter's page, the patient line
  (`PatientChoiceLine`, with a "Change patient" link that pushes
  `/patients`) over `react-tundraish`'s `RouteTabs`: **Today**, **Plan** and
  **Workouts**, each a child route. The bare path opens Today, replacing
  itself in history.
- **`/workouts`**: every patient's completed workouts, read unscoped, under
  the patient line naming All patients. Read-only, with no tab strip: Today
  and Plan write, and a write names one lifter. Only a lifter's page has a
  `StrengthSession` (`src/session/`), the one thing the writes take.

The app's title sits over every page.

### The router and the OAuth callback

The router is TanStack's, over file routes under `src/routes/` (the tree is
generated into the git-ignored `src/routeTree.gen.ts` by the router plugin in
`vite.config.ts`). A path no route names, one under a lifter too, shows the
no-page card under the app's title ("There's no page at …", offering the
picker; the router's `notFoundMode` is `'root'`). The lifter's page's loader
reads the patient first (`smart-app-react`'s `requirePatient`, on the cache
the patient line reads), so an id the server has no patient under (a 404 or 410) shows "This server has no patient …" in place of the page; any other failed read leaves the page up, its patient line saying the
read failed. The page remounts per lifter (`remountDeps` on the patient id),
so nothing one lifter's screens hold carries over to another's, by Back,
Forward or a link. A path param is the string the address bar holds, so an
id such as `1.50` is never read as a number.

The app root is the OAuth redirect target, so the router is built only once
the SMART handshake has completed: by then the handshake has taken `code` and
`state` out of the address bar, and nothing the router does can rewrite a URL
the token exchange still reads. A launch URL never reaches the router at all:
`SmartAppRoot` starts its launch before the app mounts. The callback lands on
`/`, whose redirect (`smart-app-react`'s `appRootRedirect`) replaces it with
the route the launch started on (a deep link such as `/patients/123/plan?iss=…`
reopens that tab), or, with none, `launchStartRoute`'s: the launch's patient's
page, else the picker. The
router is built once for the visit, its context fixed: the page's query
cache, the connection, the runner every read and write goes through, and the StrongLifts 5×5 template id per
lifter, minted the first time it is asked for, so a retried start for one
lifter writes the same id.

The router's basepath is the served directory, read off the entry module's
URL rather than the page's, so a deep link such as `/patients/123/plan` (or
`/pr-<n>/patients/123/plan` in a preview), served by the 404 page's redirect
to the app root and restored there, opens on its tab. The OAuth redirect URI
is the same directory (`SmartAppRoot`'s `basepath`), so a launch from any
route returns to the app root.

### Reads (`src/record/`)

Every search is read to its last page (`fetchAllResourcePages`) and every
resource decoded through `strength-core`'s `Schema`; what does not decode is
counted and said in a banner, never dropped in silence. Withdrawn resources
are left out before decoding, withdrawn and not unreadable: retracted
`Observation`s (`Observation.RETRACTED_STATUSES`), and `entered-in-error`
`Procedure`s and `ServiceRequest`s, which is what a removed workout and the
requests it issued become.

- **The training record** (`readTrainingRecord`, `training-record.ts`), what the app opens on:
  1. The patient's active lifting `ServiceRequest`s
     (`fetchActiveServiceRequestPage`, `category` = `StrengthFeature.TOKEN`, any
     definition), decoded as `ExerciseRequest`s. None → no current program.
  2. The training plan definition they follow is the url the latest-authored
     one instantiates. Then, at once: the lifting `PlanDefinition`s
     (`fetchPlanDefinitionPage`, `topic` = the same token), the one with that
     url picked; the workouts under it (`fetchProcedurePage` with the url); and
     the sets `based-on` each active request
     (`fetchObservationBasedOnOrPartOfPage`).

  Sets are searched per active request, not `part-of` per workout: the
  attempts at the active requests are all `PlannedWorkout.make` judges, and it
  is one search per exercise of the program however long the history, where
  per workout it would grow a search with every workout performed.

- **The workouts** (`readWorkoutHistory`, `workout-history.ts`), read only when a
  Workouts tab or `/workouts` opens: every lifting `ServiceRequest` in any status (`fetchServiceRequestPage`
  — closed requests too, since each workout was judged against the one it
  carried out) and every lifting workout, then the sets `part-of` each
  completed workout — one search per workout the history shows.

### The tabs

- **Today** (`src/routes/patients/$patientId/today/`). With a current program,
  `PlannedWorkout.make` over it, shown by `PlannedWorkoutView`
  (`-workout-due.tsx`). "Submit workout", confirmed first when sets are not
  entered ("10 sets not entered. Finish the workout anyway?"), runs
  `PlannedWorkout.submit` with the launch patient as `subject` and a `mintId`
  from `workoutIdMinter`, and writes the completed `Procedure`, every set's
  `Observation`, and each moved request's closed `current` and its `next` (a
  hold writes nothing) as one transaction; `SubmittedWorkoutView` shows the outcome
  until "Next workout". The sets entered and the workout's start are kept on
  this device until the workout's write succeeds (see "Kept on this device"
  below), so leaving Today, changing patient and coming back, or reloading
  the page opens the workout as it was left, within 12 hours of its start.
  A workout left open on the page for longer takes no more sets: a set
  tapped is not entered, and a line above the workout says so, over a "Clear
  sets" button that starts it again. While Today stays open it can still be
  submitted, ended when a set was last entered or put right; once Today
  closes, by leaving it, a reload or a read of the record that fails, those
  sets are gone.
  "Change weight" on an exercise runs
  `ExerciseRequest.changeLoad` with the load saved (`-use-load-change.ts`)
  and writes the closed request and the one issued in its place in one
  batch; the sets entered for the other exercises stay, and the changed
  exercise, now at another request, has none. A written change keeps its
  workout shown until the record read after it arrives, then shows whatever
  that record plans, a refusal included. With no program, and no unwritten
  workout or change of weight holding one shown (a one-lift program whose
  change half landed reads as none), `StartProgram`
  (`src/start-program/start-program.tsx`) offers StrongLifts 5×5 at
  `StrongLifts5x5.STARTING_LOADS`, and writes the template's
  `PlanDefinition` with its requests in one batch. When the day due has an
  exercise with no active request or several, the refusal is shown above a
  restart of the program at the current loads, which keeps one request per
  lift that has one at that load, revokes any other and starts the missing.
- **Plan** (`src/routes/patients/$patientId/plan/`). `TrainingPlanDefinitionEditor` over the
  current program (or an empty form, which offers StrongLifts 5×5). "Save"
  hands the made training plan definition to `StartProgram`, which starts it
  at the current loads and writes it in one batch with
  `ExerciseRequest.changeTrainingPlanDefinition`'s revoked and started
  requests; Today opens on it. Nothing is written until "Start program", and
  after an edit the start says so above it.

  The editor over the current program edits it in place: the save is under
  that `PlanDefinition`'s id, so under its url, and the workouts and requests
  under the url still count. The day due follows the latest completed
  workout's day if a day of the edited program still has its label, else it
  is the first day. Each lift whose request still asks for the same work
  (its name, load and sets × reps) keeps it, and so its failure count,
  counted against the edited rule; a lift renamed, or whose sets × reps or
  load changed, has its request revoked and a new one started, under its new
  name and with no failure counted; an exercise removed has its request
  revoked, and one added gets a new one. With no program followed, the form
  is a different program, under an id minted when the tab opens: its start
  revokes every active request and begins at its first day. A save that made
  the same program as the current one (`TrainingPlanDefinition.isSameProgram`:
  title, days and how each exercise is run) writes no `PlanDefinition`; with
  no load changed, nothing at all.

  The form is seeded from the program as the record held it when the tab
  opened, and a save replaces that `PlanDefinition`, so the editor checks the
  record each time it is read again
  (`TrainingPlanDefinition.isSameStoredProgram`): when the program changed
  elsewhere, an unedited form seeds itself again from it, and an edited one
  refuses to save, saying so above the buttons, and offers to load the changed
  program in place of the edit. Once saved, the start stays on screen while
  the record holds the program saved over or the one started, or — once its
  write was sent — no program at all, as a start whose revokes landed and
  whose new requests did not leaves it; any other gives the tab back to the
  editor over the program as it is now, saying the edit was not saved, or,
  once a write was sent, that part of it may be. A write carries no
  `If-Match`, so the check is only as fresh as the last read.

- **Workouts** (`src/routes/patients/$patientId/workouts/`).
  `LiftProgressView`, each lift's load over the lifter's workouts, above
  `WorkoutHistoryView`, both over the lifter's workouts read
  (`routes/-workouts-list.tsx`, the read both lists share). The latest
  workout under the program the lifter follows has "Correct" and "Remove"
  under it (`-lifter-workouts.tsx`), and no other workout has either:
  - **Correct** opens `WorkoutCorrectionView` in place of the lists: the
    workout's sets on the reps recorded, changed with Today's set buttons
    and reps row, and under them what each decision becomes. "Save" writes
    what `SubmittedWorkout.correct` returns; "Cancel" leaves the workout as
    recorded.
  - **Remove** asks first, saying how many sets come off the record, each
    load that goes back and the day due again, then writes what
    `SubmittedWorkout.remove` returns. The workout leaves the history, and
    Today plans the workout it planned before.

  When a later workout has started, or the program or a lift's weight has
  changed since, a line under the workout says so in place of the two
  actions; so too when the program was edited in place and no longer has the
  workout's day or one of its lifts. When any part of the workout history could not be read, neither
  action is offered and a line says why: a later workout, or one of the
  latest one's sets, may be among what did not decode. When the training record, which names the program, could
  not be read, that is said above the history, where nothing can then be
  changed; a read that fails later leaves the workouts last read, and a
  correction open over them, in place under the same line. `/workouts` shows the history for every patient without
  `LiftProgressView`, since their lifts would share one scale, and with
  nothing to correct or remove.

### Writes

Every write is one `Bundle`, each resource `PUT` to an id the app minted
(`src/ids/`). A program start and a change of weight are a batch through
`persistBatchBundleOrFail`, which fails unless every entry was accepted. Once it settles, failed or not, the record is read
again, and every screen's controls stay disabled until that lands
(`src/session/use-strength-write.ts`).

A batch's entries land independently, so a failed one may have partly landed;
a transaction may have landed whole and lost its answer. Either way the first
attempt fixes what it writes from — the planned workout, the
reps of each set entered, the workout's start and end and its `mintId`; the
starting loads of a start, the requests it keeps or revokes, its
`mintServiceRequestId` and its `authoredOn`; or the exercise whose load
changes, the load, the next request's id and its `authoredOn` — and a retry
writes from the same, overwriting what landed under the same ids rather than
writing beside it. While a workout's attempt is unwritten its set buttons are
disabled, so the sets shown are the sets a retry writes; a refusal writes
nothing, so it opens them again; while a start's
attempt is unwritten its starting loads are disabled, so the retry keeps,
revokes and starts the same requests. While a change of load is unwritten its
editor stays open on that load, which can be saved again but not edited or
cancelled, and no workout is submitted: the workout shown is the one the
change was made on, whatever the half-written record would plan. The Plan tab
stays on a failed start when the record is read again, so a retry of an edit
writes the edited `PlanDefinition` and its requests again, whichever of them
landed; only that retry converges. A lifter who leaves the tab first leaves
the record as the entries that landed made it, and Today shows it as it is:
the day due by whichever program is stored, and each lift at its own
request's load and sets × reps. So with the edited `PlanDefinition` stored and
a request it changes not, the lift shows its old sets × reps; with the
requests stored and the `PlanDefinition` not, a lift shows the edit's sets ×
reps under a program that says otherwise; an exercise with no active request
or several shows as the refusal above a restart at the current loads, which
restarts the program as stored; and the request of a removed exercise whose
revoke failed stays active, unshown, since no day runs it. Editing the
program again and starting it puts each of these right.

Submitting a workout, and correcting or removing the latest one, is a
`transaction` `Bundle` (`useStrengthTransactionWrite`, through
`persistTransactionBundle`): the server applies every entry or none, so the
record never holds a workout with some of its sets, one withdrawn with its
loads still moved, or two active requests at one lift. It needs a server that accepts a FHIR
transaction of `PUT` entries; one that refuses it writes nothing, and the
page says so above the actions ("The server refused this (…), so
this attempt saved nothing…"). When no readable answer came back, or only a
gateway's `502` or `504`, the server may have applied it, and the page says
the workout may or may not have been saved (`TransactionNotAccepted`). The
Wildflower server authorizes a transaction entry by entry, a `PUT` as an
update of its resource type, so the scopes below cover it.

What the Workouts tab shows is a cached read, which may be minutes old (the
SMART query cache keeps a read for five minutes and does not read again on
focus). So every attempt — "Remove workout" in the question and every
"Save", a retry too — first reads the training record and the workout
history from the server and waits for both, then judges the change on what
that read found and writes what it then makes (`-workout-change.ts`):
`SubmittedWorkout.remove` for the workout as it now stands, or
`SubmittedWorkout.correct` for the reps entered. A workout submitted or a
weight changed elsewhere before that read is refused, with nothing written
("Nothing was changed. …"); so is a workout no longer the latest or no
longer on the record, one whose program was changed on another device
since it was shown, and one the program, edited in place, no longer
matches. A Save is also held to what the lifter saw: when the fresh read
holds other sets for the workout than the form was entered over, or the
program's rules were edited since the decisions were shown, it is refused
once, the page shows the record as read, and the same Save is then judged
anew. A read that fails writes nothing either, and says so. Tapping
"Correct" or "Remove" reads afresh too, with the controls disabled until it
lands, so what is shown and confirmed is current.

A transaction the server is still applying when its answer is lost can land
after the record is read again. Today keeps the attempt and its ids while it stays
open, but a reload, leaving the tab or a read that fails forgets them; if the
record is then read before the transaction lands, the draft is resumed, and
submitting it writes the workout a second time. The workout is then in the
history twice, and counts twice: a lift met in it has two active requests, so
Today refuses to plan and offers a restart of the program, and a lift failed
in it is two failures nearer a deload.

**The window that remains** for a correction or a removal is between an attempt's read and its write, one
request apart: a workout submitted from another device inside it is written
over, leaving that workout's sets against a withdrawn request and two
active requests at the lift. Only a precondition on the write closes it —
`If-Match` on each entry, which `fhir-r4`'s bundle writer does not send.

Every refusal has one sentence, from one function over all of them
(`sentenceOf`), and every failed attempt a place to say its own: a
correction's above its actions, or where its decisions would be when the
record as shown refuses it too; a removal's above the latest workout's
actions, or above the lists when no workout is offered any more.

After a refusal nothing was written, and a correction's sets stay open to
change. After no answer they are disabled until a write is answered — an
attempt that fails before it writes, because its read failed, answers
nothing and leaves them disabled: the retry reads again and meets either the workout as it was, and writes the
correction, or the correction already there, and rewrites each resource as
it is. A correction keeps the ids the workout was written under and mints
only what the workout did not write (`workoutCorrectionIdMinter`, kept
across its attempts): a set past those recorded, as below, and the next
request of a lift the workout had held. When a later read shows the
workout's sets changed elsewhere while a correction is open, the form says
so above its actions and shows the recorded sets at every lift the lifter
had not touched.

Ids are random UUIDs, except each set's `Observation`:
`<procedureId>-<exerciseId>-<setIndex>`, the set index zero-padded to two
digits (more when an exercise asks for 100 sets or more) and the exercise id
cut to keep the id within FHIR's 64 characters (its head and an FNV-1a hash
when it is too long). A workout's sets tie on start, so
`ExerciseSetObservation.sortByStart` orders them by id: these sort in set
order.

### Kept on this device

Today keeps a workout being entered on the device, in `localStorage`: one
draft per lifter and planned workout
(`wildflower.strength.workout-draft.<patientId>.<plannedWorkoutKey>`,
`-workout-draft.ts` in Today's folder), written on every set entered or put
right (`-drafted-workout-view.tsx`). It holds the reps of each set entered,
under the `ExerciseRequest` it was entered against, the workout's start, and
when a set was last entered or put right. `strength-react`'s
`plannedWorkoutKeyOf` names the planned workout: the training plan definition
url, the day, and the latest completed workout it follows.

**Resuming.** Today resumes the draft of the workout it plans while that
workout is under way: within 12 hours of its start, longer than anyone lifts
for and short of the same hour the next day. Any workout logged moves the
latest completed one on, so the next workout has a draft of its own. A weight
changed by hand leaves the workout the same one: the changed lift works at
the request issued in its place, so its sets entered at the old one are not
resumed, and the other lifts' are. So does a plan edit that leaves the same
day due: a lift it reissues loses its sets entered, and the lifts it keeps
resume theirs.

**Removing.** A draft goes once its workout's write succeeds, even if Today
was left while it was written, or when the lifter taps "Clear sets". Every
other one goes when any lifter's Today opens after its 12 hours: that clears
every lifter's past drafts, with any that hold no set or do not decode, and
touches no key but a draft's. While a failed write awaits its retry the draft
stays, as it does when the lifter cancels the ask about sets not entered.

**Two tabs.** A tab on the workout another tab enters a set of shows that set
too, from the browser's `storage` event. While a page stays open and online,
the query cache does not read the record again by itself, so a tab reads it
again when another tab removes this workout's draft, or enters sets at a
request this tab does not plan: a workout submitted there moves this tab on to
the next one, a weight changed there is taken up, and a draft only cleared
there leaves the sets here.

- Sets left overnight in an open tab are replaced when the same workout is
  started again in another tab.
- While a submission from this tab is unwritten, it shows and retries the
  sets submitted, and another tab's change sets off no read. The other tab's
  sets show once the submission is refused, or never if a write of it went
  unanswered.
- After a write that got no answer, submitting the workout in the other tab
  and then again in this one writes it twice (#1967).

A browser that refuses storage keeps no draft, and the page works without
one.

## Scopes

One scope string for the EHR launch and the standalone connect
(`smartRegistration`, in `src/config.ts`):

```text
launch openid fhirUser system/Patient.rs system/PlanDefinition.crus system/ServiceRequest.crus system/Procedure.crus system/Observation.crus
```

`system/` scopes only, with no `launch/patient`: the lifter is picked in the
app, so the authorization server binds no patient to the token, and each
search is scoped with `patient=` (or unscoped for All patients).
`system/Patient.rs` reads the patients the picker lists and the one named
under the title. `crus` is create + read + update + search: every write is an
update to a client-minted id that creates the resource the first time, and the
app never deletes: a removed workout is marked `entered-in-error`. That one string is what the `strength` tile's OAuth client
(authorization server migrations `0019_seed_lifting_app_client`,
`0020_first_party_apps_pick_the_patient` and `0025_rekey_lifting_app_clients`)
and the debug-only `strength-dev` tile's client (`seed_dev_app_clients` in
`authorization-server-rust/src/seeding.rs`) allow, exactly; a test there reads
`src/config.ts` and pins both clients to it.

## Where the bundle is served

`vp build` writes this package's default `dist/`, and that build is served in
one place: **the published site**, at
<https://strength.wildflowerhealth.io/>.
`.github/workflows/deploy-pages-site.yml` publishes `dist/` to the root of the
`gh-pages` branch of `wildflowerhealthio/strength-web`, which Pages serves at
that origin ([apps/wildflower-site AGENTS.md](../../wildflower-site/AGENTS.md)), and
each pull request that changes it previews the same build under
`https://strength.wildflowerhealth.io/pr-<n>/`. The
published page launches standalone against any SMART server that lets it write
these four resource types. Nothing ships on device.

## Registration

`src/config.ts`'s `clientId` is `bdf9fc5cb5a28c6683b49896b0ef8a75` in a
production build and `8467e680a05f1e92e22864e923144e5a` under the vite dev
server — random ids (`openssl rand -hex 16`), not the tile ids — and must equal
the `client_id` of the app row it is launched through — a launch checks the
caller's grant against that client's scopes, and `/authorize` matches the
redirect against that client's registered URIs — and its scope string must
equal the client's allowed scopes.

- **`strength`** is a row (apps migration `0010_seed_lifting_app`, its URL as
  `0016_launch_first_party_apps_at_root` left it, re-keyed by
  `0017_rekey_lifting_app` and `0023_rekey_plots_strength_apps`) launching
  `https://strength.wildflowerhealth.io/?launch={launch}&iss={origin}`.
  Its public
  OAuth client (the authorization server migration `0019_seed_lifting_app_client`, its
  scopes as `0020_first_party_apps_pick_the_patient` left them, re-keyed by
  `0025_rekey_lifting_app_clients`) redirects to
  `https://strength.wildflowerhealth.io/`.
- **`strength-dev`** is seeded in debug builds only, at runtime rather than
  by a migration: a row on the dev server's port
  (`apps-rust/src/dev_seed.rs`) and its client, redirecting to
  `http://localhost:<port>/` (`authorization-server-rust/src/seeding.rs`).

## Running locally

```bash
vp run -F @wildflowerhealthio/strength-web dev     # strictPort, from dev-app-ports.json
```

Open the printed `http://localhost:<port>/`, pick a server on the connect menu,
sign in, and choose a patient (or All patients) in the app. The port has a single source,
`dev-app-ports.json` (`strength-dev`): `vite.config.ts` reads it
through the shared `devAppServer` helper in the root `vite.config.base.ts`.
