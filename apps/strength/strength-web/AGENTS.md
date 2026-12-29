# AGENTS.md — apps/strength/strength-web

Strength, a SMART-on-FHIR strength-training app published to
<https://strength.wildflowerhealth.io/> (package `strength-web`), launched
from the `strength-dev` tile under the vite dev server. See [README.md](./README.md)
for the boot structure, the reads, the tabs, the writes and the scopes.

`apps/plots/plots-web` is the template: the same one HTML entry, relative
`base`, build into the package's own `dist/`, `SmartAppRoot` shell with its own
Sentry DSN, and read-status lines.

## Layout

`src/` keeps the entry and the root at its top: `main.tsx` (the `index.html`
entry), `config.ts`,
`app-root.tsx` (the package export), `app.tsx`, the router (`router.ts`, and
`router-context.ts` with `useStrengthContext`, the one hook the routes read
it through), and the app-wide `clock.ts`. Everything else is a folder per
screen or concern:

- `routes/` — the TanStack file routes (the tree is generated into the
  git-ignored `src/routeTree.gen.ts`). `__root.tsx` puts the app's title
  (`AppTitle`, `src/app-title.tsx`) over every page, with the no-page card
  (`smart-app-react`'s `NoPageCard`) for a path no route names;
  `index.tsx` is `/`'s redirect; `patients/index.tsx` the picker;
  `workouts/` every patient's workouts. `patients/$patientId/route.tsx` is
  one lifter's page (the patient line, `-patient-status.tsx`, over
  `RouteTabs`), its loader reading the patient and its no-patient card
  (`NoPatientCard`) saying when the server has none; `-lifter-tab.tsx`'s `LifterTab` is the
  lifter's training record read, under Today and Plan. Each tab is a folder
  under it, `today/`, `plan/`, `workouts/`: its `route.tsx`, the
  `-`-prefixed files only it uses (Today's `-workout-due.tsx`, the entry view that
  keeps a draft, `-drafted-workout-view.tsx`, the draft, `-workout-draft.ts`, and `-use-load-change.ts`, the write behind "Change
  weight"; Plan's `-plan-editor.tsx`),
  and its `-route.test.tsx`. `-workouts-list.tsx` is the workouts read both
  the Workouts tab and `/workouts` show, each handing it to
  `WorkoutHistoryView`, whose set times and rests are core's
  (`PerformedWorkout`); Workouts' `-lifter-workouts.tsx`
  is a lifter's lists with the latest workout's correction and removal, and
  `-workout-change.ts` what such a change writes, judged on one read of the
  record.
- `start-program/` — `StartProgram`, the start of a training plan definition
  the Today and Plan tabs share, with what it writes
  (`training-plan-definition-change-resources.ts`). The loads both tabs have
  it suggest are `ExerciseRequest.currentLoadsOf`'s.
- `record/` — the lifter's record and its reads: `training-record.ts`
  (`readTrainingRecord`), `workout-history.ts` (`readWorkoutHistory`), the
  paging and decoding both share (`read-every-page.ts`), `UnreadableCounts`,
  the two reads as queries under the lifter's key (`record-queries.ts`),
  and the notices that say what could not be read (`TrainingRecordNotices`,
  `UnreadableNotice`).
- `session/` — `StrengthSession` (one launch, for one lifter: what every
  write takes) and the write hooks every screen writes through
  (`use-strength-write.ts`).
- `ids/` — the ids the app mints: `mintResourceId`,
  `exerciseSetObservationIdOf`, `workoutIdMinter`,
  `workoutCorrectionIdMinter`, `serviceRequestIdMinter` and
  `strongLiftsPlanDefinitionIdMinter`, one per file.

One component per file, named after it in kebab-case (a route's component
lives in its `route.tsx`). A styled component has
its own CSS module beside it, BEM-named as `strength-react`'s are: the block is
the file's name, read as `styles['block__element']`. Tests sit beside what
they cover.

## Rules

- **Compose; decide nothing.** The app wires `strength-core` and
  `strength-react` together and owns only the SMART shell, the reads, the ids,
  the clock and the writes; the patient pieces are `smart-app-react`'s
  (`PatientPicker`, `PatientChoiceLine`, `requirePatient`,
  `launchStartRoute`, `appRootRedirect`). The day due, the
  progression, what a submission or a start writes, and every check on a
  training plan definition or a starting load are core's
  (`PlannedWorkout.make` / `submit`,
  `ExerciseRequest.changeTrainingPlanDefinition`); every value is read with
  core's getters.
- **Pass the narrowed FHIR resource.** Reads decode into
  `TrainingPlanDefinition.Type`, `ExerciseRequest.Type`,
  `WorkoutProcedure.Type` and `ExerciseSetObservation.Type`, and those are
  what the screens take and the writes send — never a copy of their fields.
- **Count what does not read.** A page entry that does not decode, and a
  resource core's `Schema` refuses, are counted per type
  (`UnreadableCounts`) and said in a banner. Withdrawn resources (retracted
  `Observation`s, `entered-in-error` `Procedure`s and `ServiceRequest`s) are
  filtered before decoding and not counted.
- **A write needs a lifter.** Only a lifter's page (`/patients/$patientId`)
  gets a `StrengthSession`, and every screen that writes takes one, so "All
  patients" cannot reach a write: it is `/workouts`, read unscoped, with no
  Today or Plan. Queries sit under `strengthKeyOf` of the patient scope
  (`null` for All patients).
- **Route only after the handshake, once.** The app root is the OAuth
  redirect target, so `App` builds the router (`StrengthRouter`) under
  `smart-app-react`'s `SmartHandshakeGate`, by when the handshake has taken
  `code` and `state` out of the URL: nothing the router does may rewrite a
  URL the token exchange still reads. It runs over the `SmartAppPage`
  `main.tsx` opens (`openSmartAppPage`: the window's history and the
  basepath), and is built once for the visit, its context fixed (the SMART
  router context over the gate's runtime — query cache, connection,
  `runAuthed` — and the StrongLifts template ids);
  `/` redirects to the route the launch started on, else
  `launchStartRoute`'s; see
  "Routing a SMART app" in
  [slices/smart-app-react/AGENTS.md](../../../slices/smart-app-react/AGENTS.md).
- **The patient is the path's.** A lifter's routes sit under
  `/patients/$patientId` and every patient's at `/workouts`; the picker is
  `/patients`, which "Change patient" pushes, so Back closes it, and Back
  from a choice returns through the picker to the patient before. A patient
  change is a navigation in the same router, and the lifter's page remounts
  per lifter (`remountDeps`).
- **Every write is to minted ids, and refetches when it settles.** A start or
  a change of weight is one transaction, as a workout is (below), never a
  batch: half of one leaves requests closed with none in their place, which
  reads as no program. Each invalidates the lifter's queries on success and failure alike; `useStrengthWriting`
  disables every screen while any write is pending (`src/session/`). A retry
  reuses what the first attempt fixed (`WorkoutAttempt`, `StartAttempt`), so
  its ids match, once a write of it went unanswered: what it writes from, a
  workout's sets or a start's loads, is then disabled. A refusal wrote nothing,
  so those open again and the next attempt is a new one.
- **Submitting, correcting or removing a workout is one transaction.**
  `useStrengthTransactionWrite` writes what `PlannedWorkout.submit`,
  `SubmittedWorkout.correct` or `remove` returns through
  `persistTransactionBundle`, failing with `TransactionNotAccepted` (whose
  message the page shows) unless the server accepted it whole. So a submission
  forgotten by a reload leaves no part of a workout: all of it is on the
  record, or none and the draft is resumed. (A transaction still being applied
  as the page reloads is the exception; see README, Writes.) The record a correction or a
  removal starts from is a cached read, so each attempt, a retry too, first reads the training
  record and the workout history afresh (`record/record-queries.ts`) and is
  judged and made from that read (`-workout-change.ts`), never from what the
  page or an earlier attempt worked out; a read that fails, or a refusal,
  writes nothing. What stays open is the request between that read and the
  write, which only `If-Match` would close. Neither action is offered while
  any of the history is unreadable. Every refusal is worded by
  `sentenceOf` there, exhaustive over the `Refusal` union, and nowhere
  else: add a refusal and it does not compile until it has its sentence. A
  Save is refused once when the read finds the workout corrected, or the
  program's rules edited, since the form showed them (`CorrectionShown`).
  The route test's opening comment tables every case of another device
  changing the record, and of an attempt's end, against its test: keep it
  true. A correction's sets are fixed from a write that went unanswered
  (`TransactionNotAccepted.mayHaveBeenWritten`) until a write is answered. Never
  write any of the three as a batch: a part-landed one reads as a valid record
  that plans the wrong workout. The two actions sit on the latest workout of a lifter's Workouts
  tab only; whether it can still be changed is core's to say.
- **A workout being entered is kept on the device.** Today keeps a draft per
  lifter and planned workout in `localStorage` (`-workout-draft.ts`, through
  `@effect/platform`'s `KeyValueStore`), decoded through its `Schema` on every
  read, under a key naming the lifter and `strength-react`'s
  `plannedWorkoutKeyOf` (the plan url, the day and the latest completed
  workout, so a workout at held loads is another one and a weight changed by
  hand is not; its sets are kept by `ExerciseRequest`, so the changed lift's
  are let go). It is resumed within 12 hours of its start
  (`WORKOUT_UNDER_WAY_FOR`, read against the `now` it is passed), and removed
  once the workout's write succeeds, by the write's own `onWritten`
  (`useStrengthTransactionWrite`), which runs even after Today unmounts. Past
  drafts, every lifter's, go as Today opens (`removePastWorkoutDrafts`).
  `DraftedWorkoutView` holds the entry `PlannedWorkoutView` shows: past the 12
  hours it takes no more sets, and a workout then submitted ends when a set
  was last entered, so none is ever written spanning days.
  Storage refused never breaks the page. The lifter's
  record itself is never kept there.
- **Set ids sort in set order.** `exerciseSetObservationIdOf` zero-pads the
  set index and keeps the id within FHIR's grammar; change it only with its
  property tests.
- **Scopes match the clients.** `STRENGTH_SCOPE` is the one string both
  launches request — `system/` only, no `launch/patient`; the `strength` and
  `strength-dev` tiles' OAuth clients' `allowed_scopes` must equal it
  (authorization server migrations `0019_seed_lifting_app_client`,
  `0020_first_party_apps_pick_the_patient` and
  `0025_rekey_lifting_app_clients`, and `STRENGTH_DEV_SCOPES` in
  `authorization-server-rust/src/seeding.rs`, whose test reads `src/config.ts`). A
  change here is a new authorization server migration and a dev-scope edit too.

## Testing

- The screens are driven end to end through the app's router
  (`StrengthRouter`) over `fhir-r4-in-process-server`, which
  `fake-fhir-server.test-helpers.ts` wraps with
  `fhir-r4-in-process-server-test-helpers` to log requests, refuse entries of a
  `Bundle` (a batch's entry alone, a transaction whole), fail searches, hold
  writes, and lose a write or its answer in transit. It pages every search two
  matches at a time, and its transport notes the token each write carries. The
  real `smartRuntimeFor` the `fhir-r4-react/smart` readers read through, and the
  real `persistTransactionBundle` writes through, run over it. Seeded records
  are built through `strength-core`'s `make`s and `PlannedWorkout.submit`, and
  what lands is
  decoded back through core's schemas (`strength-app.test-helpers.ts`, whose
  `mountStrengthApp` opens the page at a route). Each tab's test sits in its
  route folder (`routes/patients/$patientId/today/-route.test.tsx`, …) and
  each other feature's in its folder (`record/training-record.test.tsx`,
  `session/use-strength-write.test.tsx`, …); `routes/-root.test.tsx` drives
  every tab to check the scopes cover each read and write, where a lifter's
  bare path opens, the tab links, an id such as `1.50` in the path, the
  remount across lifters, the no-page card (at the root and under a
  lifter), the no-patient card, and every patient's `/workouts`;
  `app.test.tsx` drives `App` over a stubbed handshake
  — the launch landing on the picker or its patient's Today, a pick, "Change
  patient" and Back, and All patients opening `/workouts` in the same router
  and Back through the picker. `RouteTabs`'s browser APIs are stubbed with `react-tundraish`'s
  `stubRouteTabsBrowserApis`.
- `routes/patients/$patientId/today/-workout-draft.test.ts` — property
  tests: a draft reads back up to 12 hours from its start, and a read removes
  nothing; a draft is written over or removed for no other lifter or planned
  workout; one that does not decode reads as none; past drafts are removed,
  whoever's, and no key but a draft's; and a store refusing every call reads
  as no draft without failing. A page left open
  overnight is driven in Today's `-route.test.tsx`.
- `ids/*.test.ts` — property tests: set ids are FHIR ids and sort in set
  order, long exercise ids stay apart, and a minter names one resource with
  one id on every call.
- `app-root-routing.test.tsx` — the real root, app and router over the
  address bar, with `authorization-core`'s sign-in stubbed: a launch URL still launches, at the
  root or a nested route, redirecting to the app root; the callback URL is
  left alone until the exchange completes, then the page opens the launch's
  patient's Today; and a launch from a lifter's Plan reopens it.
- `app-root.test.tsx` — that `AppRoot` mounts the shared shell as Strength
  (the landing `h1` is `APP_DESCRIPTIONS.strength.name`), reporting to its own
  Sentry project; the shell itself is tested in `smart-app-react`.
- `app-root-demo.test.tsx` — the connect menu's demo (`openDemo`) opens the real
  app on the published people, and starts a program and submits a workout for
  one, with no request but the snapshot's.
- `main.test.tsx` — the Pages 404 redirect is completed before anything reads
  the URL.

## References

- [apps/strength/AGENTS.md](../AGENTS.md) — the Strength packages this
  app composes.
- [apps/plots/plots-web/README.md](../../plots/plots-web/README.md) — the template.
- [slices/fhir/AGENTS.md](../../../slices/fhir/AGENTS.md) — `fhir-r4-react/smart`'s
  paged reads.
- [apps/AGENTS.md](../../AGENTS.md) — the rules every app follows.
