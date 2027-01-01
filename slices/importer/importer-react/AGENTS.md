# AGENTS.md — slices/importer/importer-react

The browser UI adapter of the importer slice, and its **shell**: the whole
flow from choosing files to writing their import plan, plus the React half of
the closed format registry. One surface a host app mounts, reading the authed
runner out of router context:

- **`ImporterScreen`** — gather a **staged batch** at Choose files (files
  from this device dropped or chosen over as many drops and dialogs as the
  reviewer likes, and source files already on the FHIR server ticked), read
  it into an **import plan** against the existing records with Continue,
  review the plan on the import plan page, and write it as one transaction.

The read and the plan — splitting a batch by the format that claims each
pick, running each format's `decode`, finding the records' candidates on the server,
suggesting a choice per record and resolving the plan — are `importer-core`'s,
and pure but for the server's searches and reads. This
package is the React state, the views, and the write around them.

The anonymize surface is the anonymizer's shell
([anonymizer-react](../../anonymizer/anonymizer-react/AGENTS.md)), not part of
this package. This package exports `ServerSourceFileList` — the
uploaded-source-files pick source with its own selection and **Use as
source** action, spanning every registered format's source
files (HAR, LifeLabs PDF, DICOM) — which a host passes into that shell's
`serverSource` slot. It also exports `ImporterWalkthroughAnchor`, the
`data-walkthrough` values (`walkthrough-core`'s `walkthroughAnchor`) on the
source picker's controls, which a host's first-run walkthrough points at; the
walkthrough itself is the host's.

## Layering

`importer-react` is an adapter and follows the rule in
[slices/AGENTS.md](../../../slices/AGENTS.md): it depends on its sources, never the reverse.
It depends on `importer-core` (the importer registry, `FindCandidates.findCandidatesOnServer`,
the import and its machines, `ImportMachine`, `ReviewMachine`,
`PlanningMachine.Environment`, `Review`,
`SettingsStatus` and `settingsStatusOf`, `DecodeDiagnostics` and
`DecodeDiagnosticsText`, the match's `FindCandidates.Failure`, why
planning failed (`PlanningFailure`), the write's
`WriteFailure`, and the import
plan the components read: `ImportPlan`, `PlanTotals`, `ImportWrite`,
`IncomingRecord`, `RecordChoice`, `RecordReview` and `recordReviewOf`,
`possibleMergesOfRecord`, `possibleMergeIntoPicked`; its tests build records,
plans and record reviews with `importer-core/testing`, and answer
questions with `decode-diagnostics`, a dev dependency), `importer-fundamentals` (the `PickedFile` vocabulary and
`FormatDecode`),
each format's React package for its settings picker only
(`lifelabs-pdf-importer-react`, `dicom-importer-react`; HAR has no settings and
no React package), the settings types of `lifelabs-pdf-importer-core` and
`dicom-importer-core` and `fhir-ca-infoway`'s province names, which the line
beside a file set's Settings words, `fhir-r4` (the typed client,
`HumanName` and `FhirResourceSchema`, which the JSON editor encodes and decodes through), `fhir-r4-react` (the authed runner and the slice runtime layer),
`positioned-text-web` (the pdfjs `PositionedTextExtractor` layer the read runs
under), `react-kitchen-sink` (`cn`, `prefersReducedMotion`, `afterNextPaint`, `useLatestAsRef`, and
`useSubscribable`, which reads the machine's state), `kitchen-sink`
(`Machine`, which runs the import's machine) and
`react-tundraish`. It names no format's core package and no
`web-trace-core` at runtime — HAR fixtures in `screen-fixtures.ts` are the
only place `http-archive` and `web-trace-core` appear at all.

The seam between this package and a format is its **`FileImporter`** (reached
through `importer-core`'s registry) and the import's machines: their side
effects, run by `ImportMachine.handleSideEffect`, read the picks (no writes) into each
claimed format's file-set records, match them against the server and plan
them, and send the review's `ImportWrite.Ready` resources as one
`persistTransactionBundle`. If a
component needs more than those expose, widen them rather than reaching around
them.

**Presentation and interaction only.** Nothing here parses a file, mints or
encodes a source file, runs response kinds, or writes resources. The parsers, the
source-file mint, `decode` (including each format's recognition),
and the batch machinery all live below this package; it drives them and
reimplements none.

## The registry

`src/registry.ts` is `importer-core`'s closed `format → FileImporter` registry
with the React part a format contributes — its `SettingsPicker` and
`settingsLineOf`, what its settings say on one line, for a format that has
settings (both words in `plan/wording/plan-text.ts`) — attached to each entry by `withComponents`, a
**spread**, not a subclass: a
`FileImporter` is a plain record with no prototype, so the spread is total and
a field added to it cannot be silently dropped on the way through. The importer
half is registered in `importer-core/src/formats/registry.ts`; this file is the single
edit point for a format's UI. **`FormatWithComponents<K>`** — named for what it
adds, and defined as `importer-core`'s `BoundFormat<K>` intersected with the settings slot rather than restating it — keeps per-format concrete types against
`FormatSettings[K]`, so a picker typed against another format's settings fails
to compile here. The slot is conditional per format (`SettingsSlot<K>`):
forbidden for a format whose `FormatSettings` entry is `null`, required for
every other, so a format with settings that is missing its picker or its line
fails to compile too. `har`, `lifelabs-pdf`, and `dicom` are registered; `har` has no
settings, so its entry is core's, unchanged.
This module exports **only what it adds**: `formatKinds`, `FormatKind`
and `FormatSettings` are `importer-core`'s and are
imported from there directly, so each has one route. There is no format-specific review UI slot: the
import plan page shows every format the same way, from its records.
The importer has no HTTP wire union to derive, so there is no separate
`importer-registry` package.

## Module layout

- **`src/importer-screen.tsx`** — the flow, top to bottom: one exhaustive
  `Match` over the import's state, its phase (`useImportMachine`), under
  react-tundraish's `StepIndicator`, which marks the step the phase is a
  part of (`stepOf`, one exhaustive match: Picking, Planning and Failed are
  Choose files, Reviewing is Plan, Writing and Done are Import). Its words
  are `src/importer-screen-text.ts`'s. When the step changes, and not on
  first render, focus moves to the current step (the indicator's
  `currentStepRef`, through react-kitchen-sink's `useValueChangeEffect`),
  so a screen reader announces it and focus is not left on the Continue
  or Import that the change took away or disabled. Focusing it scrolls it
  into view when it is out of view. Back at the plan from a write that
  failed (Reviewing holding `lastWriteFailure`, `isBackFromFailedWrite`)
  the step is not focused: the write failure notice takes focus as it
  mounts. The plan page otherwise moves no focus and scrolls nowhere of its
  own on arrival: it opens at the window's scroll position from Choose
  files.
  Picking, Planning and Failed are one `ImportFilePicker`, Choose files,
  told where the read of its batch is (`readStatusOf`: `NotAsked`,
  `Reading`, or `Failed` with its `PlanningFailure`): while reading, its Continue is
  busy, with **Cancel import** (`startOver`, its `onCancelImport`) before
  it, the way out of a read that does not answer, which it aborts; a
  failed read is a danger `Notice` above its lists, worded by the
  `PlanningFailure` (`readFailedMessage`): the files could not be read,
  took too long to read on this device, their records could not be
  matched against the server, the server did not answer in time, the server
  found more records than this app can read from it, or the
  server holds a record this app cannot read, named by its `Type/id`. The batch
  is still there to fix and send again. Reviewing, Writing and Done are
  one `ReviewedPlan`, at
  the same place for all three, under the import's actions
  (`ImportActionsContext`). Every message of the flow that is a notice is
  react-tundraish's `Notice`, so it looks and announces as an
  `ErrorBanner` does. The screen holds the **staged batch**
  (`sources/staged-batch.ts`, React state only: the import's machine never
  sees it), so it outlives the picker. **Cancel import**, at the plan or
  while its batch is read, is `startOver` and comes back to the batch that
  was read; **Import more files**, after a
  write, empties the batch and then starts over, and is the screen's
  handler, passed to `ReviewedPlan` and on to `WriteCompleteNotice`.
  It reads everything from router context (no props).
- **`src/use-import-machine.ts`** — `useImportMachine`, the import the
  screen holds, beside its one caller. It runs `importer-core`'s
  `ImportMachine` in a kitchen-sink `Machine`. What every event does at
  every phase is `ImportMachine.apply`'s, described in importer-core's
  AGENTS.md. The hook makes one machine for as long as the screen is
  mounted, from `ImportMachine.initial`, in a lazy `useState`. Making it
  runs nothing, so StrictMode's second call of the initialiser handles no
  side effect. It reads the state with `useSubscribable(machine.state)`.
  - **Actions** (`ImportActions`). Each is named for the event it
    delivers, and delivers it with `useEffectAction`'s runner (below).
    The reviewer's deliver the Review machine's events, wrapped in
    `ImportMachine.Event.ReviewMachine`, and are taken only at Reviewing:
    `makeChoice(keys, choice)` `ChoiceMade`, `resetChoices(keys)`
    `ChoicesReset`, `pickExistingRecord(key, existing)`
    `ExistingRecordPicked`, `takeBackSamePersonAnswer(key)`
    `SamePersonAnswerTakenBack` (the answer of the same-person question
    asking about the record under `key` taken back in one step, the
    combined record's JSON it made included), `setRecordEdit(key, edit)`
    `RecordEditSet` (an edit, or `None` to take the record's edit away) and
    `askToWrite()` `WriteAsked`. The four choice actions are
    `choiceActionsOf`'s, the one place their arguments become an event
    (`ChoiceChangeEvent`): each
    builds its event and delivers it through `changeChoices(change)`,
    which the actions also expose so the provider can deliver the event it
    asked about. They return a
    `Promise<ChoiceChangeOutcome>`: `Changed` once the change is
    delivered, or `Cancelled` when the reviewer cancelled the page's
    confirm. A control the change takes away moves focus on `Changed`;
    every other caller ignores it with `void`. One more answers a
    same-person question: `answerSamePersonQuestion(answer)`
    `SamePersonAnswered`, every choice of the answer, where the one person
    goes included (core's `OnePerson`), in one step. The rest
    deliver the import's own: `pickFiles(picks)` `FilesPicked`,
    `changeSettings(format, fileSetIds, formatSettings)` `SettingsChanged`
    (the settings of the file sets of `fileSetIds`, each of `format`; a
    section's picker passes its own file set's id alone),
    `askToReadAgain()` (the not-applied notice's Try again)
    `ReadAgainAsked` and `startOver()` `StartedOver`. The screen provides
    them to the review on screen through `plan/import-actions-provider.tsx`'s
    `ImportActionsProvider` (into `plan/import-actions-context.ts`'s
    `ImportActionsContext`), whose choice actions ask first when a change
    removes edits (below), and every
    component of the review that calls an action reads it there with
    `useImportActions()`, which throws outside the screen's review: a row,
    a card, a group's menu, the existing-record picker's pick, the record
    sheet's choice, the write bar, a file set's Settings and the page's Cancel
    import. What changes with a
    choice or a phase stays a prop: the review, the plan, the rows, groups
    and entries, the possible merges, the settings, their status, the
    choices and edits not carried over and the write's failure. Rows and cards are memoised over props equal in value, and a
    context whose value changed with a choice would render every row and
    card that reads it again; the actions object is the same from render to
    render, so reading it renders none again. Whether the write is in
    flight changes with the phase alone: `ReviewedPlan` provides it
    (`plan/write-in-flight-context.ts`'s `WriteInFlightContext`, `true` at
    Writing), and each component that is disabled, busy or gone while the
    write is in flight reads it with `useWriteInFlight()`, which throws
    outside the screen's review: the summary's kicker, a card, the records
    decided automatically, the write bar's Import, the record sheet's
    choice, changed fields and edit links, the settings-not-applied
    notice's Try again, and the page's Cancel import. `ImportFilePicker`, before the
    review, takes `pickFiles` as its `onContinue`.
    An action returns before its event is applied: the
    event is applied after the action returns, never inside it. The
    machine applies its events one at a time, so two actions in one tick
    compose, each seeing what the one before left. A delivery that dies
    is logged with `Effect.logError`, and the hook throws what it died of
    on its next render (`Cause.squash`), so the nearest error boundary
    shows it. An app that mounts the screen puts a crash-reporting
    boundary around it, as `importer-web`'s Import tab does, so it is
    reported too. A delivery dies when an apply throws, as resolving a plan
    does on a defect, or when a side effect's handler dies. The machine's
    state then stays where the last apply left it, which can be a state
    that waits on an answer that will not come.
  - **Side effects.** The machine's handler
    (`handleSideEffectThroughAuthedRunner`) requires `SideEffectServices`,
    a `Context.Tag` holding the authed runner and the query client. Each
    action provides the `runAuthed` and query client of the render that
    built it (the actions are a `useMemo` keyed on the machine and the
    runner, whose layer is keyed on `runAuthed` and the query client), so a new runner or query client makes no new
    machine, and the actions built with it provide it from then on. A
    chain of side effects runs on the services of the action that began
    it. The handler runs each side effect with
    `ImportMachine.handleSideEffect` over this package's `formatRegistry`
    and `FindCandidates.findCandidatesOnServer` and `FindExternalReferenceTargets.findExternalReferenceTargetsOnServer` (`PLANNING_ENVIRONMENT`), under the pdfjs
    layer and the reader's own time zone (`DateTime.layerCurrentZoneLocal`),
    through `runAuthed`. The machine gives each side effect once,
    so each is run once. When the runner's promise rejects, the rejection
    is logged as the cause (`Effect.logError`) and the side effect is
    answered with `ImportMachine.failedAnswerTo`: a read ends at Failed, a
    read again ends with the import at Reviewing and the review as it was,
    and a write goes back to Reviewing as `Unanswered`. A run that outlasts
    its time limit is answered as failed by `importer-core`'s handlers
    (`PlanningMachine.READING_FILES_TIME_LIMIT`, `PLANNING_BATCH_TIME_LIMIT`
    and `WritingMachine.WRITING_RESOURCES_TIME_LIMIT`), a read or a plan
    as timed out (`ReadingTimedOut`, `MatchingTimedOut`) and a write as
    `Unanswered`, or `NotSent` while it still reads before sending
    (`READING_LITERALS_CREATED_TIME_LIMIT`), so a server that never answers does not hold the screen. After a write,
    answered or rejected, the handler invalidates the
    source-file list and the server records, since it may have landed.
    Each action delivers its event through `react-kitchen-sink`'s
    `useEffectAction` with `interruptOnUnmount`, over a layer of the
    render's `SideEffectServices`, and the handler passes the run's abort
    signal to `runAuthed` (`{ signal }`).
  - **Aborting work in flight.** An event that replaces or drops a read
    or a plan under way gives `Machine.AbortRunning` (`ImportMachine.apply`
    decides which). The machine interrupts every handler still running,
    without waiting for any, and the run's abort signal stops its
    requests, so it sends the server nothing more. A write's run is
    uninterruptible, so no abort stops one: a write in flight when the
    import starts over lands, and the queries are invalidated. An answer
    that comes in anyway changes nothing, as the import no longer waits on
    it.
  - **Unmount.** When the screen unmounts, every delivery in flight is
    interrupted, and no answer is applied after it. A read or a plan in
    flight is stopped, its run aborted through its signal, so a read is
    followed by no plan against the server. A write's run is
    uninterruptible: a write in flight lands, and the source-file list and
    the server records are invalidated; the interruption takes effect
    after it. StrictMode's unmount and mount again, before any action, has
    nothing in flight to interrupt.
  - The hook returns `{ state, actions }`: the state itself
    (`ImportMachine.State`: its phase), and the actions, one object while the authed runner and
    the query client stay the same from render to render, so the context
    that holds them gives a memoised row or card nothing new. A choice
    still renders every row and card again, since it gives a new plan. It builds no review. Its tests, under
    StrictMode, pin one actions object through a choice, a settings
    change, a read again and an import, an edit put on the record under
    its key and taken away again, one transaction
    for one Write asked (a new runner while the write is held), the
    machine kept and the next action run through a new runner, the queries
    invalidated on the query client of the render whose action started the
    write, one read for one pick, a rejected run logged, a rejected read
    ending at Failed, a rejected read again leaving the review as it was,
    a rejected write back at Reviewing as `Unanswered`, the queries
    invalidated after a write either way, a read the unmount interrupted
    aborted with no search after it, a write in flight at the unmount
    landed with the queries invalidated, and a delivery whose apply
    throws logged and thrown once to the nearest error boundary.
- **`src/plan/`** — the import plan page. Its files sit in a folder per part
  of the page, each named for what it holds: `summary-card/`,
  `manual-inspection-records/` (the records a person inspects, as cards: those with no choice, or a choice that needs their eyes, one
  `manual-inspection-record-card/` each, and one `same-person-question-card/` for several that may be one person), `write-bar/` (the Import these records section and its write bar), `automatic-choice-records/` (the records the importer chose
  for, as rows: `people-section/`, `file-set-section/`,
  `resource-type-group/` and `automatic-choice-record-row/`), `record-sheet/`
  (one folder per section of the sheet, `details/` among them),
  `existing-picker/` (the existing-record picker, its search, its query and
  the hook three parts open it with), `combine-records-dialog/` (the combine
  dialog and the link that opens it) and `wording/` (the words shared across
  them). Logic or a component more than one folder reads sits in the nearest
  folder over them, so `merge-differences.ts`, `manual-inspection-record-card-ids.ts`,
  `file-set-lines.ts`, `file-set-title.ts`,
  `plan-page-memo.ts`, `use-plan-page-memo.ts`, `use-referenced-records.ts`,
  `differences-tray.tsx`, `field-value.tsx`, `fold-line.tsx`, `code.tsx`,
  `combined-records-list.tsx`
  and `row-detail-text.tsx` sit in `plan/`. A big part splits into small
  components, each owning its piece, and a small component keeps its UI
  logic (its state, handlers and labels) inline. A hook sits beside a
  component only for page-sized logic or model thinking, and returns data
  only: no hook returns JSX. A model rule a part reads (grouping, ordering,
  paging) sits in a pure `.ts` module beside it, named for what it holds,
  exported for its test.
  - `decode-diagnostics-section/decode-diagnostics-section.tsx` —
    `DecodeDiagnosticsSection`: the batch's decode diagnostics in one card,
    a fold line titled Decode diagnostics, folded by default, and under it,
    once unfolded, one line saying what they are for and that they hold no
    record contents, a **Copy decode diagnostics** button, and their text
    (`importer-core`'s `DecodeDiagnosticsText.of(DecodeDiagnostics.of(…))`,
    wrapped to the card), which is what Copy copies, its unexpected answers
    first and highlighted (a `mark`, from `DecodeDiagnosticsText.partsOf`). Copied, the button
    reads **Copied**, as the relay's Copy buttons do, and a `role="status"` line says so to a
    screen reader; refused, a danger `Notice` above the button says to
    select the text and copy it by hand. Either is said only while the
    text it tried to copy is the text shown. Its words are in
    `wording/plan-text.ts`.
    An unexpected answer whose question has a reviewer's note also reaches
    its file set's section, as an `AttentionNeeded` note (`notesOf`).
  - `plan-page-memo.ts` — the `PlanPageMemo` namespace: what the page has
    already made of each record of one batch (each record's referenced
    record, and each row of Decided automatically), in kitchen-sink
    `WeakTupleMap`s, so after a choice only the rows that show something new
    are made again. `emptyWithReadAt(readAt)` makes one, nothing held yet. `rowOf(memo, review,
    referencedRecords, decided)` is a decided record's row
    (`rowFromResolved`), looked up by its dependencies key
    (`RowDependenciesKey`, made by `makeRowDependenciesKey`), what the row
    shows that a choice can change: its `ResolvedRecord`, then its possible merges, then what it
    shows of each record its references name (its reference display: the
    title, and whether the reference as resolved is display only). The key compares by
    identity, and a review makes a new possible merge for every record on
    every choice and a new referenced record for every record resolved
    again, so the memo gives each back as one canonical object while it
    says the same thing: a reference display is the one kept for every
    display that shows the same (`wording/row-text.ts`' `displayOfRecord`,
    a `Data` value); a possible merge is the one kept for its own content
    (`CanonicalPossibleMergeKey`: its existing record, that record
    with what has accumulated into it applied, and its differences). So an edit or a choice on a record that leaves its title
    and what a reference to it lands on as they were, a merge taking other fields or
    none, makes again its own row and no row that references it.
    `referencedRecordsOf(memo, resolution)` is every record of the
    resolution by its key, each held by its `ResolvedRecord`
    (`referencedRecordOf`, titled at the memo's `readAt`), which the sheet
    reads too. A row's file sets, how many records reference it and
    `readAt` are in no key: a choice changes none of them, and a read again
    resolves every record as a new object, so nothing held before it is
    given back.
  - `use-plan-page-memo.ts` — `usePlanPageMemo`, the plan page memo of the batch under
    review, made once per `readAt`, so a read again keeps it. The page holds
    it and hands it to `useReferencedRecords` and the automatic-choice
    records.
  - `use-referenced-records.ts` — `useReferencedRecords`, every record of
    the review's resolution titled once, through the plan page memo
    (`PlanPageMemo.referencedRecordsOf`). The page works it out once per review and hands
    it, as a prop, to the automatic-choice records, whose rows read their titles
    and details off it, and to the record sheet, whose References and
    referrers do.
  - `reviewed-plan.tsx` — `ReviewedPlan`, the review on screen.
    The screen renders it for the `Reviewing`, `Writing` and `Done`
    phases, at the same place, so it stays mounted from Reviewing to
    Writing to Done. It takes that phase; the components under it read the
    actions from the screen's context. Each of the three
    phases holds the Review machine's state alike, as `reviewing`, and the
    page reads the `Review` off it (`reviewing.review`). The import's machine makes the review, so the page resolves
    nothing: a settings change, a write failure or the move to Writing
    keeps the same review. The `Review` holds the batch as read (its file
    sets, each with the settings it was read under), `readAt`, the `plan`, its `resolution`, `totals` and
    `write`, and its `possibleMerges`. The components read these off it
    and derive none of them. It renders the `ImportPlanPage` at Reviewing
    and Writing, and the `WriteCompleteNotice` at Done, with the screen's
    Import more files (`onImportMoreFiles`), under whether the write is in
    flight (`WriteInFlightContext`): `false` at Reviewing, `true` at
    Writing. At Reviewing the
    page's `writeFailure` is the phase's `lastWriteFailure`. At Reviewing
    and Writing its `choicesNotCarriedOver` is the count of the Review machine's
    `choicesNotCarriedOver`, and its `editsNotCarriedOver` the count of the machine's
    `editsNotCarriedOver`, so the lines stay through a write asked right after a
    read again. At Writing it has no write failure.
    `settingsStatusOf({ requestedSettings, fileSets, isReadingAgain,
    lastReadAgainFailure })` gives the page's `SettingsStatus`:
    `ReadingAgain`, `Applied` or `NotApplied { fileSetIds, readAgainFailure }`,
    from the phase's `requestedSettings`, each file set's settings as last
    set, which the page also hands down to each section's Settings.
    It is `ReadingAgain` at Reviewing while a read again is under way, and
    never at Writing. `lastReadAgainFailure` is the phase's, at Reviewing
    and at Writing. It is derived, never held. Its tests render it under
    `useImportMachine`. They pin that a settings change at Reviewing and
    the moves to Writing and Done keep the same review, that a choice
    shows a new review with the choice made, that the settings are never shown as read again
    at Writing, and that settings changed while a write is sent are said
    not applied, with no failure of a read again and no Try again, at Writing and back at
    Reviewing when the write fails, and that neither a settings change at
    Reviewing nor a write asked renders a row, or any other memoised
    component, again.
    While a read again runs the plan shown stays and Import is disabled,
    and the page is never unmounted, so the settings field being typed in
    keeps its element and focus. The first read failing leaves the import
    at Failed, which holds nothing of the failure: the screen says one
    sentence for it.
  - `merge-differences.ts` — the `MergeDifferences` namespace: the page's
    reading of each entry's **possible merges**. The review holds them
    (`Review.possibleMerges`), read once per
    plan value: every choice makes a new plan and reads them again. A
    possible merge is a `PossibleMerge`: the stored resource a choice names
    (`existing`), how the plan knows of it (`knownBy`, an
    `ExistingRecord.KnownBy`), that record with what has accumulated into
    it applied (`existingWithContributionsApplied`), and the `differences` of
    the resource the entry brings to that merge from it: its edit when the
    merge keeps it, else its record's resource. The page holds the entry,
    so whatever reads a choice's values is also handed that resource
    (`PlanEntry.reviewedResourceIfChosen(entry, choice)`) by the component
    that holds the entry.
    An entry's possible merges are its existing records
    (`PlanEntry.existingRecordsToMergeInto`): the record's matches, best grade
    first, then the one the reviewer chose when it is none of those. Every entry that has an existing record
    has them, since a card's options and a row's options read them. `importer-core`'s `possibleMergesOfRecord`
    finds a record's. This namespace reads off possible
    merges whether one differs on a field, the fields they differ on, the
    identity fields none differs on, the fields a choice takes into one, how
    much of its differences a merge takes (`takenShareOf`: `Every`, `Some`
    or `None`, over its current differences only), the identifiers a
    merge into one adds (`IdentifierUnion.missingFrom`), the one of a
    record's possible merges its choice merges into
    (`possibleMergeChosenBy`), that merge with the fields it takes and
    what it differs on, when it differs on something
    (`chosenMergeWithDifferencesOf`), and the merge that
    reverses whether it takes one field (`mergeReversingTake`).
  - `import-plan-page.tsx` — the Reviewing / Writing view: one column,
    as wide as the screen it sits in, holding the summary, the records that need a
    decision, the Import these records section, the records decided automatically with each
    file's notes and Settings, the batch's decode diagnostics, folded, and a centred **Cancel import**, which is
    gone while the write is in flight (`startOver`). In the Import these records
    section, before what it says of the write, settings, choices and edits,
    `action-required-notices.tsx` (`ActionRequiredNotices`) says each
    distinct `ActionRequired` note the batch's decodes left (`FileSetNote`)
    as one warning `Notice`: the note once, then, as its `details`, a list of
    every file set that carries it, one item each, named as each set's
    section is (`fileSetTitleOf`: the format's title, then its files in mono); the
    note is not said again in
    any file's section, and it disables nothing. `action-required-notes.ts`'s
    `actionRequiredNotesOf` gives them, pure: notes equal as values
    (`Equal`) once, in the order each is first met (formats in batch order,
    file sets in order), each beside its file sets in that order
    (`groupInOrder`). It never reads a note's text. Where a note is said
    follows its job: `ActionRequired` in the Import these records section,
    `AttentionNeeded` a line in its section, `Routine` folded in its
    section; the notices, the sections and each section filter the notes
    by it (`FileSetNote.is`). It gives the Import these
    records section the write's failure, the settings status and the choices and edits not carried over, and the records
    decided automatically the settings. It puts the record sheet's host
    (`record-sheet/record-sheet-host.tsx`) around the cards, the Import these
    records section and the records decided automatically, and gives the
    host and the last of them the ref of the Decided automatically heading.
  - `record-sheet/record-sheet-host.tsx` — `RecordSheetHost`, the page's record sheet:
    its active record, any record of the plan, the one stable
    action that opens it, which it provides to its children as it is
    (`open-record-action-context.ts`, `OpenRecordActionContext`) and each
    row and card reads with `useOpenRecordAction()`, and the sheet, which it shows
    after its children. Opening or closing the sheet renders the host, not
    the page, so its children are not rendered again. The host renders the
    sheet, not the record's row or card, so the sheet stays until its dialog closes though a
    choice made in it folds the row away or sorts it off its group's shown
    page. The `Dialog` puts focus back on the row's or card's button when it closes;
    when that is gone from the page, focus goes to the Decided
    automatically heading (the host's `fallbackFocus`), which is focusable
    from script. When a read
    again drops the active record, the sheet closes from that render on,
    focus going to the same heading, so a later read that brings the record
    back does not open it. Its
    active record, its opener and that fallback are a record
    dialog's (`use-record-dialog.ts`). A read
    again that keeps the record leaves it open, and a choice made in it
    while one runs is taken as any other is. While the write is in flight
    no row can open it, since the rows sit in a disabled fieldset, and each
    card's button is disabled. It also
    hands the sheet a stable `switchActiveRecord(key)`, which makes another
    record the sheet's active record and leaves what opened the sheet as it was, so focus
    still goes back to that when the sheet closes.
  - `record-sheet/` — the **record sheet**, one folder.
    - `record-sheet.tsx` — `RecordSheet`: everything about one record and
      its choice, in react-tundraish's `Dialog`, which is a bottom sheet at
      every width, titled by the record's FHIR resource type. It takes the
      review, the records the page titled once (`useReferencedRecords`) and
      the record as the review resolves it
      (`PlanResolution.ResolvedRecord`) and lays out, in one column, its
      heading (`record-sheet-heading.tsx`, the record's title, the row's,
      `rowTitleOf`, with a Changed `Chip` once the reviewer changed its
      choice and an Edited `Chip` once it is edited, "Combined" for a
      record with records combined into it, whose edit is the combined record's
      JSON (`editChipOf`), over the files it is from, each in mono, those
      of the records combined into it among them (`file-titles.tsx`)), then **On import**, **Changed fields**,
      **Referencing records**, **Referenced by**, **References**, the links
      into its JSON editor (`record-edit/record-edit-links.tsx`) and its
      Details
      (`details/written-reference-details.tsx`, `WrittenReferenceDetails`, a
      `<details>` holding the literal reference the record is written under
      or links to, `PlanResolution.idIfWrittenOrLinked`, in mono on the
      sunken surface, or that it is not written). It knows no section's rules: each
      section decides what it shows, and whether it shows, in its own
      folder.
    - `use-record-sheet-model.ts` — `useRecordSheetModel`, the sheet's logic, data
      only: the title's ref and text, the literal its Details show, the
      record's referrers (`useReferrers`), which three sections read, the
      existing-record picker its choice opens (`useExistingRecordPicking`
      over its one record and the review, which names its file: `openExistingRecordPicker`, and
      `existingRecordPicker`, props the sheet renders after its
      own dialog so the picker opens over the sheet), the editor of its JSON
      the same way (`openResourceEditor`, and `resourceEditor`, props the
      sheet renders after its own dialog, over where an edit of the record
      starts (`resourceEditStartsFrom`): its edit, so an edit is changed from where it
      stands; else, for a merge, what the merge writes, under the existing
      record's id; else the record's resource, which has no id. The editor's
      line is the merge's or the new record's by the record's effective
      choice. A kept edit is the record's, by the import's `setRecordEdit`),
      and the handler a
      reference follows. Following a reference makes the record it names the
      sheet's active record (`switchActiveRecord`), committed at once so focus can go to
      that record's title: the row followed is gone. When the picker closes,
      focus goes back to what opened it, or to the record's title when that
      is gone.
    - `use-referrers.ts` — `useReferrers`, a record's referrers, read once
      per sheet, over the records the page titled once
      (`useReferencedRecords`), for the sections that show them. `referrersOf`,
      beside it, is the records the plan counts as referencing a record
      (`RecordReferences.referrersOf`: by provisional literal, source URL
      or logical reference), the same records On import and the row cards
      count, in plan order, each once, a record never its own referrer.
      Each carries the top-level fields it does so in
      (`ReferencingField`), read off its resolved references
      (`PlanResolution.ResolvedReference`'s `namedRecordKey`, which
      importer-core reads off the record's resource as reviewed, before its
      references are resolved), each with the `display` its reference
      there holds once resolved. Who references the record is read off
      each record's resource before any edit: a referrer whose edit takes
      out every reference to the record names it in no field, and is not
      listed, and a record whose edit adds one is no referrer, and is not
      listed either.
    - `record-sheet-host.tsx` — `RecordSheetHost` (above).
    - One folder per section, each the same three parts: the section's
      reading, a pure function exported for its test, beside a hook that
      holds it in a `useMemo` and returns data only, both named for the data
      they give (`chosenContributionOf`, `useChosenContribution`, a
      `ChosenContribution`);
      and the component, named for the kind of thing it is
      (`ChangedFieldsSection`), which calls its hook on a line of its own and
      shows nothing, no wrapper, while the reading is `None`. Every section
      sits under a `RecordSheetSection` (`record-sheet-section.tsx`, a
      region named by its small heading).
    - `record-choice/` — **On import**, the record's `RecordChoice`, always
      shown: `RecordChoiceSection` hands `RecordChoiceRadioGroup` what the
      review says of the record (importer-core's `recordReviewOf`): how many
      records reference it and its possible merges, and, through
      `ReasonTag.suggestionReasonOf`, why its suggestion was made.
    - `record-choice/record-choice-radio-group.tsx` —
      `RecordChoiceRadioGroup`, a record's choice in its sheet: one radio
      group named "On import", a card of stacked options, the chosen one
      tinted. Each option is a `ChoiceOption` (`choice-option.tsx`), its
      radio named by its label and
      described by what choosing it does: **Use this existing record** ("22
      records will reference it instead.", "Linked to it." when nothing
      references the record), **Save as a new record** ("22 records will
      reference the new record.", "Written as a new record.") and **Don't
      add** ("Not written. 22 records keep a reference to “Tyra Banks” by
      identifier only.", "Not written."), what the referrers keep read off
      the stub their references land on (`ReferenceTarget.stubOf`): a
      reference by identifier, quoting the stub's display when it has one,
      for a record with a key identifier, else "keep the display “Weight”
      with no reference". For a record that is `Unneeded`, Use
      this existing record and Save as a new record each say "Not written:
      no record written references it.", as its row does. The option the record's suggestion chose
      carries a Suggested `Chip` and why it was suggested
      (`ReasonTag.suggestionReasonOf`: a row's reason tag, or what a card's
      meta line says for a record that needs a decision). Use this existing
      record is offered when the record has an existing record, or is of a
      type an existing-record query can be made for
      (`ExistingRecordQuery.queriableResourceTypeOf`, the only thing that
      decides whether the sheet links into the picker). The existing record
      it uses is the one the record's choice merges into, else the one its
      suggestion merges into, else the first of its possible merges, and it
      carries the Suggested chip only while that record is the suggestion's.
      `MergeIntoThisExistingOption` (`merge-into-this-existing-option.tsx`) is that
      option with the record: choosing it
      merges into that record taking the
      fields that fill a gap (`RecordChoice.mergeFillingGaps`). Chosen or
      not, it names that record ("Tyra Banks · existing record"), which
      describes its radio after what choosing it does. Once chosen it has, for a
      queriable type, a **Change** link into the existing-record picker, and,
      when the import differs from it, the card tray's update checkbox
      (`differences-tray.tsx`' `UpdateWithImportCheckbox`). While the record
      has no existing record, `ChooseExistingRecordOption`
      (`choose-existing-record-option.tsx`) is the option: its
      radio is disabled, it says "Select
      an existing record.", and a **Choose an existing record…** button opens
      the picker: nothing is chosen until a record is picked there, so
      arrowing through the radios never opens it. For a type no
      existing-record query can be made for, the sheet shows the one existing
      record and cannot change it; the row's select can. While the write is
      in flight one `<fieldset disabled>` disables every control in it.
    - `changed-fields/` — **Changed fields**, while the record's choice
      merges into an existing record the import differs from
      (`chosenContributionOf`, over
      `MergeDifferences.chosenMergeWithDifferencesOf`): the record's chosen
      contribution, a `ChosenContribution` named for core's `Contribution`,
      as `TakenFields`: the taken share (`takenShareOf`) and each field, a `ChangedField`, with
      its two values as `field-value-text.ts` words them, as JSON where the
      two would read alike, whether it is shown in mono, taken, or taken over
      a value the existing record holds, and the choice reversing its take
      (`choiceReversingTake`, `mergeReversingTake`). `ChangedFieldsSection` shows them as one card of
      fields: the field's name in mono and a **Take** checkbox named "Take
      birthDate", over its value in the existing record ("Existing") and in
      the import ("Imported"), side by side where there is room, "Not
      recorded" for none. Once a field is taken the import's value is bold
      in the success colour and an existing value it overwrites is struck
      through; left, the import's value is muted. A checkbox makes the
      field's `choiceReversingTake` the record's (the import's `makeChoice`,
      `useImportActions`). Over the card, `ChosenContributionHeadline` says how many are taken: "Takes 1 of 2
      fields from the import." in the success colour, "No fields taken from
      the import." muted. While the write is in flight one `<fieldset
      disabled>` disables every checkbox. Once the record is edited the
      edit decides its content, and `chosenContributionOf` gives a
      `Rewrite` in place of `TakenFields`, each field an
      `EditedField`: first each the edit writes another value for than the
      existing record (`Written`, a `ChangedField`), its value the one
      written; then each field the existing record holds that the edit
      removes (`Removed`, a `RemovedField`, importer-core's
      `fieldsRemovedBy`), shown as the existing value alone under
      "Removed", struck through. A field empty on either side is no
      removal, and `identifier` never is. The section shows whenever the edit differs on a field,
      even when it only removes, over the possible merge the choice merges
      into (`MergeDifferences.possibleMergeChosenBy`). The card then has no
      checkbox and no count. Over it, `ChosenContributionHeadline` says "Your edit decides
      this record's content." and **Remove edit** (`RemoveEditButton`).
      Once the removal is applied, focus goes to the first Take checkbox,
      or to the sheet's title (`titleRef`) when the record no longer
      differs on any field and the section is gone. The fields ticked stay
      on the choice, so they are back as they were once the edit is
      removed.
    - `stubbed-referrers/` — **Referencing records**, while the record is
      not added and records written (new or updated) reference it, so each
      of their references to it becomes a stub (`stubbedReferrersOf`, the
      `StubbedReferrers`; `StubbedReferrersSection`): the first three of
      those referrers, each its title
      over the display its stub keeps in each field that references it
      (`subject.display “Tyra Banks”, no reference value`; `subject: no display or
      reference value` when it keeps none), then "And N more.",
      counting records. Over them, for a Patient, while one references it as
      its subject, a warning `Notice`: "22 records will have a subject with no
      linked Patient record.".
    - `incoming-reference-counts/` — **Referenced by**, while records
      reference the record (`incomingReferenceCountsOf`, each an
      `IncomingReferenceCount`; `IncomingReferenceCountsSection`): one line
      per type and field that references it, `MedicationRequest.subject` in
      mono, with how many records do, in the order each first comes.
    - `outgoing-references/` — **References**, while the record makes a
      reference with something to show (`outgoingReferencesOf`, each an
      `OutgoingReference`; `OutgoingReferencesSection`): one card of
      rows, one per reference, each with its path, its top-level field, the
      type it names (its `type`, else the R4 type its literal states,
      versioned or not, when it names no record of the import), and what it shows. `subject → Patient`
      in mono (the field alone when the reference says no type) over what it
      shows. A reference to a record of the import is a button, with a
      chevron, that shows that record in the sheet, a record that needs a
      decision included; any other is a plain row. Each says its state when
      it has one: what became of the record it names, by its label
      (`LABEL_WORDING`'s `referencedState`: "New", "Updated", "Linked", "Not
      added", "Not needed", "Combined", "Combined, needs a decision",
      "Select…" while it has no choice), or "Display only".
    - `record-edit/record-edit-links.tsx` — `RecordEditLinks`: under a
      divider, the link **Edit JSON**, which reads **Change edit** once the
      record is edited, beside **Remove edit**
      (`record-edit/remove-edit-button.tsx`, `RemoveEditButton`), which
      asks first in a `ConfirmDialog` titled "Remove your edit?", "What
      you typed will be lost.", and on **Remove edit** closes it,
      takes the edit away (the import's `setRecordEdit` with `None`,
      `useImportActions`) and moves focus to the link beside it, which
      stays, since it takes itself away. Cancel changes nothing. The
      edited merge's Changed fields show the same button. Both are
      disabled while the write is in flight, and
      **Edit JSON** and **Change edit** while the files are read again
      (`isReadingAgain`, which the page reads off its settings status and
      passes down through `RecordSheetHost` and `RecordSheet`), since the
      read again keeps no edit. **Remove edit** stays, and moves focus to
      the sheet's title then (`titleRef`).
    - `resource-editor/resource-editor.tsx` — `ResourceEditor`, the
      reviewer's JSON editor for one record's resource, in a `Dialog`
      titled "Edit JSON": the record's title, its `consequence` (`editConsequenceOf`,
      by the record's choice: for a merge "Written as is over the existing
      record. Its resourceType, id and identifiers can't be changed.", for
      Save as new "Saved as is, in place of the record read from the file.
      Its resourceType and identifiers can't be changed.", for Don't add or
      no choice "Used in place of the record read from the file if you
      save it. Its resourceType and identifiers can't be changed."), a mono
      `<textarea>` named "Record JSON", why an edit is refused
      (`EditRefusalBanner`) above **Cancel** and **Keep edit**. Cancel,
      Escape, its × and a click outside close it at once while the text is
      as seeded; once the reviewer has typed (`isTextChanged`), they ask
      first with a `ConfirmDialog`, "Close and lose what you typed?", "The
      record stays as it was, and what you typed will be lost.", **Close
      and lose changes** or Cancel back to the text, an Escape the browser
      will not let be refused included (react-tundraish's `Dialog` asks
      once it has closed and shows it again, with the record sheet under
      it when the browser closed that too, and focus back in the text). The text is the
      resource as it is written, encoded through `FhirResourceSchema` and
      pretty-printed, seeded once when the editor mounts. It leaves out
      each field, at any depth, that holds null or an empty array and that
      decoding puts back, tried one field at a time: a field a schema
      defaults, never one a passthrough holds. So the untouched text
      decodes to the resource it was seeded from. A kept edit
      closes the dialog; a refused one leaves it open. Keep edit with text
      that decodes to the resource as it stood, untouched or only laid out
      another way, keeps nothing and closes, so no record is marked edited
      for no edit. `resource-editor-helpers.ts` holds its pure parts:
      `editableJsonOf`, the JSON the text is printed from; `isSameResource` (`Schema.equivalence`), which
      tells an edit that is no edit; `prettyPrintResource`, which shows a
      string value of 10,000 characters or more as a placeholder, `[N
      bytes]`, each one of a print its own (`[N bytes #2]` for a second
      value of one length), and tracks each one;
      `parseRestoringShortenedValues`, which parses the text and puts back
      the value of each placeholder left in it, wherever the edit moved it;
      and `tryKeep({ original, substitutions, text,
      keepEditedShortenedValues })`, a pipe of named steps that each give
      an `EditRefusal`, a `Data.TaggedError`: text that is not JSON
      (`EditNotJson`, "The edit is not valid JSON near line 3: look for a
      missing comma, quote or bracket.", the line read off the parser's
      message when it names one or a position, and the parser's words its
      `detail`); unless `keepEditedShortenedValues`, an edit that
      changes or drops a placeholder (`ShortenedValuesEdited`, since what
      is typed there replaces the whole value); a changed `resourceType` or
      `id` (`ReadOnlyFieldChanged`, "The id can't be changed from pat-1. The
      edit has pat-2."; a record not yet written has no id, and an edit
      cannot give it one: "This record has no id until it's written. Take
      the id out of the edit."); changed identifiers, added, removed,
      reordered or altered (`IdentifiersChanged`, "The identifiers can't be
      changed. Put them back as they were.": the import keeps them to
      itself, since it matches records by them, and a merge only ever adds
      to the existing record's); and an edit that does not decode as a FHIR
      resource (`EditNotValidRecord`, "The edit is not a valid record:
      check gender.", which holds the first field it goes wrong at and what
      was expected there, its `detail`, not the `ParseError`, whose message
      spells out every resource type).
    - `resource-editor/edit-refusal-banner.tsx` — `EditRefusalBanner`, why
      the editor did not keep an edit, by its `_tag`: a
      `ShortenedValuesEditedWarningBanner` for `ShortenedValuesEdited`, a
      warning `Notice` with **Go back** and **Keep anyway** under its message
      (`shortened-values-edited-warning-banner.tsx`); else a danger
      `Notice` with the refusal's message, and, for `EditNotJson` and
      `EditNotValidRecord`, what the parser or decoder said under **Show
      details** (`edit-refusal-banner.module.css`). The editor holds one
      `Option<EditRefusal>`.
  - `summary-card/summary-card.tsx` — `SummaryCard`, over the totals and
    the batch: the kicker ("Import plan · not imported yet", "Import plan ·
    importing…" while the write is in flight; `aria-live="polite"`, so a screen
    reader hears that the write started; the step focus at Writing says only "Import"),
    "N records from M files" (M counts every picked file, those nothing was
    read from included; `summary-files.ts`' `pickedFileCountOf`), the four
    counts
    (New, Updated, Linked, each the count word of its label in
    `LABEL_WORDING` capitalised, `summaryHeadingOf`, then Needs a decision, the last
    warning-coloured with "N open" while a decision is waited on; two
    columns below 768px, four from it), one line per file set
    (`file-set-lines.ts`' `fileSetLinesOf`: each count's file set, looked
    up in the batch by its id (`fileSetWithId`), titled, beside
    `fileSetLine`, which Import complete lists too; the card shows the
    title's file names), one red line per
    unreadable or unrecognised file (`fileLinesFromBatch`): each pick in no
    file set, then each picked file of a file set that could not be read,
    then each pick no format claimed, and then one line per duplicate,
    "Skipped: the same file as" the pick it duplicates
    (`skippedAsSameFileLine`), each keyed by `FormatDecode.makeFileId`
    under its format (`unrecognized` and `duplicate` for the last two) and
    titled by its file name.
  - `manual-inspection-records/manual-inspection-records.tsx` — `ManualInspectionRecords`, the **Needs a decision** section, only when a
    record needs one (`RecordReviewed.isAskedOfReviewer`, read off its
    suggestion, so a decided record stays listed): the heading, why these
    records are asked about (`mayBeOnePersonLine` while no record has a
    card of its own), one `SamePersonQuestionCard` per question of the
    plan (importer-core's `SamePersonQuestion.questionsOf`), and one
    `ManualInspectionRecordCard` per other record in plan
    order. Each person has one card. A record decided by a question's
    answer (importer-core's `SamePersonQuestion.isDecidedByAnswer`) has no
    card and no row of its own; one a question lists for its uncertain
    match on the server keeps its card until the answer sends it somewhere
    with the others: a record of a question combined into another has
    none; any other keeps its card while taking back the question's answers
    would not take it back (importer-core's `isTakenBackWithAnswersTo`), so
    a record combined by hand only with records outside the question keeps
    it whatever is chosen there, and one that goes into the server record a
    record decided by the answer goes into has none
    (`who-is-asked-about.ts`' `hasCardOfItsOwn`).
    The record others of the question are combined into has a card while
    the server may hold one of them and it is not saved as new, which only
    combining by hand leaves: which server record they all are is asked
    there (importer-core's `SamePersonQuestion.isAskedAboutOnServer`), and
    the write bar goes there (`cardDomIdOfDecision`: a question's card only
    for a record in its `stillUndecidedOf`). An answer says where they go,
    so it leaves no such card, but for an answer combined as new when a
    record combined into one of them by hand may be a server record the
    question did not offer: the kept record is then left undecided, and
    keeps its card. Where the plan cannot tell an answer's choice
    from one made on a record's own card it reads as the answer's, by the
    same statement importer-core's `takeBackSamePersonAnswer` reads
    (`isTakenBackWithAnswersTo`). A record's card taken away while it holds
    focus, as Save as new on the kept record's card takes that card away,
    hands focus to the title of the question that asks about its record,
    which then says where it goes, else to the section's heading
    (`fallbackFocus`). Each record's card is rendered inline, given what the review says of its record
    (importer-core's `recordReviewOf`: its entry, how many records
    reference it, its possible merges), narrowed to one that needs a
    decision (`ReasonTag.isAskedRecordReview`), its DOM id (its
    index in the plan's entries, which a choice never changes;
    `manual-inspection-record-card-ids.ts`, which also gives its React key, its record key
    as text).
  - `manual-inspection-records/who-is-asked-about.ts` — who is asked
    about, read by the section and the question's card, pure: whether a
    record has a card of its own (above), and a question's records by what
    is left to do (`recordsOnCardOf`). While any record waits for the answer
    (`SamePersonQuestion.stillUndecidedOf`) the card asks about those
    importer-core's `SamePersonQuestion.stillAskedAboutOf` gives, the only
    ones that can be ticked, and lists beside them each record decided
    elsewhere, which taking back the answers would not take back
    (`isTakenBackWithAnswersTo`): one that goes to an existing record by
    its identifier, one decided on its own card, and one combined into a
    record outside the question. The rest are answered, each taken back
    with the answer; once none waits, all are. Read off the records' choices, so a choice
    made on a record's own card or in its sheet reads right here.
  - `manual-inspection-records/same-person-question-card/` — "Are these the
    same person?" ("…practitioner?"), asked once for all the records of an
    import that may be one.
    - `same-person-question-card.tsx` — `SamePersonQuestionCard`: the title,
      the question until every record is answered and then what they are
      (`answeredTitle`: "Same person: Tyra Banks", "Separate people" when
      each is saved as new or goes into an existing record, "Each decided on
      its own" when one is not added or still needs a decision), which takes
      focus when an answer or Change takes the focused control away; under
      it, announced as it changes, how many records are asked about and whom
      they may be, or that the one left still needs an answer, and why some
      start ticked or none (`SamePersonQuestion.presumptionOf` of those
      asked about) or, when records listed beside them go to an existing
      record, what ticking puts with it, or, once
      any is answered, the answer in words (`answerText`); a warning for
      each two that share an identifier though they are evidently two
      people's (`sharedIdentifierWarning`), whatever is ticked, and after
      Keep separate too, then saying to check before importing them alone,
      but not once the two go into one record, and never with the
      identifier's value in it; once every record is answered, a warning
      that names the records left linked to no one
      (`SamePersonQuestion.referrersLeftUnlinkedOf`, `leftUnlinkedText`):
      results and other records whose file names the person only by an
      identifier several of the card's records have, while those are not
      all one record, the value never in it; then the records answered, and
      those still asked about under "Still to answer" when an answer left
      some.
    - `asked-records.tsx` — `AskedRecords`, which holds the ticks, seeded from
      `tickedAtFirstOf` of the records the plan still asks about
      (`stillAskedAboutOf`), however often the question is asked again, and
      made again when the records asked about change (its key). Its lines are the combine dialog's (`RecordToTick`) with why
      each is listed. Only a record asked about can be ticked, and not one
      that goes to an existing record by its identifier; a record decided
      elsewhere says where it goes and why it cannot be ticked ("Can't be
      ticked: it is decided on its own card below, where you can change
      it", or, combined into a record outside the question, "Combined into
      Nadia Okafor from export.har, which needs a decision" and that it is
      decided on that record's card), and one asked about that has a card
      of its own says so too.
      Then the dialog's different-people warning for what is ticked, less
      the pairs the card already warns of; what becomes of those left
      unticked (`leftUntickedLine`): saved as new, apart from those asked
      about next and those still to decide on their own cards ("which you
      decide on its own card below"); why an answer into
      an existing record is refused, when one is; then the answers, each
      one `SamePersonAnswered` (`answerSamePersonQuestion`): **Keep
      separate**; **Use the existing record …** for each server record the
      question offers as the choices stand (importer-core's
      `SamePersonQuestion.existingRecordsStillOfferedOf`, so none that the
      only record that may be it, decided on its own card, said it is not;
      named with what tells people of one name apart when it offers
      several), which
      puts every ticked record into it (`OnePerson.IntoExistingRecord`);
      and **Check the combined record** ("Tick two or more records",
      disabled, before two are), absent when fewer than two can be ticked,
      which opens the combine dialog as the answer (`asAnswer`) on the plan
      the answer is made on (`planToAnswerOn`), and its Combine sends the
      records combined and saved as new (`OnePerson.CombinedAsNew`), or
      left to decide on the kept record's card when a record combined into
      one of them by hand may be a server record not offered, which the
      card reads by applying that answer (`applySamePersonAnswer`). The
      last two also save as new what `savedAsNewBesideTicked` gives. Use the
      existing record needs a ticked record with no card of its own: a
      record with a card ticked alone is said to be no one else's, which
      Keep separate says, and where it goes is said on its card. Nothing
      goes into the plan before one of them is pressed. A ticked record
      goes to no existing record by its identifier and is combined into no
      other, so of these answers only one into an existing record can be
      refused: when another record of the import is the one that existing
      record is the server's record of (`ExistingRecordTakenByAnother`).
      The card reads that refusal off the plan and the ticks as it renders
      (`answerRefusalOf`), never holding it, says it above the buttons
      (`answerRefusedText`: "Tyra Banks is the server's record of T Banks
      from lab.pdf, which this import also brings, so the ticked records
      can't go into it. To put them there, choose the files again.") and
      disables that button.
    - `answered-records.tsx` — `AnsweredRecords`: each record decided, a
      button that opens its sheet, with its files, those of the records
      combined into it among them, and where it goes
      (`CombinedRecordText.whereDecidedRecordGoes`), and **Change**
      (`takeBackSamePersonAnswer`), one event that asks the question again
      as it was first asked, which asks first when an edit goes with the
      answer, the combined record's JSON among them
      (`ChoiceChangeConfirmScope.SamePersonAnswer`); Cancel leaves the
      answer as it is.
    - The card's readings, pure, a file for each decision:
      `why-listed.ts` — why each record is listed (`whyListedOf`, from its
      best match's basis, naming the other record's file unless only two
      are listed), why some start ticked or none (`whyTickedOf`) and what a
      record is at odds with (`differencesOf`), reading the records listed
      beside those asked about that go to an existing record;
      `names-on-card.ts` — how a
      line names another record (`namedInCard`) and the one person several
      records may be (`whomOf`, `nameOfOnePersonOf`: their names combined
      as a combined record's are, by fhir-r4's `HumanName.combinedNamesOf`,
      so each word keeps the most detailed casing they write);
      `shared-identifier-warning.ts` — which two records share an
      identifier though they are two people's, as the warning names them;
      `answer-summary.ts` — who the records answered are
      (`whoTheyAreOf`, the combined record's own name for a combination)
      and where they go (`decidedTogetherOf`). `two-records-compared.ts` —
      what differs between two records' resources, and whether an
      identifier they share is a health card number (fhir-ca-infoway's
      `HealthCardNumberSystem`).
      `wording/same-person-question-text.ts` holds every word of the card.
  - `manual-inspection-records/manual-inspection-record-card/manual-inspection-record-card.tsx` — `ManualInspectionRecordCard`,
    one record that needs a decision: "Select a
    Patient record for Tyra Banks from `b.har`", with an Edited `Chip` once
    the record is edited ("Combined" for one with records combined into it,
    `editChipOf`), a button that opens the record's sheet as
    a row's text does (`useOpenRecordAction`, `OpenRecordChevron` at its
    end), a meta line ("Not
    selected" while nothing is chosen; "N identifier matches" for a record
    with several identity matches, "identifier match, but another patient",
    "identifier match, but another birth date" or "identifier match, but
    another name" for one whose one identity match is, "identifier match, but its patient is not a certain match" for
    one whose one identity match is a record of a patient who is not
    certainly its own, "matches 2 other imported records" for one that may
    be one person with them, "Tyra Banks from clinic.har, combined into
    it, may already be on the server" for the record others are combined
    into by hand while the server may hold one of them
    (`ReasonTag.combinedMayBeOnServerOf`), "names no Patient record" for a clinical
    record that names no patient, else "N name
    matches" and the identity fields no match differs on; "N name matches"
    too after an identity match's part when existing records also match the
    record by name only, as for a Patient whose number is someone else's
    on the server; the referrers),
    and one
    react-tundraish `RadioCardGroup` named by the title: the incoming
    record's dashed option (`SaveAsNewOptionCard`, Save as a new record), one
    raised option per possible merge (`MergeIntoThisExistingOptionCard`, Use this existing
    record: its kicker's parts, each kept whole, its last-updated date and
    its grade, or "another patient" in the grade's place, each identifier the merge adds, and a `DifferencesTray` when it
    has differences), then a full-width Don't add line (`DontAddOptionRow`).
    Each option is its own file beside the card (`save-as-new-option-card.tsx`,
    `merge-into-this-existing-option-card.tsx`, `dont-add-option-row.tsx`, each with its own CSS
    module) and reads what it shows from its own props; the first two show
    an `OptionBody` (`option-body.tsx`: the kicker, the title and a row per
    field), and the card and its options set file titles and identifiers in
    `Code` (`code.tsx`). Each option shows the
    fields any possible merge differs on (never `name`, the option's title), its
    own value, "Not recorded" when it has none, an existing record's bold
    where the field is one of its differences, and as JSON where it would
    read alike with the incoming record's though it differs; the selected
    option says what the choice does. Using an existing record takes the
    fields that fill a gap and none that overwrite one
    (`RecordChoice.mergeFillingGaps`). Its edge is the warning colour while
    nothing is chosen. A card says why its record was asked about whatever
    the reviewer does since, so a record that named no patient still says so
    once an edit gives it one, beside its Edited chip; the edit is written
    only if the record is saved. While the write is in flight the title's
    button is disabled, and one `<fieldset
    disabled>` disables every other control in it, and react-tundraish's
    `RadioCard` picks nothing for a click on a card whose radio is
    disabled. Under the options, outside the radio group but inside the
    fieldset, a link "Choose another existing record…" opens the
    existing-record picker, for a Patient or a Practitioner; the
    record picked is then an option of the card, selected, since a record
    the reviewer's choice merges into that nothing else lists is one of its
    existing records (`ExistingRecord.ChosenByReviewer`).
  - `differences-tray.tsx` — an existing record's differences, in its
    option's tray, given the incoming resource and the possible merge: "Differences" over one line per difference (`field gains
    value` for a gap, green; `field existing → incoming` for an overwrite, each
    side as JSON where the two would read alike) while
    the option is not selected; once it is, one "Update with import details
    · K of N" checkbox over the same list (the count only when more than one
    field differs), checked when every differing field is taken, empty when
    none is, partly checked otherwise. A click
    takes none when every one is taken (a link), else every one. The card takes
    every differing field or none; the sheet's Changed fields takes them one by
    one.
  - `write-bar/write-section.tsx` — `WriteSection`, the **Import these
    records** section, over the review, the write's failure, the settings'
    status and the choices and edits not carried over. Its heading, then, while there is an Import, its line ("The
    records are written to the server together. If the server refuses any
    one of them, none are written."); then, full width, four lines, each in
    its own file in `write-bar/` and each only when it has something to
    say; then the write bar. `WriteFailureNotice` is why the last write did
    not end in an import, in a danger `Notice` listing each distinct
    refusal. For a write not sent because the server holds a record where
    it would save one as new (`WouldReplaceStoredRecords`), it lists the
    title of each such record of the review instead (`rowTitleOf`) and
    offers **Read the server again**, which starts a read again. It mounts only when a write has just failed, so it takes focus
    as it mounts (a stable callback ref, `tabIndex={-1}`), scrolled into
    view, and its live region is off (`aria-live="off"`) so focus announces
    it once. `SettingsNotAppliedNotice` is settings not applied to the plan
    shown, once, in a danger `Notice` with **Try again**
    (`settingsNotAppliedMessage`), each file set the status names by id
    looked up in the batch (`fileSetWithId`). Try again starts a read
    again, which takes the notice away, so focus moves to the section's
    heading (`tabIndex={-1}`, the notice's `fallbackFocus`); it is gone
    while the write is in flight, since the import reads again only at
    Reviewing. It names one file set by its files,
    "chest.dcm", and several by their number, "2 groups of files", the
    page's word for file sets. The notice opens with why, by the last read
    again's `PlanningFailure`: "The files could not be read again under the
    new settings for chest.dcm." when it failed in its read; "The files
    took too long to read again on this device under the new settings for
    chest.dcm." when its read outlasted its time limit; "The files were
    read again under the new settings for chest.dcm, but their records
    could not be matched against the server." when it failed in its plan;
    "The files were read again under the new settings for chest.dcm, but
    the server did not answer in time, so their records could not be
    matched against it." when its plan outlasted its time limit; "The
    files were read again under the new settings for chest.dcm, but the
    server found more records than this app can read from it, so their
    records could not be matched against it." when a search of its plan has
    matches out of reach; "The new
    settings for chest.dcm were not applied." when none failed under the
    requested settings. It ends "The import plan
    shown was read under the settings before, and Import writes that
    plan.". `NotCarriedOverLines` is the choices the last
    read again could not carry over, as a plain muted line ("2 choices were not
    kept when the files were read again under the new settings."), and the
    edits it did not carry over, as another ("1 edit was
    not kept: the files were read again under the new settings."): a read
    again carries no edit over. The two sit in a live region (`aria-live="polite"`)
    that is always there and takes no room while they say nothing, so each
    is announced as it comes. When nothing would be written the section ends in
    `NothingToWriteSentence`, a sentence alone with no Import and no bar,
    chosen by the plan's counts: one for files no record could be read
    from, one for a plan whose records are all the same as existing ones
    (each linked, or not needed by any record written), and one for a plan
    with records not added ("Nothing to import. No record is new or
    updated.").
  - `write-bar/write-bar.tsx` — `WriteBar`, a card with the text that
    describes Import at its start and the Import button (`WriteButton`,
    always "Import", tundra's `button-2 filled`, 44px tall below 768px,
    at least 8rem wide from 768px, and as wide as **Importing…** after its
    spinner) at its end; when the two do not fit on one row,
    Import wraps below. The text is one status line, there in every state
    so each change is announced, and says, first that applies: while the files are
    read again under changed settings, "Reading the files again under the
    new settings…", and Import waits; while a record has no choice, how
    many decisions are to be made ("2 decisions to make", visually hidden,
    since `GoToRecordButton` beside it says the same and scrolls the first
    one's card into view, smoothly unless the reader asked for reduced
    motion, and focuses its first radio, or a same-person question's first
    checkbox: `cardDomIdOfDecision`), and Import waits; else what the write holds, over the plan's counts, on two
    lines: how many records (`recordCountLine`: "62 records"), then,
    quieter, what becomes of them (`recordGroupLine`: "11 new · 2 updated ·
    49 linked"). Import is described by the status line through the id
    the bar makes, and is busy while the write is in flight (`aria-busy`,
    react-tundraish's `InlineSpinner`, **Importing…**). The card stays where it is in the page. Once
    its top edge is scrolled past the window's (react-kitchen-sink's
    `useIsTopAboveViewport`), the same content (`WriteBarContent`, rendered
    in both places, each Import described by its own status line, and only
    the card's a live region) docks to the window's bottom edge
    (`DockedWriteBar`, after the card in the document and in the tab
    order), as wide as the card (react-kitchen-sink's `useElementSize`)
    and over the content, its background running to the window's sides
    with the docked bar's shadow cast upward (react-tundraish's
    `--docked-bar-filter`) and the home indicator's inset kept clear below
    it, never taller than half the window (past that it scrolls within
    itself). It fades in as it comes; once all of the card is back in the window
    it fades out, inert, and is gone when the fade ends, handing focus to
    the same control in the card if it held it; under reduced motion it
    comes and goes at once. Nothing is docked while the card is in the
    window or below it. The docked bar's height is kept on the document's
    root (`--write-bar-docked-height`) while it is on the page: the
    document ends in room that tall, so it covers nothing after the page
    (the app's Show walkthrough again included), and the root's
    `scroll-padding-bottom` keeps what is focused or scrolled to clear of
    it.
  - `automatic-choice-records/automatic-choice-records.tsx` — `AutomaticChoiceRecords`, the **Decided automatically** section,
    only when it has a section: a divider, the kicker "Optional",
    the heading, "N records. Matched by identifier, or with no similar
    existing record. Change any; changes are listed first." when it lists a
    record, then its
    sections (`useAutomaticChoiceRecords`, computed once per review over the
    records the page titled once), all in one
    `<fieldset disabled>`, named by the heading, while the write is in
    flight, so every select, menu, Reset, Show more, fold line and settings
    field is disabled. Each section is a region named by its visible heading
    (`aria-labelledby`); a file set's by the format and the files' title.
    The page passes each section its data and the section decides what it
    shows. `people-section/people-section.tsx` is the Patients and
    Practitioners, wherever they come from ("Patient and Practitioner",
    "Other records reference these.", a group per type, no menu), and
    nothing when there are none;
    `file-set-section/file-set-section.tsx` (`FileSetSection`) is one file
    set (`fileSet`, given the batch as read, `batch`, whose file sets its
    Settings and the existing-record picker use), under its title (`fileSetTitleOf`), the format's title
    and the files' names in mono: a group
    per type of its other records, then each `AttentionNeeded` note as a
    line, one plain line each (information, not a
    `Notice`), then its Settings, and last the notes it folds
    (`Routine`)
    (`file-set-section/routine-notes.tsx`, `RoutineNotes`: a card whose fold
    line reads "6 routine notes · Show", the notes in the DOM only while it
    is open, which is its own state). It reads a note's job alone, never its
    text or format.
    A section is keyed by its set's id (`FileSet.Type`'s `id`), which a
    read again under other settings keeps, so it and its groups' paging,
    folds and open Settings survive one.
  - `file-set-section/file-settings.tsx` — a file set's Settings, at the end
    of its section, for a format with a settings picker in the registry: a
    `<details>`, its marker hidden, whose summary reads "Settings" in the
    accent and, muted, what the file set's settings say (the registry's
    `settingsLineOf`: a DICOM image's time zone, a LifeLabs report's time
    zone and health card province); its panel holds the format's registered
    picker, wired to `changeSettings` with this file set's id alone.
    Below the picker, while another file set of the format in the batch,
    unreadable ones counted, has other requested settings
    (`RequestedSettings.settingsAreEqual`, by value), a
    `LinkButton`, "Apply to all 3 groups of DICOM images"
    (`applySettingsToAllLabel`: how many file sets of the format, this one
    among them, and the format's `display.pluralTitle`), makes one
    `changeSettings` call naming every file set of the format with this
    file set's requested settings, which takes it away, so focus moves to
    the summary; otherwise nothing is rendered. A file
    set already read under equal settings is not read again. It takes the file set (`FileSet.Of<K>`), the batch's file sets
    and the requested settings, and shows this file set's requested
    settings, else as read (`RequestedSettings.requestedSettingsOf`). The summary says the settings
    as the reviewer set them; whether the plan shown was read under them is
    said once, above the import bar. Whether it is open is the element's own
    state. The picker being typed in keeps its element, focus and draft:
    that is `react-tundraish`'s `TimeZoneField`'s own rule, which takes a
    zone set from outside and leaves its own report echoing back alone. The panel is a card whose gap
    spaces the picker's fields (`file-settings.module.css`).
  - `automatic-choice-records/automatic-choice-sections.ts` — the
    `AutomaticChoiceSections` namespace, pure: the sections of the
    automatic-choice records read off a review and the records the page titled
    once (`sectionsFromReview`; `use-automatic-choice-records.ts` holds them, with how many
    records they hold, in a `useMemo`), every record
    that does not need a decision in exactly one resource type's rows, so a card's record
    is never also a row. `Sections` holds the `people`, the Patients and
    Practitioners that need no decision by resource type (Patient, then
    Practitioner, `PEOPLE_TYPES`; empty when there are none), and the
    `fileSets`, each a `FileSetSection` (its file set as Place gave it, `fileSet`, read or
    not, with the settings it was read under, and the notes its section
    says, every one of `notesOf` but an `ActionRequired` note, which is said
    above the write bar) holding its `rowsByResourceType` in the order the
    types first come. `isEmpty` is whether there are neither, and
    `rowsByResourceTypeOf` every section's rows in order. The file sets are
    the batch's as read, in plan order: format by format in registry order,
    each format's in the order of their first picked files (so a section
    keeps its place when a file set is read again). A file set that could
    not be read is one section however many files it holds, since a
    setting may be why and its Settings are where that is put right. A set
    has a section when it has a row, a note its section says, or settings
    (`hasSettings`). A record several sets bring is under the set it is listed
    under (`FileSetMember.takenFrom`). Its rows come from
    `automatic-choice-record-row/automatic-choice-record-rows.ts`, the
    `AutomaticChoiceRecordRows` namespace: a `Row` holds what the review says
    of the record (the fields of importer-core's `RecordReview`, from `recordReviewOf`:
    its plan entry, its label and how many records reference it), its label a `RowLabel`,
    never `Open`, since a record decided automatically always has a choice,
    its possible merges each with the title its option names it by, its
    title and detail (`wording/row-text.ts`, over the records the page
    titled once), and its reason line (`reasonLineOf`): its
    reason tag, for a Patient or Practitioner (`isPerson`) also its file and
    how many records reference it, then whether it is not needed; a person
    that is not needed says so in place of the count, since none of the
    records that reference it is written naming it. A row is
    made by `rowFromResolved`, for each record of the resolution that is
    decided (`isDecidedRecord`). Its entry is a `DecidedEntry` (`wording/reason-tag.ts`),
    one suggested for a `DecidedAutomaticallyReason`, so the reason is read off the entry
    and held nowhere else. A row is a class (`Row`) that is record keyed
    (`RecordKeyed`) and holds its record as reviewed (`RecordReviewed`),
    each by asking its entry, so its key, its resource type, whether it is
    changed or edited and its effective choice are asked of the row itself
    (`RecordKeyed.keyOf(row)`, `RecordReviewed.isChanged(row)`);
    `rowFromParts` builds one from exactly the parts given, for a test. A
    row is a `Data` value of only what its row
    shows, not the record's resolution: two rows are `Equal.equals` when each
    part is (the entry and the differences the same objects, the text the
    same, the possible merges equal), so a choice that resolves a record
    again but changes nothing its row shows gives an equal row. The sections
    are found again for each review, each row through the plan page memo
    (`PlanPageMemo.rowOf`), so a row is made again only when what it is made
    from changed, and the rest is grouping, in time proportional to the plan.
    `resource-type-group/resource-type-rows.ts`, the `ResourceTypeRows`
    namespace, is one type's rows (`fromRows`): its `listed` rows run
    changed or edited first, then by label (Update, Create, Don't add and
    not needed, Link to existing), plan order among equals (`rowOrder`);
    its `folded` rows are those the same as existing (`isFolded`:
    the suggestion's reason says so, `ReasonTag.isSameAsExisting`, and the
    reviewer neither changed nor edited the record, so a choice or an edit
    of another record never folds or unfolds it); and it holds its counts
    by label. It gives the rows' keys (a
    file set's menu acts on every record, folded ones included) and a page
    of rows (`pageOf`), by a `Paging` per kind of row: the listed rows
    `LISTED_PAGING`, the first 6, then 20 more per "Show more"; the folded
    rows `FOLDED_PAGING`, 750 at a time, so unfolding a group of
    thousands mounts one page of them. Long
    groups page with "Show N more" where the style guide prefers infinite
    scroll: the design chose it for these groups.
  - `automatic-choice-records/resource-type-group/resource-type-group.tsx` — `ResourceTypeGroup`, one type's rows, no landmark of its own:
    "MedicationRequest · 9" (every row, folded ones included), its status
    line ("2 new · 7 linked"), the `menu` its section passes in, if any,
    then its `ResourceTypeRowList`. A file set's section passes
    `file-set-section/set-every-record-menu.tsx`'s `SetEveryRecordMenu`, a
    `Menu` "Set every MedicationRequest" (Create all N, Reset to suggested,
    Don't add any, the last destructive); the people's section passes none.
    The group holds which of its records the existing-record picker is open
    for (`existing-picker/use-existing-record-picking.ts`, over
    `useRecordDialog`, handed the batch, whose file sets name the record's
    file): each row gets
    the one stable `openExistingRecordPicker`, and the group shows the
    picker itself, after its rows, from what the hook gives while it is open
    (`existingRecordPicker`, the picker's props, never markup).
    `ManualInspectionRecords` does the same for its cards. So a row and a card take
    neither the picker nor the plan it reads. A list hands the hook the
    entries of its own records, shown or not, and its heading.
  - `resource-type-group/resource-type-row-list/resource-type-row-list.tsx`
    — `ResourceTypeRowList`, the listed rows a page at a time, "Show N
    more", then "N same as existing · Show/Hide" over the folded rows, a
    page at a time too, with a "Show N more" of their own after them; each
    "Show N more" is the file's `ShowMoreItem`. The
    fold line is `plan/fold-line.tsx`'s `FoldLine`, which a file set's
    routine notes and the decode diagnostics fold under too: a full-width
    button on the sunken surface, its line and Show or Hide, whose state and content are
    its caller's. The
    rows, each "Show N more" and the fold line are one keyed list, so a row
    keeps its element, and its select its focus, when a choice moves it
    between the folded and the listed rows, and a "Show N more" keeps its
    focus as its rows come in above it. The last page takes its "Show N
    more" away, so focus moves to the select of the first row it shows. How many rows of each kind are
    shown and whether the fold is open are its own state, kept across a
    choice since the group is keyed by its type within its section; folding
    again puts the folded rows back to their first page, so unfolding never
    mounts more than one page.
  - `automatic-choice-record-row.tsx` and `manual-inspection-record-card.tsx` are `React.memo` over
    `propsAreEffectTsEqual` (react-kitchen-sink): a row or card renders again only
    when a prop changes in value (`Equal.equals`). The row is a `Data`
    value, a card's record review a `Data` value whose possible merges are a
    `Data` list (importer-core; `possibleMergesOfRecord` answers a record
    with none with the same empty list each time), and `openExistingRecordPicker` the same function on every
    render. The actions and `openRecord` they read from context are the
    same on every render too, so opening or closing the record sheet renders
    no row again. So after
    a choice a row renders again only when what it shows changed: the
    record chosen for; a record whose detail names a record whose title or
    "not added" changes; a record whose label, and so its last line,
    changes, an implied record becoming needed or not among them; and a record
    whose possible merges change. A card renders again when it is chosen
    for, when its possible merges change, and, every card, when the write
    starts or settles. A record merging into an existing record that
    records ahead of it in merge order contribute to has new possible
    merges once one of those records' entries changes, unless what they
    then contribute changes nothing (importer-core), and its row or card
    renders again then.
  - `automatic-choice-records/automatic-choice-record-row/automatic-choice-record-row.tsx` —
    `AutomaticChoiceRecordRow`, one row, its own markup: the
    row's title, detail and last line as one button that opens the record's
    sheet (`openRecord`), with a chevron at its end and a fill on hover, a Changed `Chip` and Reset (the import's `resetChoices`) only when
    the reviewer changed its choice (`RecordReviewed.isChanged`; Reset takes
    itself away, so it moves focus to the row's select), an Edited `Chip`
    once the record is edited ("Combined" for one with records combined into
    it, `editChipOf`, read off the row's `recordsCombinedIntoIt`), and its
    choice. Reset moves focus once its reset resolves `Changed`, so a
    reset the reviewer confirms first (`ImportActionsProvider`) moves
    focus once it is made. A reset or a choice can sort the row off its
    group's shown page or into its closed fold, unmounting it: a row that
    leaves the page holding focus hands it, as it goes, to its group's
    heading (`fallbackFocus`, the group's `headingRef`, passed through
    `ResourceTypeRowList`; react-kitchen-sink's `useFallbackFocusOnUnmount`). Its choice is `row-choice-select/row-choice-select.tsx`'s
    `RowChoiceSelect`, a native select (16px below 768px, so iOS does not
    zoom in on it, 14px from 768px) named "On import: {title}" of
    `row-choices.ts`' choices (`choicesOf`), each one's value its place in
    the list: one "Use {title}" per existing record
    (choosing it merges taking the fields that fill a gap,
    `RecordChoice.mergeFillingGaps` over its current differences; ", updated"
    and the success tone exactly when the merge the option stands for, the
    record's own when it merges into that record, else the one picking it
    makes, takes at least one of that possible merge's current differences, the
    neutral tone otherwise), then Save
    as a new record (accent) and Don't add (muted). The selected choice is
    the row's effective choice (`selectedIndexOf`): a merge selects its existing record's
    choice whatever fields it takes. While none is, "Select…" fills the
    select in the warning tone. After the choices, a Patient or a
    Practitioner that can be combined with another ends the list with
    "Combine with another Patient…" (`combineWithAnotherLabel`), which
    opens the combine dialog with its record ticked and changes no choice. Since a
    closed select changes its value per option on Windows and in Firefox,
    a choice the keys moved it to is held, shown (its tone too) but not
    made, and made on Enter or when focus leaves the select, so an edited
    record's confirm (below) opens once, not at each option passed.
    Arrowing back to the record's choice drops the one held, and so does
    Escape. The opened list changes the value once, on the pick, after a
    pointer press (a click or a tap) or the Enter that picks in a list the
    page sees keys in (Windows, Linux, Firefox), so that choice is made at
    once; a macOS menu opened from the keyboard keeps its keys from the
    page, so its pick is held like an arrowed one. The combine option is
    held too, and opens the dialog on Enter or a pick only: leaving the
    select on it drops it. A Patient's or
    a Practitioner's row also carries a link into the existing-record
    picker, under its select, which asks its group to
    open the picker for its record: "Use existing…" while the
    record has no existing record, else "Choose another existing record…".
    It is a link on its own, as tall as a tap needs, which a row with no
    existing record shows too.
    The picker puts focus back on the link when it closes; the link keeps
    its element when the row moves among the changed rows.
  - `import-actions-provider.tsx` — `ImportActionsProvider`, which
    `ImporterScreen` puts around the review on screen with the screen's
    actions and the Review machine's state the phase holds (`reviewing`). A record's edit is made over where it starts, so a choice,
    a reset or a pick that moves where an edited record's edit starts
    removes the edit (importer-core's `PlanEntry.withChoice`, `PlanEntry.keepsEdit`):
    one into, out of, or between merges into different existing records.
    One among no choice, Save as new and Don't add, which each start from
    the record's own resource, keeps it. One that changes what a record
    contributes to an existing record also removes the edit of every record
    after it into that record (importer-core's `ImportPlan.choose`). The provider provides the import's
    actions (`ImportActionsContext`), its `makeChoice`, `resetChoices`,
    `pickExistingRecord` and `takeBackSamePersonAnswer` each built, when
    called, by `choiceActionsOf`
    over its own `changeChoices` (built during render, they would hand the
    ref's reader to `choiceActionsOf` there). That builds no event: it takes the one the action
    built, asks the Review machine which edits it removes
    (importer-core's `ReviewMachine.editsRemovedBy`) and what it asks
    about (`makeConfirmScope`), and delivers that same event through the
    screen's `changeChoices`. Nothing asked, and the
    event is delivered at once; else the one `ChoiceChangeConfirmDialog`
    (`choice-change-confirm-dialog.tsx`) after the review asks first, worded by `choiceChangeConfirmWording` for a change
    of one record ("Remove your edits to this record?", "Your edits were made
    for this record's current choice, so changing it removes them. What
    you typed will be lost."), of one record with records combined into it,
    whose edit is the combined record's JSON ("Remove the combined record's
    JSON?", "This record's JSON holds what combining put together from the
    records combined into it, and any changes made to it. It was made for
    this record's current choice, so changing it removes it. The records
    stay combined.", **Change and remove JSON**), or several, by how many lose their edits
    ("Remove your edits to N records?", "N of these records have edits made for
    their current choice, so changing it removes them. What you typed in
    them will be lost."), and, when it removes edits of later records into
    the same existing record (`choice-change-confirm-scope.ts`'s `makeConfirmScope`), however many records it
    names, "Remove your edits to N records?" and "Your edits were made for
    the current choices of their records and of the records before them
    that update the same existing record, so this change removes them. What
    you typed will be lost.", each with **Change and remove edits**. The
    wording says edits, plural: one edit can change many fields. A change
    that removes no edit but takes records combined into another imported
    record out of their combinations, when the kept record of one of them is
    edited, asks too, naming each such kept record, whose JSON still holds
    what those records added and is where to edit it out: "Take this
    record out of the combination?", "What it added to Tyra Banks from a.har
    stays in that record's JSON: to take that out, edit Tyra Banks from
    a.har. Its identifiers no longer go with Tyra Banks from a.har: they
    go with it where it is written, and records that reference it
    reference it there.", **Change and take out**; for several, "Take 2
    records out of their combinations?" and "What they added to …". The
    identifiers sentence follows where the change sends the records: for
    Don't add, "… It is not added, so neither are its identifiers, and
    records that reference it keep a reference by identifier only, or no
    reference to it."; for a reset to no decision, "… wait on its own
    decision"; for several going to different places, "… go where its own
    choice sends it". A change that removes edits and also takes records
    out of combinations whose kept records are edited says both: its line
    ends "This change also takes a record out of its combination with
    Tyra Banks from a.har." and the take-out line, without what stays when
    the kept record's JSON goes too. The loss counts each edit once, what
    was typed apart from combined records' JSON: "The combined record's
    JSON will be lost." or "What you typed in 1 of them will be lost, and
    so will a combined record's JSON", adding "though the records stay
    combined" only when every one of those combinations keeps its records.
    Taking back a same-person answer that removes edits asks once for all of
    them, naming each record: "Change your answer?", "You are asked about
    these records again. The combined record's JSON, kept as an edit to
    Tyra Banks from a.har, will be lost, with any change you made to it.",
    then "So will your edits to …" (or "Your edits to … will be lost." when
    no combined record's JSON goes), **Change answer**. An answer to a
    same-person question asks as any choice does, but one that combines the
    records as new, which the combine dialog has already said the edits of,
    and is delivered at once.
    The change is made only on its yes, once
    the confirm has closed, and the action then resolves as the screen's
    does (`Changed`), so its caller can move focus; Cancel changes nothing
    and resolves `Cancelled`. So no control knows of the confirm: the row's select
    and Reset, the menu's items, the sheet's On import, a card's options
    the sheet's Take checkboxes, the update checkbox and the picker's **Use this record** call the actions with no
    knowledge of the confirm. Reset focuses the row's select on `Changed`, and the picker
    closes itself on `Changed`, so on Cancel it stays open. The actions are
    one object while the screen's are, each reading the Review machine as
    it is when called (react-kitchen-sink's `useLatestAsRef`), so a memoised row or card is not rendered
    again by a new plan or by the confirm. A change that is slow to apply
    is delivered behind its status (`useApplyingChoiceStatus`, below), once
    the reviewer has said yes, if asked. Its test pins a change asked about and
    not, Cancel and yes with the outcome each resolves,
    the wording for one record and several, a reset and a pick, a record
    taken out of an edited combination and of one not edited, a kept record's
    change, an answer that keeps records separate and one that combines them
    as new, which asks nothing, an answer taken back in one event once the
    reviewer agrees, the confirm naming the combined record's JSON lost, and
    the one actions object; and, for a change that lands many records'
    references elsewhere, the status shown before the change is delivered
    and, with the action unresolved, until the review is another, none below the threshold, none on
    Cancel and shown on the yes before the change is delivered, and the
    status a modal dialog that has closed by the time the action resolves.
  - `choice-change-confirm-scope.ts` — `ChoiceChangeConfirmScope`, a
    tagged union of what a choice change asks about, holding what its
    wording says, and `makeConfirmScope({ review, change, editsRemoved })`,
    `None` when it asks nothing: the edits it removes, of the one record
    it names (`Record`, or `KeptRecord` when records are combined into it),
    of the several it names (`Records`), or of records after them into the
    same existing record too (`RecordsAndLaterRecords`); else the records
    it takes out of combinations whose kept records are edited
    (`TakenOutOfCombination`, those kept records named); for an answer
    taken back (`SamePersonAnswerTakenBack`), the edits it removes
    (`SamePersonAnswer`: the records whose combined record's JSON goes, and
    the others, each named).
  - `use-applying-choice-status.ts` — `useApplyingChoiceStatus`, which
    delivers a choice change that is slow to apply behind its status. Its
    `deliverBehindStatusIfSlow` delivers a change at once unless it lands
    many records' references elsewhere (`referrersRetargetedIfMany`,
    below). Then it commits the status (`flushSync`; the hook's
    `retargetedReferrerCount` is how many the status says), waits for it
    to be painted (react-kitchen-sink's `afterNextPaint`: a task after the
    next frame) and only then delivers the change, since applying it holds
    the main thread for seconds at 10,000 records and a status set in the
    same task would never paint. The screen's `changeChoices` returns
    before the change is applied, so the status shows until the review on
    screen is another than the one the change was delivered to, and the
    action resolves only after that commit (react-kitchen-sink's
    `useValueChangeEffect`), so a caller that moves focus on `Changed`
    does so on a page that is no longer inert.
  - `many-referrers-retargeted.ts` — when a choice change is slow to
    apply: **`MANY_REFERRERS_RETARGETED`** (300), the one threshold, and
    `referrersRetargetedIfMany({ state, change })`, the records whose
    references the change lands elsewhere (importer-core's
    `ReviewMachine.referrersRetargetedBy`) when they are that many or
    more. Each is resolved again, at about 0.35 to 0.45 ms a record at
    10,000 records (#1566), so 300 take about the 100 ms a choice may take
    without a sign of work. Its test pins one fewer and exactly the
    threshold, and none for the same choice again and for a record no one
    references.
  - `applying-choice-status-overlay.tsx` — `ApplyingChoiceStatusOverlay`, the status of a
    choice change being applied: a `role="status"` line with
    react-tundraish's `InlineSpinner`, "Updating the references of N
    records…" (`updatingReferencesMessage`), in a card at the top of the
    window. It is a modal `<dialog>` for as long as it is rendered, so it
    is over everything open, a dialog the choice was made in too, and all
    of that is inert until it closes: nothing else can be asked of the
    page meanwhile, and no key closes it. It takes focus as it opens, and
    closing gives focus back to what had it.
  - `use-record-dialog.ts` — `useRecordDialog`, which item of a list is a
    dialog's active record (`activeRecord`), under its record's key, found
    by the function the list hands it (`itemUnder`: the record sheet's host
    reads the resolution by key, `OnePerRecord.get`; a picker's list finds
    among its own entries):
    `openRecord(key)` remembers the element that has focus and opens it,
    `switchActiveRecord(key)` makes another record active in its place and
    keeps what opened it (remembering what has focus only when the dialog
    was closed), both stable, and `close()` closes it and, when what opened
    it is gone from the page, focuses the list's fallback (focusable from
    script). Once the list no longer holds the active record, the dialog
    closes from that render on, unmounted rather than closed, so the hook
    then forgets the record and focuses the fallback itself. The record sheet's host and
    the existing-record picker's lists hold their dialog with it, each
    unpacking it under its own names (`openRecordSheet`,
    `openExistingRecordPicker`).
  - **Combining imported records.** Several imported records of one person
    are combined in the combine dialog, and from then on the page shows them as
    one kept record and the records combined into it.
    - `combine-records-dialog/combine-records-button.tsx` — `CombineRecordsButton`,
      "Combine Patient records…" (`combineRecordsLabel`, the one place the
      words are): a link in the heading of a Patient or
      Practitioner group of the people's section (the group's `menu` slot),
      and after the cards of Needs a decision for a type with a card there,
      as tall as a tap needs (`--tap-target`).
      It is offered only while two or more records of the type can be
      combined (importer-core's `combineCandidatesOfType`), holds whether its
      dialog is open, and combines through the import's
      `combineIncomingRecords` (`useImportActions`), which the provider
      delivers without asking: the dialog says what the combination replaces.
    - `people-section/people-section.tsx`'s `PeopleGroup` opens the same
      dialog from a row's select, with that record ticked
      (`initiallyTickedKeys`), and shows it (`useRecordDialog`), so the row
      takes no plan. A row offers it while its record and another of the
      type, anywhere in the import, can be combined. Focus goes back to the
      select, or to the section's heading when the row is gone.
    - `combine-records-dialog/combine-records-dialog.tsx` — `CombineRecordsDialog`,
      a `Dialog` titled "Combine imported records", in two steps, the first as
      wide as the page's other pickers (`width="column"`), the second the
      screen's, each a section named by its `h3` heading under the
      dialog's `h2` title. First,
      "Tick the Patient records that are the same", what combining does, and
      every record of the type that is combined into no other, a checkbox
      each, in one card with a row to a record as the existing-record
      picker lists its own: its title, for a Patient its birth date and
      gender (`RowText.personDetailIfAny`, which tell two people of one
      name apart), "Imported" and each of its files in a chip (those of
      the records combined into it too, `plan/file-titles.tsx`), where it goes now
      ("Saved as new", "Goes into the existing record …", "Not added",
      "Needs a decision"), and how many records are combined into it. Once
      two or more are ticked, the record the others are combined into is
      tagged "Kept" (`recordsToCombineOf`). A record with an identifier
      match on the server that may be its own is listed but cannot be
      ticked, and says why and what to choose instead, which its checkbox
      announces (`aria-describedby`). When two ticked records say they are
      different people (`different-entities-ticked.ts`'
      `differentEntitiesTickedOf`, every pair compared, fhir-r4's
      `EvidenceOfDifferentEntities.betweenResources`: for Patients, birth
      dates on different days; for them and Practitioners, names at odds), a warning over the actions says so, "Tyra
      Banks from a.har and Tyra Banks from d.har have different birth
      dates. Combine them only if they are the same person."
      (`differentEntitiesWarning`), each pair named once, the pairs with
      the same first record and evidence in one sentence ("… has a
      different birth date from … and …"); it warns, and the records can still
      be combined. While the combined record's JSON holds what the reviewer typed,
      a warning there says "You changed the combined record's JSON.
      Changing which records are ticked makes the combined record again and
      replaces what you typed." The action reads "Tick two or more records",
      disabled, until two are ticked, then **Check the combined record**.
      A record's line is `record-to-tick.tsx`'s `RecordToTick` over
      `record-lines.tsx`'s `RecordLines`, and the warning
      `different-entities-notice.tsx`'s, which a same-person question's card
      shows too. That card opens the dialog as its answer (`asAnswer`, a
      `CombinationAsAnswer`), at the second step for its own ticks, with no
      Back: Cancel goes back to the card. It shows the record the card's
      answer would make: the records combined in the plan its answer is made
      on (importer-core's `planToAnswerOn`), with what was said of who they
      are taken back, while the edits the combination replaces or removes
      are counted from the review's plan; the combined record is saved as
      new, and above its buttons the step says so and names the existing
      records the card offered that it is not
      (`savedAsNewNotAsText`: "This is saved as a new record, not as Tyra
      Banks, already on the server.", "This is saved as a new record." when
      none was offered), then that changing the answer later removes the
      combined record, asked first if it was changed
      (`ANSWER_CHANGE_REMOVES_LINE`). When the card's answer leaves the
      combined record to decide (`CombinationAsAnswer`'s `isLeftToDecide`),
      the JSON's line says it is used only if the kept record is saved as
      new, and above the buttons the step says which server records it is
      not and that it needs a decision on its own card
      (`leftToDecideNotAsText`: "This is not Tyra Banks, already on the
      server, but a record combined into it may be another: it needs a
      decision on its own card.").
      Second, "Check the combined record": the combined record in plain
      words (`combined-person-summary.tsx`'s `CombinedPersonSummary`, a
      card of label-over-value lines that stack at any width): its name as
      it goes by it (`RowText.nameIfAny`, the casing as the record has it),
      birth date and gender (`FieldValueText.shownValueOf`), each only when
      it has one, a Practitioner too, each followed by the files of the
      ticked records that state that value ("Tyra Jane Banks · from
      clinic.har", `FileTitles`, a ticked record speaking for the records
      combined into it before), or "your edit" for a value no ticked record
      states once the reviewer has changed the JSON; then how many
      identifiers it carries and from which files, no identifier's value
      shown, and its other fields by name ("maritalStatus and telecom").
      The summary reads the JSON as it stands (the draft's
      `resourceIfReadable`: parsed and decoded, whatever else keeping it
      would refuse); while it does not read, the summary is gone and above
      the buttons a warning says "The JSON can't be read: fix it to see
      the summary." (`JSON_UNREADABLE_LINE`), and Combine records says why
      when pressed, as below. Then
      the different-people warning again, then **Not used**
      (`values-set-aside-list.tsx`, nothing when the JSON sets nothing
      aside): a line for each field, reason and value that
      stands among core's `valuesSetAside`, naming each record that states
      a value set aside ("gender: female is used; male from Tyra Banks from
      b.har is not.", `values-set-aside-lines.ts`' `valuesSetAsideLinesOf`,
      the wording's `valuesSetAsideLine`) by what it writes: "… and the
      records combined into it" for a record with records combined into it,
      "… as it goes into the existing record T. Banks" for the kept record
      going there, and a line for each thing
      another record's identifiers lack, which keeps them out of the JSON
      and the write ("identifier: 12345 from Tyra Banks from b.har is not
      added: it has no system.", `identifiersNotAddedLine`), each value as a field's entry reads
      (`field-value-text.ts`' `shownEntryOfWire`, a name from its parts
      with its titles and suffixes, from its text only with neither a given
      nor a family name; a name that is the one its record goes by is
      said once, as the record: "covers Tyra Banks from a.har"), and each value whole as
      JSON under **Show values** when one is an object or cut short, two
      values from one record labelled by what the line shows of each, and
      numbered, "(1)", "(2)", when those read alike; past
      five lines the first four show and the rest fold under "Show all
      N". Then **Show the JSON** (`SHOW_JSON_LABEL`), a `<details>` closed
      at first and opened for the reviewer when an edit is refused. In it,
      what the JSON is (`combinedRecordJsonLine`: the new record, or what is
      written into the existing record, or used only if the kept record is
      saved as new; it shows the identifiers of all the records, which
      cannot be changed), how it was made (`madeFromLine`: it starts from
      the kept record, or from what it writes into the existing record, and
      adds each field and list item the others lack), and, unless an
      answer's card opened it, that it is kept as an edit to the kept
      record, which stays when a record is taken back out of the
      combination and which an existing record chosen for the kept record
      later removes, asked first "if you changed it"
      (`editRemovedByLaterChoiceLine`: the page asks only when that removes
      an edit, and the JSON is one only when it is other than what the kept
      record writes without one, the others' identifiers apart); these
      lines describe the JSON field. Then the combined record's JSON to
      edit ("Combined record JSON", `ResourceJsonField` over a
      `useResourceEditDraft`) and, beside it or under it below 768px, "Made
      from": each ticked record under its name,
      read only as reviewed, one open at a time (`<details name>`), at
      first the first record combined into the kept one, which the combined
      record's JSON starts from unless it goes into an existing record.
      Above the actions it says when the records could not be combined and the
      JSON is the kept record's alone but for the others' identifiers
      (`isCombined` false), when the JSON
      replaces edits of
      ticked records, why an edit is refused (the resource editor's
      rules, so the identifiers cannot be changed), whether the JSON can be
      read, then, in muted lines, where the combined record goes
      (`whereCombinedRecordGoesLine`: "The records are saved as one new
      record.", or an answer's line in its place, above), and, when it sets
      a value aside, which stands where two records disagree
      (`disagreementLine`: "Where two records disagree, the one listed
      first stands", what the kept record writes into an existing record
      first when it goes there, with the exception that a fuller name
      stands for the shorter names it covers, and mixed case for capitals,
      only when a name was covered). **Combine records**
      delivers one `IncomingRecordsCombined`: the first ticked record in the
      import is the kept one (`recordsToCombineOf`; the reviewer is never
      asked), the others are combined into it, and the JSON is its edit,
      with the kept record's own identifiers alone (importer-core's
      `editOfTerminalFrom`: the combination writes the others'); when
      that is what the record writes with no edit, none is sent, which
      clears an edit it had. Back goes to the list with the ticks as they
      were and keeps the step, hidden, with what was typed, so going on
      shows it again; a tick changed makes the combined record anew. Cancel,
      Escape, the × and a click outside change nothing: at once while the
      JSON is as made, else after "Close and lose what you typed?",
      "Nothing is combined, and what you typed in the combined record's
      JSON will be lost." (**Close and lose changes**), a `ConfirmDialog` beside
      the dialog; an Escape the browser closes the dialog on without letting
      it be refused asks the same once it has closed, and shows the dialog
      again with focus back where it was (react-tundraish's `Dialog`); an
      Escape the browser applies to the confirm and the dialog together
      closes the confirm only; the step tells the dialog, as the JSON changes, whether
      it holds what was typed (`isChangedFromSeed`). The combined record is read off the
      plan once per selection, when the second step opens
      (`synthesizedCombinationOf`), never as the reviewer types. Focus is on the
      first checkbox still to tick, then on the second step's heading (the
      step opening at its top), and back on the
      link or the select when the dialog closes; a combination that leaves fewer than two
      records to combine takes the link away, and focus then goes to the
      heading over it (`fallbackFocus`).
    - A combined record's row says where it goes in its reason line, in place
      of its tag ("Combined into Tyra Banks from a.har, which is saved as
      new", `wording/combined-record-text.ts`' `combinedIntoTextOf`, read off
      `ImportPlan.terminalChoiceOf`: "…which goes into the existing record
      …", "…which is not added", "…which needs a decision"), and shows that
      choice first in its select ("Combine into Tyra Banks from a.har", there to show:
      only the dialog makes it). Its label is `Open` while nothing is
      decided for its kept record. Its card says the same sentence under
      its meta line, then how the record leaves the merge ("Choose another
      option to take this record out of the combination.",
      `combinedIntoTextWithWayOutOf`), with the kept record its first option, selected
      (`combined-into-kept-option-card.tsx`), and is not open: the page asks
      at the kept record. Its sheet has "Combine into this imported record",
      selected, over the same two sentences (`record-choice/combined-into-kept-option.tsx`),
      no links into the JSON editor (`RecordEditLinks` shows nothing), and
      `record-edit/edit-kept-record-note.tsx` in their place: only
      its identifiers go with the record it is combined into, wherever that
      goes, so
      the kept record, a link that shows it in the sheet, is where to
      edit. Any other choice takes a
      record out of the combination, and asks first when the kept record is
      edited (`ImportActionsProvider`); nothing changes which record is kept.
    - A kept record's row counts the records combined into it ("1 record
      combined into it"), and its card and sheet list them under "Combined into
      this record" (`combined-records-list.tsx`,
      `record-sheet/combined-records/combined-records-section.tsx`). A row's
      dependencies key in the plan page memo holds the kept record's entry,
      or the combined records' entries.
    - A record combined into one nothing is decided for is one decision, at
      the kept record: the write bar's "N decisions to make", the
      record its button goes to, and the summary card's "N open" read
      `ImportPlan.keysToDecide`. A line of counts says "combined" for
      `CombinedIntoNewRecord`, and for `CombinedIntoUndecidedRecord`, a
      record combined into one that still needs a decision; labels that
      share a count word are one part (`labelPartsOf`), so a group's line,
      a file's line and the summary card agree on what is open. The summary
      card and the written counts leave the combined records out.
    - `resource-editor/use-resource-edit-draft.ts` — `useResourceEditDraft`,
      the draft of an edit of one resource (its text, seeded once, whether
      it is other than seeded, `isTextChanged`, and `isChangedFromSeed` for
      a text about to be set, so a holder learns it in the same update, the
      resource the text reads as, `resourceIfReadable`, the
      refusal of the last try to keep it, `tryKeepText`), which the
      resource editor and the combine dialog both hold, and
      `resource-json-field.tsx`' `ResourceJsonField`, the mono `<textarea>`
      both show it in.
    - Their tests: `combine-records-dialog/combine-records-dialog.test.tsx`
      (the two steps, the record that cannot be ticked, the seed JSON for
      three records, an edit, the event, no edit when nothing is added, a
      refused identifier change, Back and Cancel, the combined record made
      once per selection, the different-people warning, the ask before
      closing over typed JSON by each way out, the line that a tick change
      replaces what was typed, the step headings, the summary with the
      files of each value, a covered name and which value stands, the JSON
      closed at first, an edit shown in the summary, JSON that cannot be
      read, the values not used, and the link); `combine-records-dialog/values-set-aside-list.test.tsx`
      (the lines of values set aside read off a real combination, an
      identifier without a system not added, none for records that agree,
      the fold past five lines and Show values);
      `people-section/people-section.test.tsx` (from a row: the record
      ticked, focus, the combination, which rows offer it);
      `wording/combined-record-text.test.ts`;
      the rows', cards' and sheet's tests for each choice a kept record can
      have; and in `importer-screen.test.tsx` three files of one person
      combined into one written Patient that the same files then match.
  - `existing-picker/existing-picker.tsx` — the **existing-record picker**: point an
    incoming Patient or Practitioner at an existing record Find candidates did
    not offer. It opens for a record of a type an existing-record query can
    be made for (`ExistingRecordQuery.queriableResourceTypeOf`), from its
    row's link, its card's link or its sheet. It is react-tundraish's
    `Dialog`, titled "Existing records", and opens over the record sheet
    when the sheet opens it. It heads "Choose an existing Patient record", "For Tyra
    Banks from a.har" (the file the hook that opens it names, `fileTitle`), then a search field ("Search", its placeholder what
    a search of the type looks at), then the records as radio rows in two
    groups: **Similar records**, the record's existing records
    (`PlanEntry.existingRecordsToMergeInto`: the record's matches, best grade first,
    each with its grade as a badge in a tone no screen reader announces as a
    success or a warning, Certain and Probable info, Possible neutral, then
    the one the reviewer chose, with no grade), filtered by the search's words over their title, subtitle and
    identifiers; and **Other existing records**, the server records of the
    type the search finds, those already listed left out. A row shows the
    record's title (`existingRecordTitleOf`), a Patient's birthDate and
    gender (`existingRecordSubtitleIfAny`), its qualified identifiers' values in
    mono, and "updated YYYY-MM-DD" when it says. Under the groups, never inside one, so it is
    there when a group lists none: the list's end, which reads the next
    page as it scrolls into view (infinite scroll), says with Try again that
    a next page could not be read (the records before it still listed, the
    selection with them; Try again takes itself away as the page is read
    again, so it moves focus to the status line), or says the
    server found more records than are listed, whether the page limit or a
    next page the client can't ask for cut the list off; one status line, always mounted so it is announced,
    saying "Searching the existing records…" while nothing is read yet,
    while a new search is read under the last one's records (which stay
    listed, the selection with them), or while more pages are read for a
    list that lists none yet; a danger `Notice` when a search fails before
    any records are read (never an empty list); and, only once the list is read to its end, "No records
    match “q”." or, with no text, "There are no existing Patient records.".
    A selected record the search no longer lists once it lands is not
    selected, nor is it once a later search lists it again. Once one is, what merging into it would change in the plan
    under review (`possibleMergeIntoPicked`, once per selection): the
    card tray's list of differences (`DifferenceList`), or "No fields
    differ", and each identifier the merge adds. A selected record that
    another record of the import collides with (`importer-core`'s
    `otherRecordCollidingWith`: the server holds it under the id that
    record would be saved as new under, written since the plan was read)
    shows a warning in their place, "This is the server's record of Pat
    Park, which this import also brings. To merge into it, choose the files
    again.", and cannot be used. Last, a footnote saying
    what a grade is read off, while a record listed has one, over Cancel
    and Use this record, which reads "Choose a record" and is disabled until
    a record listed is selected, and while the one selected cannot be used. Using it calls the hook's
    `pickExistingRecord` and closes the dialog; Cancel, Escape and the × close it
    leaving the choice as it was. The search field takes focus once the
    dialog opens, and the `Dialog` puts focus back on what opened it (the
    row's link, the card's link) when it closes. The list that holds the
    row or card holds which record the picker is open for and renders the
    picker itself, after its rows or cards, so the picker stays until its
    dialog closes though a pick folds the row away or sorts it below its
    group's shown page. The link that opened it is then gone from the page,
    so focus goes to the list's heading, which is focusable from script.
    The picker is open only for one of the list's own records: when a read
    again drops the record, or moves it to the other list, the list holds
    none from that render on, so a later read that brings the record back
    does not open it. `ManualInspectionRecords` asks the hook before it shows
    nothing, so this holds while no record needs a decision. The lists it shows are
    computed once per search and selection,
    not per keystroke. A third
    group, "Other imported records", picking which would merge two incoming
    records, is #1470 and not built.
  - `existing-picker/use-existing-record-search.ts` — `useExistingRecordSearch`, the
    picker's records: the search field's text, searched once typing pauses
    300ms (`useDebouncedCallback`), through TanStack Query and
    `useRunAuthed`, keyed under `SERVER_RESOURCES_QUERY_KEY` so a write
    invalidates it, never stale on its own, and the last search's records
    kept while the next is read (`keepPreviousData`). Its paging
    (`ListPaging`, `LIST_PAGING`: 50 to a page, 10 pages at most) is a
    parameter, which a test makes short. No text lists the type's stored
    records a page at a time (`fhir-r4/clients`' `searchPageOfType`), up to
    the page limit or to a next page the client can't ask the server for,
    then said to be cut off. Any other text is searched on
    the server, each search read up to the same end and said to be cut off alike
    (`searchPagesOfType` under the type's own search parameters: the
    importer builds only the parameters). What it finds is `Searching`,
    `Failed` (a search that read no records failing) or `Found` with its
    records, split as react-kitchen-sink's `pagedQueryStatusOf` splits a
    paged read; where its list ends (`ListEnd`: `Complete`, `MorePages`
    with a stable way to read the next page, `NextPageFailed` with the same
    way to read it again, `CutOff`) and whether they are the last search's
    (`isUpdating`).
  - `existing-picker/existing-record-query.ts` — the `ExistingRecordQuery` namespace, pure:
    what the text asks for, by the type searched (`fromSearchText`), and the one list
    of the types it has a query for (`QueriableResourceType`: a Patient and a
    Practitioner): blank text every record
    (`Everything`); for a Patient, text typed as a date (`1990`, `1990-01`,
    `1990-01-02`) those born on it, within the year or month for a partial
    one, and for a bare year those carrying it as an identifier's value too
    (`BornOn`, a `birthdate` search, and an `identifier` search); for a
    Patient or a Practitioner, any other text those whose name holds every
    word (a `name` search for any of the words, each found kept only when
    its title holds them all) and, for one word, those carrying it as an
    identifier's value of any system (`NameOrIdentifier`). Also
    `holdsEveryWord` (case and accents aside) and `queriableResourceTypeOf`, a
    record's type when a query can be made for it. A row and a card ask
    `queriableResourceTypeOf` whether to link into the picker, the list asks it
    before showing the picker, the picker and its search are typed by
    `QueriableResourceType`, and the picker's text by type (`SEARCH_PLACEHOLDERS`,
    `GRADED_ON_LINES`) is keyed by it.
  - `wording/reason-tag.ts` — why a record is suggested what it is: what a card's
    meta line says (`decisionReasonOf`, which names the records combined
    into a record that the server may hold, `combinedMayBeOnServerOf`),
    either kind of record's reason in one line, as its sheet says it
    (`suggestionReasonOf`, from the record's `RecordReview`, naming records
    by the batch's file sets), and a row's tag,
    the suggestion's whatever the reviewer
    chose or edited since (`reasonTagOf`, of the reason alone, which holds
    what the suggested merge changes as the plan was made): "Identifier
    match · same as existing" (`isSameAsExisting`, which the fold reads
    too), "Identifier match · N field(s) differ", or, with no field
    differing but an identifier the existing record lacks,
    "Identifier match · adds an identifier"; or "New · no match".
    `DecidedAutomaticallyReason` is a suggestion's reason that
    `Suggestion.isAskedOfReviewer` does not list under Needs a decision, so a
    row's tag is exhaustive over what a row can have; `AskedReason` is its
    complement, so what a card says is exhaustive over what a card can
    have: a card takes an `AskedRecordReview`, a record review whose entry
    is suggested for one. A person's last line adds its file and its
    referrers; a record that is `Unneeded` adds that it is not written, for
    a person in place of its referrers.
  - `open-record-chevron.tsx` — `OpenRecordChevron`, the chevron at the end of
    a control that shows a record in the sheet: a row's text, a card's title
    and a reference in the sheet.
  - `row-detail-text.tsx` — `RowDetailText`, a row's detail as shown: its
    text, or an identifier's value in mono.
  - `wording/row-text.ts` — a record's title, which its row, its Needs a
    decision card and its sheet all show (`rowTitleOf`, read off its resource
    as reviewed: a person's name, else the resource's one-line summary,
    `wording/describe-resource.ts`' `summaryIfDescribed`, else its designation
    (`RecordDesignation.designationOf`)), an existing record's title in an option (`existingRecordTitleOf`:
    the same, else its literal reference), an existing record's subtitle in
    the existing-record picker (`existingRecordSubtitleIfAny`, read off the
    stored resource), and a row's
    detail (`RowDetail`): a
    Patient's birthDate and gender ("No birth date"), a Practitioner's key
    identifier in mono ("No identifier"), any other record's resolved
    references as `field: display`, but those held in an extension
    (`extension`, `modifierExtension`: `isListedInRowDetail`), which are
    counted last, "3 extension references" ("No references to these records" for none), the display
    being what a reference shows a reader (`readableDisplayOf`): the title
    of the record of the import it names
    (`PlanResolution.ResolvedReference`'s `namedRecordKey`, the plan's own
    naming, `namedRecordOf`), whatever its choice, else the reference's own
    display, either with " (display only)" when the reference as resolved
    names nothing by literal or identifier (`isDisplayOnly`), as a
    reference to a record not added with no key identifier does. A reference with neither has no part, and two
    parts that read the same are one. A record's sheet shows such a
    reference by its literal, else its identifier's value
    (`referenceDisplayOf`), so a reference to an identifier several
    records carry, which the plan names none of them by, still shows there.
    `referencedRecordOf` is a record as a reference names it: its key, its
    type, its title and how the plan counts it; the plan page memo holds every
    record of the resolution so by its key (`ReferencedRecords`), which a
    record's sheet also reads.
  - `wording/describe-resource.ts` — a resource's one-line summary per type, read
    off the decoded resource's summary fields (`summaryIfDescribed`, `None`
    for a type with no summary or one whose summary fields say nothing).
    A summary field left `null` by the decode, or `undefined` by a resource
    no decode made, says nothing. A MedicationRequest or MedicationDispense
    names its drug however it states it (`MedicationChoice.labelOrCode`: the
    inline concept, else the `display` of `medicationReference`), then its
    status. A CodeableConcept and a Quantity are
    shown as fhir-r4 gives them (`CodeableConcept.labelOrCode`,
    `Quantity.text`), the same two rules `field-value-text.ts` reads them
    by, so a value reads the same in a title and in a difference.
    An ImagingStudy reads as its modalities' codes in series order and its
    description, then the day it started (`CT Chest · 2024-03-02`,
    `PT CT Whole body · 2024-03-02`): a date as written, an instant as the
    day it falls on in the reader's own time zone (`nameIfAny` reads
    the zone of the review's `readAt`, which `useImportMachine` reads in
    `DateTime.layerCurrentZoneLocal`), which is the zone a DICOM import reads its
    files' dates in unless its settings say another, so the row and the
    study's name at Choose files say the same day. A DiagnosticReport
    reads as its code, the day of its `effective[x]` in the same time zone
    (a period's start and end days, one day when they are the same), how
    many results it lists, and its status
    (`Laboratory report · 2026-08-13 · 2 results · final`); its decode holds
    `effective[x]` as an instant, so a date written without a time is its
    UTC midnight and reads as the day before west of UTC (LifeLabs, the
    only format that makes one, writes an instant). A
    ServiceRequest reads as its `code`, else as its first identifier typed
    an accession number (`fhir-r4`'s `IdentifierTypeCoding.AccessionNumber`,
    HL7 v2-0203 `ACSN`, whatever its system): `Accession 12345`.
  - `write-complete-notice.tsx` — a section labelled by its heading,
    **Import complete**, then a success `Notice` of what was created,
    updated and linked, with **Import more files** as its action, which the
    screen passes in (`onImportMoreFiles`): it empties the staged batch and
    starts over. Under the notice, react-tundraish's `ItemList` lists the
    results by file: one item per file set of the review written, titled by
    its format's display title, with its file names over the summary card's
    line for it (`fileSetLinesOf`).
  - `file-set-title.ts` — `fileSetTitleOf`, how the plan titles a file set
    from its format and picked files: its format's display title (its
    `format` is a `FormatKind`, so the registry always has it) and its files' names
    (`FormatDecode.titleOf`). A file set's section, an action-required
    notice's list and Import complete all title a set through it.
  - `wording/plan-text.ts` — every sentence, label and plural the page shows.
    `LABEL_WORDING` holds how the page words each label of the plan
    (`PlanResolution.Label`), one row per label, in the order the summary
    card and a line of counts list them: its count word, what became of a
    record ("new", "updated", "linked", "not added", "not needed", "open"),
    which a file set's line, a group's line and Import complete say after a
    count; whether the summary card counts it (`isCountedOnSummaryCard`),
    headed by its count word capitalised (`summaryHeadingOf`); and the state
    a record's sheet gives a reference to a record with it. Counts and states
    say what became of a record; only the choices a reviewer clicks ("Save as
    a new record", "Use Tyra Banks", "Don't add") use action words. The page says "identifier match" for an
    identity match (a match on `MatchBasis.ByIdentifier`): the tag
    "Identifier match · …" (`identityMatchTag`, `IDENTITY_MATCH_ADDS_TAG`) of
    a record with one, and the count "N identifier matches"
    (`DecisionReason.IdentityMatches`) of a record with several. An
    identifier is what the page already says a record is matched by
    ("Matched by identifier", "adds an identifier"), and a record's identity
    match is found through its identifier: by a search for it, or under the
    id Place derived from it. A source file's is the exception: it is found
    under the id derived from its bytes and name, and tagged alike.
    Everywhere but in those strings, prose and names say identity match. The
    order of the listed rows by label is not wording, so it stays beside
    its rule (`ResourceTypeRows`' `rowOrder`).
    `wording/record-text.ts` — `updatedOnOf` (when a stored resource was
    last updated), `fileTitleOf` (the names of the files of the file set a
    record is listed under, looked up in the batch by its id with
    `fileSetWithId`; a list computes it and hands it to a memoised card, the
    record sheet's heading and the existing-record picker as `fileTitle`) and `statedIdentityFieldsOf` (name, birthDate, gender for a
    Patient; name for a Practitioner). `wording/field-value-text.ts` — a top-level
    field's value as shown (`ShownValue`: its text, and the whole of it
    when cut short): each name as shown, an address as its lines,
    each contact point as its system and value, each with its `use`;
    identifiers as their values (in mono); `extension` as how many; the
    common FHIR shapes by what they say (a Narrative as "Narrative", a
    CodeableConcept, Coding, Reference, Period or Quantity as its text);
    anything else as compact JSON cut short at 80 characters, the whole in a
    tooltip (`field-value.tsx`'s `FieldValue`, which takes it as `shown`).
    `differenceValuesOf` shows two values that
    differ but would read alike as JSON.
- **`src/registry.ts`** — the React half of the closed format registry (above).
- **`src/sources/`** — the import's file sources, in a folder each. Every
  source here yields `PickedFile.NamedBytes` (`{ fileName, bytes, lastModified }`,
  the modified time `None` for a file off the server); the id a
  pick is known by is `importer-core`'s `readPickedFiles` to mint, and nothing
  in this directory does. Each component holds its own state and
  handlers, but for the staged batch, which the screen holds, and shows
  what it reads in small parts beside it.
  `sources-text.ts` holds every word they show.
  - `staged-batch.ts` — the `StagedBatch` namespace, pure: the files
    gathered at Choose files and not yet read. A file from this device is a
    `LocalFile` once identified, `Recognised` by the registered format whose
    `detect` claimed it (a `FormatKind`, which keys the registry that titles
    it), with its bytes, or `Unrecognised`, its name alone, either with
    its `contentHash` (the base64 SHA-256 of its bytes, the digest a source
    file's `Attachment.hash` carries), and a
    `StagedLocalFile` in the batch: that `LocalFile` under an `id` no other
    file staged since the batch was empty has, each with its own Remove.
    Two files with one hash are the same file, whatever their names or
    sources: a ticked row is known by its `SourceFileRow.contentHash`, when
    it carries one. `withLocalFiles` stages a file to be read at most
    once, and `withServerFiles` ticks a row only if it is a new file: each
    skips a file that is the same file as one staged to be read, or as one
    to be read brought earlier in the same drop, dialog or tick. An
    unrecognised file is never read, so it skips only itself brought again
    under its own name: recognition depends on the name too, and
    `IM0001.dcm` is staged beside an unrecognised `IM0001` of the same
    bytes. Each holds the files it skipped in `skippedDuplicateFiles`
    until the batch's next change: each a `SkippedFile`, a `LocalFile`
    (`Local`) or a row (`Server`), which the picker names. Two copies of
    one file would be read as two file sets whose records share their
    provisional ids; a row with no
    hash is staged, and the read sets aside a pick that is the same file as
    an earlier one (`importer-core`'s `claimPicks`). The ticked source files are a
    `SourceFileSelection`. `localFilesToRead` is the recognised files in the
    order staged, and `countToRead` how many files Continue sends: an
    unrecognised file is never sent and never counted.
  - `import-file-picker/` — `ImportFilePicker` is Choose files over the
    staged batch it is given (`batch`, `applyBatchChange`): the drop zone (a
    button that opens the file dialog), a line naming the formats read,
    **Choose a folder** (a browser opens a folder in a dialog of its own),
    the read failure, a warning naming the files the latest drop, dialog
    or tick skipped as already added, the files staged **From this device**
    (`staged-local-file-item.tsx`'s `StagedLocalFileItem`: titled by the
    format's registry title over the file name, with **Remove**, which
    takes itself away, so focus moves to the next file's Remove, else the
    one before, else the drop zone; an
    unrecognised one titled by its name, tinted and saying so), the server source file rows (`ServerSourceFileRows`,
    their selection the batch's ticked source files), and **Continue with N
    files**. The two lists' headings are `<h2>`s, one level under the
    page's `<h1>`. A drop or a dialog stages every file it yields, recognised or
    not, but for a file already added; `local-file.ts`'s
    `identifyLocalFile` reads a file's bytes, hashes them, and identifies it as a `LocalFile` against the registry's formats in
    registry order (no format's `decode` runs while staging); the picker,
    its rows and the server rows all read the registry themselves. Continue fetches the
    ticked source files (`fetchSourceFiles`, in the order the selection
    holds them) and, once it is painted busy (react-kitchen-sink's
    `afterNextPaint`), calls `onContinue` with the
    recognised files from this device, then those, as one batch: the read's
    first stretch holds the main thread, so a batch sent in the same task
    would leave the page still until it ends. From the press to the plan
    page Continue is busy: fetching, then the read and the plan (Planning),
    and the review's start, which the import applies before the phase
    becomes Reviewing; its spinner turns on the compositor, so it keeps
    turning while the main thread is held. It is busy
    (`aria-busy`, react-tundraish's `InlineSpinner`, **Reading…**) while it
    fetches and while `readStatus` is `Reading`, doing nothing then, marked
    unavailable with `aria-disabled` rather than `disabled` so it keeps
    focus through a fetch or read that fails, and disabled while the batch
    would send nothing. While `readStatus` is `Reading`, **Cancel import**
    stands before it (`onCancelImport`, the plan's words). It takes itself
    away, the read status back at `NotAsked`, so focus moves to Continue
    (`useValueChangeEffect`), the batch there to send again. A fetch that
    fails keeps the batch, and the rows say so under
    their heading. A folder is the same batch path: a DICOM study arrives
    as a directory of hundreds of `.dcm` files. While Continue's batch is
    fetched and read it stays as it was sent, so the plan and the batch
    Cancel import comes back to are the same: the drop zone, Choose a
    folder, each Remove and the server rows' selection
    (`selectionDisabled`) are disabled, and a drop stages nothing.
  - `server-source-file-list/` — the uploaded source files on the FHIR
    server. `server-source-file-rows.tsx`'s `ServerSourceFileRows` is the
    heading, what a failed fetch of the selection says (`selectionFetchFailed`), one
    flat list of rows, the next page loading as the list's end scrolls into
    view, each with a selection
    control and an explicit **Preview**; it holds no selection
    (`selection`, `onSelectionChange`, `maxPicks`), but a toggle hands the
    caller the selection with the row in its listed place, since only the
    rows know the server's order. With `selectionDisabled` every row's
    control is disabled, its Preview still open. What its caller passes as `children` (the
    list's action) shows after the rows once the server lists any. It spans every
    registered format through `PickedFile.FromDocumentReference` under that
    format's constants. `SourceFileRows` shows what it holds: a failed load,
    the first page loading, none, or a `SourceFileRowItem` per row: titled
    by its format's registry title (`row.format`) over its file name, which
    wraps rather than being cut short, with its date and Preview beside it,
    or under it below 768px. A line says while the next page loads.
    `server-source-file-list.tsx`'s `ServerSourceFileList` is those rows
    with a selection of its own and one action that fetches every selected
    row and hands them on as one list (`onPick`); it is exported for the
    anonymizer shell's `serverSource` slot. The action shows once there are
    rows, disabled while nothing is selected. `source-file-selection.ts`
    holds a selection, the selected rows in the server's listed order (rows,
    so a row ticked on a page no longer loaded can still be fetched, and
    keeps its place among the ticked rows), and its one knob, **`maxPicks`**: left out there is no cap,
    and the action is **Use selected as source**; `maxPicks={1}` renders
    the rows as radios sharing a name, so selecting one deselects every
    other, and names the action **Use as source**; any other cap disables
    the remaining checkboxes once it is reached. The rows decide nothing
    about what an import _is_, and group nothing: a row that names a
    `context.related` resource shows it as a secondary line, "source of"
    the reference's `display`, or "source of an imaging study" for a
    reference with none (`sourceOfLine`), never the literal; the selected
    rows go on as one batch, and the format's `decode` groups them.
    - `source-file-preview/` — `SourceFilePreviewDialog`, the raw-contents
      modal a row's Preview opens. Its body reads the source file back once
      per open and says while it loads or that it could not be read;
      `SourceFileContents` shows its bytes by its format's content type: DICOM through the DICOM preview, a
      PDF in a sandboxed frame at a `blob:` URL, JSON or a HAR pretty-printed
      (as it is when it does not parse, nothing inline above 5 MiB), anything
      else as a notice of its size.
- **`src/queries/`** — the reads. `source-files.ts` is the paged, format-blind
  `DocumentReference` search: one request per page with `category` set to
  the comma-joined `system|code` tokens of every registered format
  (`SOURCE_FILES_CATEGORY_TOKEN`), each returned resource classified by
  dispatching `PickedFile.isSourceFile` over every format's `sourceFileFormat`
  in registry order (disjoint by construction) so rows are tagged with the
  format they came from, each row dated by the stored resource's own
  `meta.lastUpdated`; plus `fetchSourceFile` — the one
  fetch-and-decode through `PickedFile.FromDocumentReference` under that
  format's constants, which a selection's fetch (`fetchSourceFiles`, every
  row of one) and the preview modal read through.
  A later page is the previous bundle's `next` link, followed verbatim;
  `keys.ts` holds the query-key roots.
- **The source file is a record of the plan Place minted.**
  Every pick's source file `DocumentReference` is minted by `importer-core`'s
  Place step, which `readPickedFiles` runs over every format's `decode`, under
  that format's constants, and its file set's file-set records start with the source files of its picks, each keyed `<pick
  id>/source-file/<fileName>`. The shell neither mints it nor keys it, and
  dispatches on no format tag to get it: the plan suggests a choice for it like
  any other record. Its id is deterministic in the file, so the `meta.source`
  links survive a re-read, and a file re-picked off the server mints the source
  file it came from, which the plan links to rather than writes again. The
  source-file list query is invalidated after every write that was sent (a fresh
  source file is a new `DocumentReference` the picker should list next time).

## Traps

- **The read half writes nothing, and the split is the whole product.**
  Reaching the import plan issues no writes — `decode` requires no client,
  only the PDF extractor, and planning only searches and reads the server —
  and Import writes exactly the resolution on screen (`ImportWrite.of`) with
  no re-parse. A test pins this on the wire (no writes to reach the plan, and
  the reads are the source list, the identifier searches (one per type for
  the records, one per type for the external references) and one batch
  reading what is stored under the ids the import would write); do not add a
  write to the read path (e.g. an "auto-upload on pick") that would collapse
  the opt-in seam.
- **The page resolves no plan.** The Review machine resolves the plan as
  it makes each review, and the phase holds the review from Reviewing to
  Done. The page shows that review, and Import sends the write it holds,
  so the write sends exactly the resolution on screen.
- **The write lands whole or not at all, and a failed write keeps the
  plan.** The plan is one `transaction` bundle, which the server lands every
  entry of or none (`fhir-r4-rust`'s `batch_bundle_at_base.rs` pins HFS doing
  so). `persistTransactionBundle`'s error channel is `never`, so a refusal is
  every entry's outcome failing under the one cause, not a raised error: the
  page goes back to Reviewing with `WriteFailure.Refused` for a `4xx`, and
  the plan and its resolution as they were, so Import can be pressed again.
  A `5xx` (a gateway's `504` on a slow commit among them) or an outcome of
  `HttpStatus.NO_RESPONSE_STATUS` does not say whether the transaction landed: that,
  and a run that failed outright, is `Unanswered`, and the page says it is
  not known whether the records were written. A transaction never sent (a
  resource that does not encode) is `NotSent`, and the page says the
  records could not be sent to the server. One not sent because the server
  holds a record under a derived literal the write creates is
  `WouldReplaceStoredRecords`, and the page says the server now holds a
  record where one would be saved as new. Any `2xx` answer but a
  `202 Accepted` is the import done, since the transaction landed whole. Nothing
  offers a way off the page while the write is in flight, since it lands
  whatever the page shows.
- **`ServerSourceFileList` never writes.** The list is a search, a selection is
  a `DocumentReference` GET, and a preview is the same GET plus a bytes
  render. It is exported into the anonymizer shell's `serverSource` slot
  precisely because it is read-only; do not add a write to it — the preview
  modal is deliberately not editable, either.
- **The source file list is format-blind and disjoint from web traces on the
  same axis.** The list searches `category` for `SOURCE_FILES_CATEGORY_TOKEN` —
  the comma-joined `system|code` tokens of every registered format's
  source file coding (`WEB_TRACE_CODE_SYSTEM|har-archive` for HAR, the LifeLabs and DICOM
  systems for theirs), built at module
  load from `PickedFile.categoryToken` over each format's `sourceFileFormat`,
  so it cannot drift from what the mint writes. It is one
  `fhir-r4-react/smart` `fetchDocumentReferencePage` read per page, run on the
  page's SMART runtime (`useRunSmart`), each later page the previous bundle's
  `next` link verbatim. Each returned resource is
  classified in registry order through `PickedFile.isSourceFile`; the predicates
  are disjoint by construction (each tests a different `system|code`),
  so at most one claims any row and a row no predicate claims is
  dropped. Web traces sit under a different category code on the same
  system; `isWebTrace` and any format's source-file predicate never both
  hold. The list must never surface a trace.
- **The picker identifies each local file syntactically through the
  registered formats' `detect`, not a full parse.** `identifyLocalFile`
  runs `FormatDetector.claiming` over the registry's formats, so every
  format's `detect` runs on every file staged — cheap on purpose — and a
  file no format claims is staged by name, shown as not recognised in the
  list next to the control the reviewer just used, and never sent. The
  full parse still runs in that format's `decode` one step downstream, so a
  file staged as recognised whose bytes are malformed lands in the import
  plan as an unreadable file set of its own rather than a batch-wide error.
- **The list carries rows, not source files.** A source file's bytes are the whole
  file, potentially megabytes (a multi-MB HAR, a PDF); `SourceFileRow` holds
  only the id, its classified format, and, each as an `Option`, the title,
  the attachment's `hash` (`contentHash`, which Choose files compares a tick
  by), the reference to what it is a source of, and the stored resource's
  `meta.lastUpdated`.
  `fetchSourceFile` reads a file the reviewer selected or previewed. Listing
  the bytes to render a title would pull every source file onto the device to
  draw a list.
- **A selected row decodes through its format's source file codec and keeps
  the bytes verbatim.** `fetchSourceFile` decodes
  `PickedFile.FromDocumentReference` with the row's format's
  `sourceFileFormat` provided as the `PickedFile.Format` service, as
  `importer-core`'s Place step (`fileSetsOf`) provides it to build each
  pick's source file — so a
  resource that is not a source file of that format fails as a `ParseError`,
  never yields nonsense. It hands on the stored file's own name and bytes and
  nothing else: re-picking mints the source file it came from, because the id is a
  hash of exactly those two.
- **A row's Preview action opens a read-only raw-contents modal that
  renders the file itself.** The modal fetches through
  `fetchSourceFile` (the same read as a pick) and picks its renderer from the format's
  `sourceFileFormat.contentType`: PDF via
  a `<iframe>` at a `blob:` URL over the
  bytes (revoked on unmount), JSON pretty-printed inside a `<pre>`
  capped at `JSON_PREVIEW_SIZE_LIMIT` (5 MiB) with a "Download raw"
  fallback for a giant source file. The modal writes nothing and offers no
  editing — a preview is inspection, not another entry point to the
  review flow.
- **A source file's id is derived from its bytes and name, so re-importing upserts.**
  Place's mint derives the resource id with `localResourceId` over the file's SHA-256 and
  name — deterministic, not a per-pick uuid — so its bundle entry is a PUT to a
  stable `DocumentReference/<id>` and re-importing the same file under the same
  name overwrites in place rather than piling up duplicates; a file re-picked
  off the server mints the source file it came from. The attachment's
  `hash` and `size` still describe the bytes, and the source file states no instant
  at all. (Result ids are also
  deterministic — `FileSetId.make` over the format tag and each picked
  file's id — so there is no client-side `crypto.randomUUID()` anywhere in
  the flow.)
- **Upload takes bytes, not text.** The source file mint stores the file
  verbatim so a truncated or mis-encoded upload is preserved and the
  attachment `hash` means something. `PickedFile.bytes` is a `Uint8Array` from
  the picker all the way to the mint, and nothing in between re-encodes it.
- **A group format's files are re-picked together or not at all.** Picking one
  source file of a study off the server yields a one-file study, which is a
  different `ImagingStudy` than the one that was imported. That is why the rows
  are multi-select and every ticked row goes on in one batch, and why each row
  shows what it is a source of (`context.related` — a study's source files name the
  `ImagingStudy` they were read into, displayed as the study's title, which
  `subject` cannot distinguish, since every study of one patient shares it). The line is a label, not a grouping:
  what the rows make up is the decode's `groupBy` to decide.
- **The drop zone is a button, so drop is an enhancement rather than the only
  path.** The zone itself opens the file picker on click, so the whole
  surface is keyboard-reachable and screen-reader named; the
  `<input type="file">` it opens is visually hidden (the global `.sr-only`)
  but kept a named input (`aria-label="Import file"`), not `display: none` —
  some upload implementations refuse an invisible input — and is out of the tab
  order (`tabIndex={-1}`), since the button already opens it. The folder pick's input is
  the same, named `aria-label="Import folder"`; `webkitdirectory` is set on it
  through a ref rather than as JSX, since React does not declare the attribute
  and writing it as a prop would need a cast.
- **The source-file list runs on the page's SMART runtime, one way.**
  `useSourceFilesQuery`, the fetch of a selection, and the preview modal's
  fetch all read `useRunSmart()` (`SmartRuntimeContext`, which
  `SmartHandshakeGate` provides), since the listing's next-link read needs
  `SmartClient`, which the router context's `useRunAuthed()` runner is not
  typed to provide; the query also exposes
  `sourceFilesInfiniteQueryOptions(runSmart)` taking the runner, for a test
  that drives the query itself. The rest of the slice reads
  `useRunAuthed()`. There is no prop-threaded way in.
- **A button whose label changes in place holds its widest label.** It
  spreads react-tundraish's `widestLabel(...)` with every label it can
  show, none assumed the widest, so it does not change width, nor move
  what sits beside it: Continue ("Choose files to continue", "Continue
  with 1 file", "Continue with N files" at the widest count of as many
  digits as files are staged, **Reading…** as its busy label), Import
  (**Importing…** as its busy label), `GoToRecordButton` (the label at 1
  and at the widest count of the plan's records), the existing-record
  picker's Use this record ("Choose a record"), a row's "Use existing…"
  ("Choose another existing record…", its label at the end of that width
  from 768px), Edit JSON (Change edit) and the fold line's Show (Hide).
  A count is given at `widestCountUpTo` the most it can reach. "Show N
  more" fills its row, and the other buttons' labels do not change while
  they are on screen. Such a button is an inline block, not a flexbox: a
  rule that places its label uses `text-align`.

## Testing

Property-based where there is an invariant, example-based where there is a
behaviour to document — see
[Property Testing Reference](../../../docs/Testing/Property%20Testing%20Reference.md)
and [React Testing Reference](../../../docs/Testing/React%20Testing%20Reference.md).
Use the workspace-local `node_modules/.bin/vp` for jsdom runs.

- `sources/import-file-picker/import-file-picker.test.tsx` mocks only the two runner seams
  (`useRunAuthed` and `fhir-r4-react/smart`'s `useRunSmart`), both one real
  SMART runtime, and drives the whole picker over
  a stub `HttpClient`; the runner is built through `fhir-r4-react/smart`'s
  `buildSmartRouterContext` so a bearer token rides the wire and the test can
  assert `Authorization: Bearer …` and the search URL against the recorded
  requests. It holds the staged batch above the picker as the screen does
  (`StagingPicker`). The three-paths test synthesizes a `DataTransfer` for the drop,
  uploads to the hidden input for the pick, and ticks a row for the server source,
  then sends all three with one Continue (each local `harFile` carries its
  own HAR text, so two names are two files); the rest stage over two picks
  and skip a file already added and its renamed copy, saying so,
  leave a row unticked that is the same file as one staged, naming it as
  the list does (an untitled row as untitled) until a Remove,
  Remove one file of two, move focus from a Remove to the next file's,
  the previous one's or the drop zone, disable the drop zone, Choose a
  folder, Remove and the server rows while the batch is read, a drop then
  staging nothing, list an unrecognised file without
  sending or counting it, disable Continue while it would send nothing,
  send the batch only in a task after the next frame, once Continue is
  painted busy, show it busy, unavailable and focused while the batch is read and keep the
  batch, and the focus, when the read fails, offer Cancel import only
  while the batch is read, focus moving to Continue when the read is left,
  and keep both when a ticked source file cannot be fetched;
  the server source file fixtures are hand-built `DocumentReference` JSON with base64
  `data` so a `Uint8Array` from jsdom's realm never has to satisfy the codec's
  `instanceof` check.
- `sources/server-source-file-list/server-source-file-list.test.tsx` drives the
  list over the same seams: paging, selection under each cap, the selection
  handed on in the server's order, a failed fetch keeping the selection,
  an untitled row, what a row is a source of (by its reference's display, or
  by kind when it has none), a failed first load, and Preview (JSON, a PDF, JSON
  above the size limit, and any other content type as a notice of its
  size); and `ServerSourceFileRows` alone holding no selection and saying
  when its caller's fetch failed.
  The sources' pure rules are tested beside them without rendering:
  `sources-text.test.ts` the failed read's notice, whole, for each
  `PlanningFailure`;
  `staged-batch.test.ts` staging, Remove, what is sent and what is counted;
  `server-source-file-list/source-file-selection.test.ts` the selection
  under each cap and in the server's listed order; and
  `import-file-picker/local-file.test.ts` how a local file is identified.
- `importer-screen.test.tsx` is the end-to-end one: it replaces only the router
  seam and drives the whole flow over `fhir-r4-in-process-server`, which
  `screen-server.test-helpers.ts` wraps with
  `fhir-r4-in-process-server-test-helpers` to log every request, which the
  tests read back through the importer's own views, and to refuse a write,
  fail a search or hold a transaction. It
  pins the opt-in seam (no writes to reach the plan, and only searches and
  reads), the summary of a capture, Import as one transaction holding every
  record and its source file (each record's `meta.source` naming it), the
  complete notice, a refused transaction keeping the plan and Import pressed
  again, a re-import with nothing to import and no Import button, a source
  file re-picked off the server linked rather than written, a Patient two
  server records carry the identifier of left open and blocking Import, the
  Needs a decision cards (a capture of one person off a second FHIR server,
  `screen-fixtures.ts`' `tyraBanksHar` over `SERVER_A` and `SERVER_B`,
  offered the stored Patient, not selected, and once picked written as one Patient
  carrying both servers' identifiers that both subjects name; two stored
  namesakes left not selected, blocking Import, with its need-a-decision count focusing
  the card's first radio, and each of the namesake chosen, Save as a new
  record and Don't add written as chosen; the update checkbox partly
  checked, then taking every field, then none; every control of a card
  disabled while a held transaction is in flight; a refused write still
  said after a choice, and gone once Import lands; each Observation that
  names no patient on a card saying so, Don't add selected and Import not
  waiting, and only the one saved as new written; one given the import's
  Patient as its `subject` in the editor of the sheet its card opens, its
  reference followed to that Patient's sheet, focus back on the card, still
  not added until it is saved as new, then written on that Patient; two results
  whose number a stranger's stored result carries, and a Patient whose chart
  number a stored Patient with another birth date carries, each on a card
  saying so, nothing chosen and Import waiting, the stranger's records not
  written over; a stranger's Patient and results asked about together when both
  share a number; a twin's results asked about while her
  Patient is saved as new; and the Patient and order of a second person whose study
  states the first's chart and order numbers), a person's capture, and results
  two sources number alike or a study stored with a literal subject alone,
  imported again once her Patient is merged into a stored one asking nothing
  (`plan-again-on-server.test.ts` plans a LifeLabs report again under another
  health card province: its Patient and each of her records are asked about), the Decided
  automatically rows (a re-import with every row folded behind "N same as
  existing", each tagged the same as existing once shown, nothing written;
  a person changed to Don't add, its Changed chip, the counts moving, its
  referrers' detail still naming her, by identifier, and Reset; a group's Don't add any,
  Reset to suggested, and Create all writing new records; an identifier
  match whose field differs, its update selected and written; a folded
  row's select keeping focus when it is changed, and getting it back on
  Reset; focus on the group's heading when Reset puts a row back into the
  closed fold; every select and menu disabled while a held transaction is in
  flight), the record sheet (a row's text opening its record's sheet,
  Don't add chosen there the row's choice and the counts', and focus back
  on the row; an identity match's overwritten field taken in its changed
  fields, the row then its update, an Observation's reference followed to
  its subject's sheet with focus on that title and back on the
  Observation's row once closed, and the field taken written; a record's
  JSON edited in its sheet's editor, its row then Edited with the detail as
  edited, and the transaction carrying the edit; the edit removed in the
  sheet and the record written as decoded; a read again under another time
  zone not carrying an edit over, said above the write bar until the next
  choice), the existing-record picker (a Patient with no birth date, whose
  server record is named only as text so no search matches it, merged into a server Patient picked from every
  existing Patient through the row's link, its select listing choices
  only, focus in the search field and back on the link, the same element
  once the row is changed,
  written as one Patient under the stored id carrying both identifiers that
  both subjects name; a row's identity match, graded Certain, merged into
  another stored Patient picked, both then its options; a card's stored
  record picked, then an option of the card, selected; Cancel and Escape
  leaving the choice and putting focus back; a search finding none, and a
  failed search's notice; a person found by every word of a name, a birth
  date, a bare year (born in it, or carrying it as an identifier), a year
  and month, and an identifier's value; Reset taking the record picked
  away; a record picked still merged into it once a study is read again
  under another time zone; a record picked while the files are read again
  taken at once and kept on the plan read again; what merging would change
  shown before it is used, and only the field that fills a gap written,
  the stored phone number kept; Escape as a `cancel` event closing it), a
  file set's Settings (a DICOM study read again when its time zone
  changes, the plan read before kept on screen and Import disabled until
  the read lands, the settings field keeping its element and focus, a
  capture's row keeping its Don't add, a choice made while the read is in
  flight kept, and the plan read again written; a field a merge took that
  no longer differs dropped, so the update becomes a link; a change made
  in one study's Settings setting that study alone, the other study's
  summary and field as they were; a read
  again whose search fails keeping the plan and saying once, above
  Import, that the records could not be matched; one whose read is
  rejected saying that the files could not be read again, its Try again
  moving focus to the Import these records heading; still saying
  why after a refused write, and Try again reading again and writing the
  plan read again;
  a study's routine notes folded after its Settings, and no Settings for a
  capture), two DICOM file sets stating one StudyInstanceUID under two
  PatientIDs saying their shared note as one warning above the write bar,
  listing both files apart under it, not in either section, Import still
  enabled, two such studies in one pick as two warnings, each naming its
  own files, the red lines of an unreadable and an unrecognised file with no record read
  from either, Continue busy and focused while a read is in flight,
  Continue busy at every change to the page from its press until the plan
  page shows, Cancel
  import while it is in flight coming back to the batch with focus on
  Continue, the read's signal aborted and nothing written, a failed search
  and a runner that rejects the read each keeping the batch to send
  again, Import busy, the plan saying it is importing and no way to leave
  while a held transaction is in flight, Import complete listing each
  file's results, focus moving to the current step after Continue reaches
  the plan and Import reaches Import complete but not on first render, and
  to the write failure notice when a refused write comes back to the plan, Cancel
  import coming back to the batch, and to the batch the plan holds
  when Remove and a drop are tried while it is read, Import more files coming back to an
  empty one, and a batch of
  several files with a DICOM study among them. It
  re-wraps `TextEncoder` output through the ambient `Uint8Array` (a jsdom
  single-realm workaround; the production encode stays `new
  TextEncoder().encode(text)`). A transaction holding a write
  `failWrite` picks is refused whole, as HFS refuses it.
- `import-again.test.ts` pins, with no page, that the same files imported
  again write nothing: each import golden's picks (`GOLDEN_CASES` from
  `synthetic-data-core-js/test-helpers`) imported by `importWithSuggestions`
  onto the in-process FHIR server, then again onto what that wrote. The
  document golden writes its `Binary` again (#1888), so its case is marked
  as failing.
- `rexall-external-ids.test.ts` pins, with no page, that prescriptions
  sharing one of carebook's external ids stay apart: captures
  (`rexall-captures.test-helpers.ts`) imported by `importWithSuggestions`
  onto the in-process FHIR server.
- `importer-screen.settings-keys.test.tsx` replaces the DICOM decode with
  one that keys each file's Patient by the equipment time zone (no format a
  jsdom test can read changes a key with a setting), and pins that a time
  zone change says the choice it could not carry over above the write bar, keeps
  the other, and stops saying so at the next choice.
- `plan/wording/plan-text.test.ts` pins the page's sentences as whole values (the editor's refusals, each write failure's and a file's settings' among them), and as a property that a file set's line
  leaves out exactly its zero parts and its parts sum to its records; `plan/wording/record-text.test.ts` pins the file title
  a record is listed under and the identity fields a resource states; `plan/wording/field-value-text.test.ts` pins each field's text, a field's entry as shown, and as
  properties that a scalar reads as itself and a value of no common shape as
  compact JSON cut short at 80 characters, and the two sides of a difference
  that would read alike shown as JSON;
  `plan/merge-differences.test.ts` pins what the page reads off a record's
  possible merges (the fields they differ on, whether one differs on a
  field, the identity fields none differs on, the fields taken and their
  share, a field taken that no longer differs counting for nothing, the
  identifiers a merge adds, the possible merge a choice merges into, and a
  field taken or left keeping the rest); the lookups that find them are importer-core's
  and tested there;
  `plan/automatic-choice-records/automatic-choice-sections.test.ts`
  pins as properties over arbitrary plans (records two file sets bring,
  implied file-set records, records not needed, identity matches whose suggestion
  fills gaps) that every record that needs no decision is in exactly one
  group and none that needs one is, that the people's section holds
  exactly the Patients and Practitioners and each file set's section its
  own records, and that changed rows come first and the fold holds exactly the unchanged identity matches with nothing to merge, and as examples the order by label, an edited record listed first, out of the fold as an update, its row not equal to its row before the edit, a record the same as the existing record another record merges into folded whatever the reviewer chooses for that other record, and a file set
  with a row, with notes alone, or of a format with settings (an unreadable
  file set of one included, a DICOM study of two files one section) getting
  a section, in the batch's order, one
  with none of them, or with an action-required note alone, not, an
  action-required note left out of its section's notes;
  `plan/automatic-choice-records/resource-type-group/resource-type-rows.test.ts`
  pins a page of listed rows (6, then 20 more) and of folded rows (750 at a
  time), each to the last, and none more after exactly one page, and a
  record combined into an undecided one counted as combined, not open; `plan/wording/reason-tag.test.ts` and
  `plan/wording/row-text.test.ts` pin the tags, titles and details whole (a
  reference to a record with no choice yet titled by that record), and the
  suggestion reason a sheet says for a record that needs a decision and
  one decided automatically, an identity match's tag the same whatever
  the reviewer chooses for it or edits;
  `plan/automatic-choice-records/automatic-choice-record-row/row-choice-select/row-choices.test.ts` pins the choice each effective choice selects, ", updated"
  exactly when the merge a choice stands for takes a current difference,
  and a choice's merge filling that possible merge's gaps, and
  `row-choice-select.test.tsx` renders the select picking a choice and its
  placeholder while none is the record's, its arrowed choices (the keys
  pressed with user-event, the change per press fired as Windows and
  Firefox fire it) held, under the provider over an edited record with
  nothing asked mid-sweep and the one held asked for on Enter, the one
  held made on leaving, none once arrowed back or after Escape, and a
  pointer's pick and an Enter pick in the opened list made at once, the
  pointer's dropping the one held;
  `automatic-choice-record-row/automatic-choice-record-rows.test.ts` pins a
  person's reason line naming its file and another record's not, and a
  person not needed counting no referrer, whether its referrer is not added
  or written without naming it;
  `plan/existing-picker/existing-record-query.test.ts` pins what text asks for by type
  (and, as a property, exactly the words typed whatever the spacing), the
  words a text holds and the types a query can be made for;
  `plan/use-record-dialog.test.tsx` pins that the dialog has the record
  it is opened with active and switches to another in its place, closes
  once its active record leaves the list and stays closed when it comes
  back, focuses the fallback on close only once what opened it is gone,
  and keeps what opened it through a switch;
  `plan/existing-picker/existing-picker.test.tsx`
  renders the picker searching, with no server record, with a failed
  search, paging as its end comes into view until a short page limit cuts
  it off (three reads), saying a search was cut off though nothing it read
  holds every word, and keeping
  the last search's records and selection while the next is read, the
  selection dropped once it lands without it and not back once a wider
  search lists the record again;
  `plan/automatic-choice-records/resource-type-group/resource-type-group.test.tsx`
  renders a group's heading, counting its folded rows, its status line,
  and the menu its section passes, if any;
  `resource-type-row-list/resource-type-row-list.test.tsx` its first page,
  "Show N more" and the fold line, the folded rows only while it is open,
  with no "Show N more" of their own when they fit one page, else
  a page at a time with their own "Show N more", back to their first page
  when folded again, the pages shown kept across a choice that moves a
  folded row to the listed rows, focus on the first row the last "Show
  N more" shows, and focus on the group's heading when a reset sorts a row
  off the shown page or a choice puts it back into the closed fold;
  `plan/action-required-notes.test.ts` pins two sets carrying an equal
  note as one note naming both, different notes each their own, in the
  order first met, and other jobs left out;
  `plan/decode-diagnostics-section/decode-diagnostics-section.test.tsx`
  the diagnostics folded under their title, and once unfolded what they are
  for above Copy, which copies the text shown, then reads Copied and says
  so in a status line, and, when the clipboard refuses, a danger `Notice`
  above Copy saying to copy the text by hand, Copy unchanged;
  `plan/fold-line.test.tsx` the fold line's Show and
  Hide, `aria-expanded` and its toggle;
  `plan/automatic-choice-records/file-set-section/file-set-section.test.tsx`
  a note that needs attention as a line and the routine notes folded until
  unfolded;
  `plan/automatic-choice-records/file-set-section/set-every-record-menu.test.tsx`
  sets every record of a group from its menu, the rows not shown and those
  folded included;
  `plan/write-bar/write-section.test.tsx` renders what the Import these
  records section, its bar and the lines above it say for each state, that the bar's status line and the lines of what was not carried over are announced from live regions there before they change, that nothing is docked while the card is in the window or below it, that the same content docks once it is scrolled past with its own descriptions and no second live region, inert while it fades out and gone with its height on the root once the fade ends, and that it hands focus to the card's Import as it leaves, `plan/summary-card/summary-card.test.tsx`
  the summary's title and open count and `summary-files.test.ts` its file
  lines and picked-file count, and
  `plan/manual-inspection-records/manual-inspection-records.test.tsx` a card per
  record that needs a decision, under its DOM id, its title opening its
  record's sheet but not while the write is in flight;
  `plan/manual-inspection-records/same-person-question-card/same-person-question-card.test.tsx`
  drives the card over the real Review machine and the page's confirm, with
  the write bar's way to the first decision beside it: what it lists, ticks
  and says in each state, each answer, each in one event, a partial
  answer, Change in one event after each kind of answer with its first
  ticks back, Cancel on its confirm leaving the card as it was, an existing
  record offered, two existing records of one name offered with nothing
  ticked, a shared identifier of two people, the records an answer leaves
  linked to no one, a record the server may hold answered with another
  into its server record or combined as new, the check step saying it is
  not that record, with one card left and nothing to decide, that record
  ticked alone not put into it from the card, an answer into it refused
  above the buttons when another record of the import is the server's
  record of it, a record with its own card decided there listed as one
  that cannot be ticked and its server record no longer offered, records sent to two server records on their own
  cards, a record with its own card left unticked and the others kept
  separate, a question asked again after a reset with its ticks and the
  record its answer makes, the person named by the combined record's name,
  records combined by hand with one the server may hold, the kept record's
  card naming it on its meta line and no card for it, where the write
  bar's "1 decision to make" moves focus, sent there into a server
  record, and saved as new there, focus going to the question's title as
  that card goes, a record from outside the question combined by hand into
  one it asks about, which the server may hold as another, the check step
  and the answered card saying the combined record needs a decision, never
  that it is saved as new, and everything disabled while the write is in flight;
  `plan/wording/same-person-question-text.test.ts` its sentences, and
  `importer-screen.test.tsx` four files of a person and her namesake
  written as two Patients;
  `plan/automatic-choice-records/automatic-choice-record-row/automatic-choice-record-row.test.tsx` renders a row suggested new, whose text
  opens its record's sheet, an
  identity match's update, each with its choices only and its link into
  the existing-record picker, a changed row reset, an edited row's
  chip, with Reset only for a changed choice, and a kept record's chip,
  Combined;
  `plan/manual-inspection-records/manual-inspection-record-card/manual-inspection-record-card.test.tsx` renders a
  card not selected, with an existing record selected, with Don't add
  selected, for a record several existing records carry the identifier
  of, and for an Observation, which the card and its existing record's
  option title by their summaries, as their rows do. Both pin that a row or card is not rendered again when its parent
  renders it with the same props, and is rendered again once a prop
  changes. `plan/manual-inspection-records/manual-inspection-records.test.tsx` pins that the list, rendered
  again with the same review under the same actions, renders no card again.
  `plan/import-actions-context.test.tsx` pins that the two lists, rendered
  again by their parent under the same actions, render no row or card
  again, and every one under new actions, and that `useImportActions`,
  `useOpenRecordAction` and `useWriteInFlight` throw outside their providers.
  `plan/automatic-choice-records/automatic-choice-records.test.tsx` pins, over the batch
  `plan/generated-batch.test-helpers.ts` builds, which rows and cards one
  step renders again, one test per case this file lists under
  `automatic-choice-record-row.tsx` above, and
  that every card and no row renders again when the write is sent and when
  a write that failed settles back at its review.
  `plan/automatic-choice-records/automatic-choice-records.warm-and-cold.test.tsx` holds, over random
  steps (choices, merges taking fields, existing records picked, resets,
  reads again under renamed records), that the two lists rendered through
  every step show what they show rendered once from a review of the same
  plan through a new memo, every fold open.
  `plan/record-sheet/record-sheet.test.tsx` renders the sheet of a record suggested
  new, of a record combined into another and of that kept record, with the
  files of them all, of an identity match and of a record that needs a decision, each
  option with what describes it, the Suggested chip and its reason, each
  option's choice made by a click and by the arrow keys, the update
  checkbox partly checked, then taking every field, then none, the picker
  opened over the sheet from Change and from the button of a record with no
  existing record, neither offered for a type with no existing-record
  query, the existing record named while another option is chosen, with
  Change only once it is used, the existing record the suggestion merges into used over one
  listed ahead of it, and no Suggested chip on another, the Details' reference, and the sheet closing on its × and on
  Escape; then the changed fields with their two values, one field taken
  and another left with the rest of the merge kept, none taken, and no
  changed fields for a merge the import does not differ from or a record
  that merges into none; how many records reference a record by type and
  field; the records that reference a Patient not added, with the warning;
  a Patient referenced by its provisional literal alone counted alike in
  On import, Referencing records and Referenced by;
  and the references a record makes, one followed to the record it names
  with focus on its title, and a reference that names no record of the
  import as a plain row; and the editor opened over the sheet on the record
  as written, an edit kept, the record then Edited under its edited title,
  the edit changed from where it stands and removed with focus on the link
  left, text that is not JSON refused with the editor left open, and
  nothing kept for text kept as it was; the editor of a merge opened on
  what the merge writes under the existing record's id, with the merge's
  line, nothing kept for it untouched, and an edit of it kept with the
  fields only the existing record holds; the new record's line; and Edit
  JSON and Change edit disabled while the files are read again, Remove edit
  not; Remove edit asking first and keeping the edit on Cancel; and an
  edited merge's changed fields read only under "Your edit decides this
  record's content.", Remove edit there bringing back the fields ticked
  with focus on the first checkbox.
  `resource-editor/resource-editor.test.tsx` pins the editor's helpers
  (what `tryKeep` refuses and keeps, a record with no id included, the
  resource as written decoding back to itself, the empty arrays and nulls
  decoding puts back left out of it at every depth and those a passthrough
  holds kept, long values shown as
  placeholders, each its own, and restored where an edit removes, inserts
  or swaps the elements around them) and its dialog as a whole: an edit
  kept, nothing kept for unchanged text, for text only laid out another
  way or on Cancel, which closes at once over untouched text and asks
  first over typed text, as Escape, the × and a click outside do, each
  refusal said in the page's words with the parser's or decoder's under
  Show details, the line JSON stops at, a placeholder's edit warned of,
  kept anyway or gone back from, and a long value kept whole where its
  placeholder moved. Each
  section's folder holds its reading's test:
  `changed-fields/use-chosen-contribution.test.ts` each changed field's
  values, whether it is taken or overwritten and the choice reversing its
  take, an
  edited merge's fields under its edit with none to take, and none for a
  record that merges into none;
  `stubbed-referrers/use-stubbed-referrers.test.ts` the referrers listed,
  how many more, the Patient warning counting subject referrers only, none
  of either for a record that is no Patient, only referrers written (new
  or updated) listed, counted and warned of, and no section while the
  record is added or no record written references it, with
  `stubbed-referrers-section.test.tsx` rendering three listed records,
  each with the display its stub keeps, with "And 2 more." and no warning,
  "no display" for a stub that keeps none, and nothing for a record that
  is added;
  `incoming-reference-counts/use-incoming-reference-counts.test.ts` the
  counts by type and field in the order each first comes, and none for a
  record nothing references; and
  `outgoing-references/use-outgoing-references.test.ts` the references a
  record makes, to a record of the import and to none (a literal that
  spells no R4 type stating none, a versioned literal its type), each with its state whatever the named
  record's choice, a reference by an identifier two records carry, one
  keyed by it, naming neither, and none for a record that makes no
  reference.
  `record-sheet/use-referrers.test.ts` pins the referrers with their
  fields, a referrer by provisional literal the plan counts too, the
  display each field keeps (a person's name, none for a record keyed by
  identifier), a referrer listed once whatever fields and however
  many references name the record, and no referrer by an identifier two
  records carry, for the one keyed by it or the other, and that
  `useReferrers` gives the same list again while nothing it reads changes.
  `record-sheet/record-sheet.test-helpers.ts` holds the reviews of records
  that reference each other these share.
  `plan/record-sheet/record-sheet-host.test.tsx`, under StrictMode, renders the
  import plan page and pins that a row's text opens its record's sheet, a
  choice made there is the row's, focus goes back to the row, or to the
  Decided automatically heading when the choice folded the row away, the
  sheet stays open through a read again that keeps its record, does not
  open again for a record a read again dropped once a later one brings it
  back, focus on the Decided automatically heading once it is dropped, renders no row again when it opens or closes, and follows a
  reference without rendering a row again, focus back on the row that
  opened it once closed.
  `plan/existing-picker/use-existing-record-picking.test.tsx`, under StrictMode, pins that
  the picker does not open again for a row a pick folded away once it is
  unfolded, nor for a row a pick sorted below its group's shown page once
  "Show more" shows it, nor for a record a read again dropped while it was
  open once a later read again brings it back, focus on the group's heading
  once it is dropped, nor for a card whose record
  stopped needing a decision once it needs one again; that it closes when
  a read again moves its record from its group to the cards; and that
  focus goes back to the link that opened it, or to the group's heading
  when a pick folded that link's row away. It pins too the hook's
  `existingRecordPicker`: none while closed or for a record of a type no server query
  is made for, else the picker's props for the record, whose pick is that
  record's. They build
  records and plans with `plan/plan.test-helpers.ts`, built on
  `importer-core/testing`'s `planOf` and reviewed by
  `ReviewMachine.startReviewing`, whose
  `automaticChoiceSectionsOf` reads a review's automatic-choice sections with every
  record titled as the page titles it. A test that renders a
  component of the page without the screen or the page renders it under
  the page's three contexts with `plan/plan-contexts.test-helpers.tsx`:
  `renderInPlanContexts`, or `PlanContexts` over actions a test holds,
  the write not in flight unless a test gives `writeInFlight`,
  where `importActionsOf` makes the actions a test gives and every other
  one a function that fails the test when called. A test that opens a
  `Dialog` jsdom cannot show stubs `showModal` and `close` for each of its
  tests with `native-dialog.test-helpers.ts`'s
  `stubNativeDialogPerTest`, under which `focus()` does nothing on the page
  behind the topmost modal dialog, as on a browser's inert page. These tests, and
  `plan/reviewed-plan.test.tsx`'s, count renders with
  `plan/render-counts.test-helpers.ts`: the file mocks `react` with
  `withCountedMemo`, whose `memo` counts each render of the function
  component it wraps, and reads a component's count with
  `rendersOf(ManualInspectionRecordCard)`, or every memoised component's together with
  `rendersOfEveryMemoised()`.
- `shoppers-prescription-number.test.ts` pins, with no page, that two
  people's Shoppers prescriptions under one number stay two: captures
  (`shoppers-captures.test-helpers.ts`) imported by `importWithSuggestions`
  onto the in-process FHIR server.

### The plan page in Chromium: `perf-harness/`

`perf-harness/` times a reviewer's choices on the import plan page in
headless Chromium (#1566). `main.tsx` mounts the real `ImportPlanPage`
(`harnessed.tsx`) over plans built by `importer-core`'s plan-at-scale test
helpers, and `run.ts` drives it through `playwright-core`, making each timed
choice on a newly built plan and a newly started review, mounted fresh. The
page's actions apply a choice to the Review machine within the event's
handler, so no timing holds the screen's own path from a choice to the page:
the event delivered to the import machine, its apply, and `ImporterScreen` and
`ReviewedPlan` rendering again. `mergingIntoOne`'s file set holds none of its
records, a page the screen never shows. No
task builds or runs it: `vp pack` and `vp test` leave it out, and `vp check`
lints and type-checks it. From `perf-harness/`:

```sh
HARNESS_MODE=timing vp build -c vite.config.ts  # dist-timing/; HARNESS_MODE=count builds dist-count/
node run.ts timing first:500 again:500          # writes results/timing.json
node summarise.ts                               # prints results/*.json as table rows
```

`run.ts` takes a mode and scenarios. `timing` runs the minified build and
keeps the median and minimum of `RUNS` runs after `WARMUP` (7 and 2), with
the model's own timings when `MODEL=1`; `count` (renders per component),
`discover` (what the page shows) and `profile` (a CPU profile of one choice)
run the count build. A scenario is `first`, `again` or `mergingIntoOne` at a
size, as `first:500`; with none it runs `first` and `again` at 500, 2000 and
10000, then `mergingIntoOne:50`. `OUT` names the results file, `CHROMIUM` the
browser (the Playwright cache's `chromium_headless_shell-1248` by default) and
`WATCHDOG_MS` how long a run may take before it gives up (30 minutes).

## References

- [Pipeline Explanation](../docs/Pipeline%20Explanation.md) — the import's
  phases and machines, and what the page reads of them.
- [slices/importer AGENTS.md](../../../slices/importer/AGENTS.md) — the slice's package roles,
  guardrails, and the pick → import plan → import pipeline this package's flow
  drives.
- [importer-fundamentals AGENTS.md](../../../slices/importer/importer-fundamentals/AGENTS.md) — the
  `FileImporter` contract.
- [importer-core AGENTS.md](../importer-core/AGENTS.md) — the importer
  registry, the read and the import plan this shell drives.
- [har-importer-core AGENTS.md](../../../slices/importer/har-importer-core/AGENTS.md) — the HAR
  importer (`decode` plus the server-read seam) the core registry lists.
- [slices AGENTS.md](../../../slices/AGENTS.md) — the slice layering rules this package
  follows.
- [web-trace-core AGENTS.md](../../../slices/web-trace-core/AGENTS.md) — the
  coding a HAR source file shares an axis with, and the disjointness of traces
  and source files (a test-fixture dependency here, nothing at runtime).
- [fhir AGENTS.md](../../../slices/fhir/AGENTS.md) — `fhir-r4`'s typed client and
  `fhir-r4-react`'s SMART runtime and authed runner.
- [Doc Comments Reference](../../../docs/Documentation/Doc%20Comments%20Reference.md)
  — TSDoc conventions the modules here follow.
