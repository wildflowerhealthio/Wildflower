# AGENTS.md — slices/importer/importer-react

The browser UI adapter of the importer slice, and its **shell**: the whole
flow from choosing files to writing their import plan, plus the React half of
the closed format registry. One surface a host app mounts, reading the authed
runner out of router context:

- **`ImporterScreen`** — choose one or more files (local files dropped or
  chosen, or source files already on the FHIR server), read them into an
  **import plan** against the existing records, review the plan on the
  import plan page, and write it as one transaction. Every source picks a
  **batch**: several local files, several folder entries, several server
  rows.

The read and the plan — splitting a batch by the format that claims each
pick, running each format's `decode`, matching the records against the server,
suggesting a choice per record and resolving the plan — are `importer-core`'s,
and pure but for the server's searches and reads. This
package is the React state, the views, and the write around them.

The anonymize surface is the anonymizer's shell
([anonymizer-react](../../anonymizer/anonymizer-react/AGENTS.md)), not part of
this package. This package exports `ServerSourceFileList` — the
uploaded-source-files pick source, spanning every registered format's source
files (HAR, LifeLabs PDF, DICOM) — which a host passes into that shell's
`serverSource` slot. It also exports `ImporterWalkthroughAnchor`, the
`data-walkthrough` values (`walkthrough-core`'s `walkthroughAnchor`) on the
source picker's controls, which a host's first-run walkthrough points at; the
walkthrough itself is the host's.

## Layering

`importer-react` is an adapter and follows the rule in
[slices/AGENTS.md](../../../slices/AGENTS.md): it depends on its sources, never the reverse.
It depends on `importer-core` (the importer registry, `matchAgainstServer`,
the import's state, `ImportState`, `ImportEvent`, `Work`, `runWork`,
`Review` and `SettingsStatus`, the write's `WriteFailure`, and the import
plan the components read: `ImportPlan`, `PlanTotals`, `ImportWrite`,
`IncomingRecord`, `RecordChoice`, `differencesInPlan`), `importer-fundamentals` (the `PickedFile` vocabulary and
`FormatDecode`),
each format's React package for its settings picker only
(`lifelabs-pdf-importer-react`, `dicom-importer-react`; HAR has no settings and
no React package), the settings types of `lifelabs-pdf-importer-core` and
`dicom-importer-core` and `fhir-ca-infoway`'s province names, which the line
beside a file's Settings words, `fhir-r4` (the typed client and
`HumanName`), `fhir-r4-react` (the authed runner and the slice runtime layer),
`positioned-text-web` (the pdfjs `PositionedTextExtractor` layer the read runs
under), `kitchen-sink` (`groupInOrder`, and `Memo` for the page's
memos), `react-kitchen-sink` (`cn`, `prefersReducedMotion`) and
`react-tundraish`. It names no format's core package and no
`web-trace-core` at runtime — HAR fixtures in `screen-fixtures.ts` are the
only place `http-archive` and `web-trace-core` appear at all.

The seam between this package and a format is its **`FileImporter`** (reached
through `importer-core`'s registry) and the import's state: `runWork` reads
the picks (no writes) into each claimed format's copies of records, matches
them against the server and plans them, and sends the review's
`ImportWrite.Ready` resources as one `persistTransactionBundle`. If a
component needs more than those expose, widen them rather than reaching around
them.

**Presentation and interaction only.** Nothing here parses a file, mints or
encodes a source file, runs entities, or writes resources. The parsers, the
source-file mint, `decode` (including each format's recognition),
and the batch machinery all live below this package; it drives them and
reimplements none.

## The registry

`src/registry.ts` is `importer-core`'s closed `format → FileImporter` registry
with the React part a format contributes — its `SettingsPicker` and
`settingsLineOf`, what its settings say on one line (worded in
`plan/plan-text.ts`), for a format that has settings — attached to each entry by `withComponents`, a
**spread**, not a subclass: a
`FileImporter` is a plain record with no prototype, so the spread is total and
a field added to it cannot be silently dropped on the way through. The importer
half is registered in `importer-core/src/registry.ts`; this file is the single
edit point for a format's UI. **`FormatWithComponents<K>`** — named for what it
adds, and defined as `importer-core`'s `BoundFormat<K>` intersected with the settings slot rather than restating it — keeps per-format concrete types against
`FormatSettings[K]`, so a picker typed against another format's settings fails
to compile here. The slot is conditional per format (`SettingsSlot<K>`):
forbidden for a format whose `FormatSettings` entry is `null`, required for
every other, so a format with settings that is missing its picker or its line
fails to compile too. `har`, `lifelabs-pdf`, and `dicom` are registered; `har` has no
settings, so its entry is `importer-core`'s importer as it is.
This module exports **only what it adds**: `defaultFormatSettings`,
`formatKinds`, `FormatKind` and `FormatSettings` are `importer-core`'s and are
imported from there directly, since re-exporting them here gave the package two
routes to the same symbol and it used both. There is no format-specific review UI slot: the
import plan page shows every format the same way, from its records.
The importer has no HTTP wire union to derive, so there is no separate
`importer-registry` package.

## Module layout

- **`src/importer-screen.tsx`** — the flow, top to bottom: the screen mounts
  the import's `ImportStateProvider` itself, and under it one exhaustive
  `Match` over where the import is (`useImportPhase`), one component per
  phase. Choosing files is the `SourcePicker`, handed `useReadPicks`' read;
  reading is react-tundraish's `GateCard`, the loader card; a failed read is
  a danger `Notice` with **Choose other files** as its action; reviewing and
  importing are the `ImportPlanPage`; imported is the
  `ImportCompleteNotice`, handed the resolved plan's totals. What it shows
  while there is a review (reviewing, importing, imported) is under a
  `ReviewStepsProvider`, one element across reviewing and importing, so the
  page stays mounted when Import is pressed. Every message
  of the flow that is a notice is react-tundraish's `Notice`, so it looks
  and announces as an `ErrorBanner` does.
  It reads everything from router context (no props).
- **`src/import-state/`** — an import's state offered to the page through
  React context: one provider owns it, and each step of the import offers
  its data and methods through its own hook. The page's logic lives here,
  in the provider and the step hooks, rather than in one page hook beside
  the page. Components call the hooks only, never the contexts or
  `ImportState`, so the hooks could read a subscribing store instead
  without a component changing.
  - `import-state-provider.tsx` — `ImportStateProvider`, the page's logic,
    over `importer-core`'s import state (`ImportState`, `ImportEvent`,
    `runWork`; the behaviour of every event in every phase is the
    reducer's, described in importer-core's AGENTS.md). It holds an
    `ImportState.Type` in `useReducer(ImportState.apply, …)`, started from
    `defaultFormatSettings`. One effect runs the work the state asks for
    (`ImportState.pendingWorkOf`) through `useRunAuthed` with `runWork`
    over this package's `formatRegistry` and `matchAgainstServer`, under
    the pdfjs layer, and dispatches the event it reports. It starts each
    piece once, by generation (`lastStartedGeneration`, a ref of the last
    generation started). The effect depends on the pending work, which is
    the same object while the state awaits the same work; the ref keeps a
    write from being sent twice whatever re-runs the effect. The reducer
    drops a report a later event overtook. A write that was sent
    invalidates the source-file list and the server records whatever its
    report, since it may have landed either way. `runWork` logs a failure,
    a failed search or a defect; a rejection of the runner itself is logged
    here (`Effect.logError` under the work's `Work.failureMessageOf`) and
    dispatched as the work's failure (`Work.failureReportOf`).
  - `import-methods.ts` — `ImportMethods`, every way a person changes the
    import, each dispatching one event (`methodsOf(dispatch)`):
    `read(picks)` `FilesPicked`, `choose(keys, choice)` `ChoiceMade`,
    `reset(keys)` `ChoicesReset`, `chooseExisting(key, existing)`
    `ExistingRecordPicked`, `applySettings(format, formatSettings)`
    `SettingsChanged`, `applySettingsAgain()` (the not-applied notice's Try
    again) `ReadAgainAsked`, `importPlan()` `ImportAsked` and `startOver()`
    `StartedOver`. Two in one tick compose, each seeing what the one before
    left. Components never build an event.
  - `import-state-contexts.ts` — the contexts, read only by the hooks and
    providers beside it: `ImportMethodsContext`, whose value is one object
    for as long as the provider is mounted; `ImportPhaseContext`
    (`phaseOf`'s tag); `ImportStateContext`, the state itself, read only by
    `ReviewStepsProvider`; and one per review step for its data, each fed
    by an `ImportState` query that answers the same object while that
    step's data is the same: `FilesReadContext` (`filesReadOf`),
    `SettingsAsSetContext` (`settingsAsSetOf`), `ChoicesNotKeptContext`
    (`choicesNotKeptOf`, one empty list while no choice is unkept),
    `ReviewContext` (`reviewOf`) and `WriteFailureContext`
    (`writeFailureOf`).
  - `import-state-contexts-provider.tsx` — `ImportStateContextsProvider`,
    which the provider renders in every phase: the methods, the phase and
    the state. `review-steps-provider.tsx` — `ReviewStepsProvider`, which
    reads the state and offers the review steps' five contexts; the screen
    renders it only around what it shows while there is a review, and it
    throws if rendered with none.
  - The hooks, one file per step. Data that exists only while there is a
    review (reviewing, importing, imported) is offered only under a
    `ReviewStepsProvider`, so a hook asking for it is callable only under a
    component that renders while there is one: elsewhere it throws for want
    of its provider, as every hook does outside `ImportStateProvider`; none
    of them is an `Option`.
    - `use-import-phase.ts` — `useImportPhase(): ImportPhase`, in every
      phase: `phase` (`ChoosingFiles`, `Reading`, `ReadFailed`,
      `Reviewing`, `Importing`, `Imported`) and `startOver`.
    - `use-read-picks.ts` — `useReadPicks(): ReadPicks`, the method reading
      picks, in every phase.
    - `use-files-read.ts` — `useFilesRead(): ImportState.FilesRead`, the batch
      the plan under review was read from (each format's file sets with
      their notes and the files it could not read, and the files no format
      recognised, `batchCopies`) and the instant it was first read at
      (`readAt`), the instant a person's name in use is judged at.
    - `use-import-settings.ts` — `useImportSettings(): ImportSettings`:
      every format's `settings` as last set, whether the plan shown was
      read under them (`status`, importer-core's `SettingsStatus`:
      `Rereading`, `Applied` or `NotApplied { formats }`, derived, never
      kept), `applySettings` and `applySettingsAgain`.
    - `use-import-choices.ts` — `useImportChoices(): ImportChoices`:
      `choose`, `chooseExisting`, `reset`, and `choicesNotKept`, the keys
      of the choices the last read again could not keep.
    - `use-resolved-plan.ts` — `useResolvedPlan(): ResolvedPlan`, the
      review's (importer-core's `Review`) `plan`, `resolution`, `totals`,
      `write` (ready or blocked) and `possibleMerges`: the same object
      while the plan is, so the components read the totals, the write and
      the possible merges off it and work none out.
    - `use-plan-import.ts` — `usePlanImport(): PlanImport`, the import of
      the plan: `importPlan` to start it, `isImporting`, whether it is in
      flight, and `writeFailure`, why the last one did not end in an
      import.
  - What renders again: a choice changes the resolved plan, so what reads
    `useResolvedPlan` renders again, and what reads only the files read,
    the settings, the phase or the methods does not; what reads
    `useImportChoices` renders again only when the choices not kept change.
    A settings change renders again what reads the settings (and, once its
    read again lands, the files read and the plan); a read landing renders
    again every step.
  - While a read again runs the plan shown stays and Import is disabled,
    and the page is never unmounted, so the settings field being typed in
    keeps its element and focus. A read that failed holds nothing, since
    nothing in a failure is worth showing a reviewer.
  - `import-state.test-helpers.ts` (`reviewingState`, a state reviewing a
    plan, folded from a read's events) and
    `import-state-provider.test-helpers.tsx` (`TestImportStateProvider`,
    which holds a state as the provider does with a `ReviewStepsProvider`
    around its children, runs no work, and tells a test each event
    dispatched) are for the tests of containers.
- **`src/plan/`** — the import plan page. Its **containers** read the step
  hooks and take no data handed down beyond the section a parent lists:
  `ImportPlanPage`, `NeedsADecision`, `ImportBar`, `DecidedAutomatically`,
  `PeopleSection`, `FileSection`, `RecordGroup`, `FileSettings` and
  `PlanExistingPicker`. Its **leaves** are presentational, taking data and
  callbacks as props, so their tests render them directly: `SummaryCard`,
  `DecisionCard`, `PlanRecordRow`, `DifferencesTray`,
  `ImportCompleteNotice` and `ExistingPicker`. `DecisionCard` and
  `PlanRecordRow` mount the container `PlanExistingPicker` once their link
  opens the existing-record picker, so a test that opens it renders them
  under a provider; their tests do not. `PlanRecordRow` and `DecisionCard`
  are memoised (`React.memo`) and handed the import's own `choose` (and
  `reset`), the same functions every render, which they call with their
  record's key. Everything else they are handed stays the same object or
  value while what it shows does: a row does (`plan-sections.ts`), and so
  do a card's record as planned and its possible merges (importer-core's),
  so after a choice a row or card renders again only when its record's resolution, its
  text or its possible merges change. That is the record chosen for; a
  record naming it, whose detail shows its title and whether it is added;
  a record sharing a server record with it; a placeholder it names, whose
  label follows whether a written record still names it; and a record
  whose possible merges it changes (one after it in merge order that could
  merge into a server record it merges into or stops merging into). Every
  card renders again when the write starts or settles, and a group's rows
  do not when it shows a page more or opens its fold.
  - `use-plan-sections.ts` — `usePlanSections`, the sections of Decided
    automatically (`plan-sections.ts`' `sectionsOf`), worked out once per
    review whichever component asks.
  - `merge-differences.ts` — the `MergeDifferences` namespace: the page's
    reading of each record's **possible merges**, the existing records it
    could merge into, which the review holds as its `possibleMerges`,
    `importer-core`'s `PossibleMerges` (`possibleMergesOf`, worked out once per plan value in
    one fold over the plan, each possible merge and each record's list the
    same object while what it is worked out from is). A possible merge is a `PossibleMerge`: the stored resource
    a choice names (`existing`), how the plan knows of it (`knownBy`, an
    `ExistingRecord.KnownBy`), and `inPlan`, its `DifferencesInPlan`
    (`incoming`, `kept` and `differences`). The possible merges of a record
    are into its existing records (`PlannedRecord.existingRecordsOf`): the
    search's matches, best grade first, then the record under its derived
    id, then the one the reviewer chose when it is none of those. Every
    record that has an existing record has them, since a card's options and
    a row's reason tag, fold and options all read them.
    `possibleMergesOfRecord` and `possibleMergeInto` find a record's.
    It also reads, off possible merges, whether one differs on a field, the
    fields they differ on, the identity fields none differs on, the fields
    a choice takes into one, how much of its differences a merge takes
    (`takenShareOf`: `Every`, `Some` or `None`, over its current differences
    only), and the identifiers a merge into one adds
    (`IdentifierUnion.missingFrom`).
  - `import-plan-page.tsx` — the `Reviewing` / `Importing` view: one column
    at most 720px wide holding the summary, the records that need a
    decision, the import bar, the records decided automatically with each
    file's notes and Settings, and a centred **Cancel import**, which is
    gone while the write is in flight. It reads no step a choice changes
    (the summary is its own `PlanSummary`), so a choice renders again only
    the parts that read the plan; each part reads its own steps.
  - `summary-card.tsx` — the kicker, "N records from M files" (M counts every
    picked file, those nothing was read from included), the four counts
    (Create, Update, Link to existing, Needs a decision, the last
    warning-coloured with "N open" while any record has no choice; two
    columns below 768px, four from it), one line per file set, and one red
    line per unreadable or unrecognised file.
  - `needs-a-decision.tsx` — the **Needs a decision** section, only when a
    record needs one (`PlannedRecord.needsDecision`, read off its
    suggestion, so a decided record stays listed): the heading, why these
    records are asked about, and one `DecisionCard` per record in plan
    order, each given how many records reference it
    (`RecordReferences.referrersOf`), its possible merges, its DOM id (its index
    in the plan's records, which a choice never changes;
    `decision-card-ids.ts`, which also gives its React key, its record key
    as text) and whether the write is in flight.
  - `decision-card.tsx` — one record that needs a decision: "Select a
    Patient record for Tyra Banks from `b.har`", a meta line ("Not
    selected" while nothing is chosen; "N identifier matches" for a record
    several existing records carry the identifier of, else "N possible
    matches" and the identity fields no match differs on; the referrers),
    and one
    react-tundraish `RadioCardGroup` named by the title: the incoming
    record's dashed option (Save as a new record), one raised option per
    possible merge (Use this existing record: its kicker's parts, each kept
    whole, its last-updated date and grade,
    each identifier the merge adds, and a `DifferencesTray` when it has
    differences), then a full-width Don't add line. Each option shows the
    fields any possible merge differs on (never `name`, the option's title), its
    own value, "Not recorded" when it has none, an existing record's bold
    where the field is one of its differences, and as JSON where it would
    read alike with the incoming record's though it differs; the selected
    option says what the choice does. Using an existing record takes the
    fields that fill a gap and none that overwrite one
    (`RecordChoice.mergeFillingGaps`). Its edge is the warning colour while
    nothing is chosen. While the write is in flight one `<fieldset
    disabled>` disables every control in it, and react-tundraish's
    `RadioCard` picks nothing for a click on a card whose radio is
    disabled. Under the options, outside the radio group but inside the
    fieldset, a link "Choose another existing record…" opens the
    existing-record picker, for a Patient or a Practitioner; the
    record picked is then an option of the card, selected, since a record
    the reviewer's choice merges into that nothing else lists is one of its
    existing records (`ExistingRecord.ChosenByReviewer`).
  - `differences-tray.tsx` — an existing record's differences, in its
    option's tray: "Differences" over one line per difference (`field gains
    value` for a gap, green; `field kept → incoming` for an overwrite, each
    side as JSON where the two would read alike) while
    the option is not selected; once it is, one "Update with import details
    · K of N" checkbox over the same list (the count only when more than one
    field differs), checked when every differing field is taken, empty when
    none is, partly checked otherwise. A click
    takes none when every one is taken (a link), else every one. It is the
    parent of the per-field list #1469 adds.
  - `import-bar.tsx` — the sticky bar: the sentence and the Import button
    ("Import · 47 new, 2 updated, 65 linked", described by the sentence), or
    a warning line naming the first record with no choice, **Go to record**
    (which scrolls that record's card into view, smoothly unless the reader
    asked for reduced motion, and focuses its first radio) and the button
    disabled, or, when nothing would be written, a sentence alone (one for a
    plan whose records are all the same as existing ones, one for files no
    record could be read from). While the files are read again under changed
    settings the ready sentence is "Reading the files again under the new
    settings…" and the button is disabled. Above it, full width: why the last
    write did not end in an import, in a danger `Notice` listing each
    distinct refusal; settings not applied to the plan shown, by format,
    once, in a danger `Notice` ("The new DICOM image settings were not
    applied. The import plan shown was read under the settings before, and
    Import writes that plan.") with **Try again**; and the choices the last
    read again could not keep, as a plain muted line ("2 choices were not
    kept: their records changed under the new settings."). Below 768px the bar's own box goes (`display:
    contents`), so the sentence scrolls with the page and only the action's
    box sticks; the warning line and Go to record sit inside the action, so
    they stick with the button it disables.
  - `decided-automatically.tsx` — the **Decided automatically** section,
    only when it has a section: a divider, the kicker "Optional",
    the heading, "N records. Matched by identifier, or with no similar
    existing record. Change any; changes are listed first." when it lists a
    record, then its
    sections (`plan-sections.ts`, worked out once per review by
    `usePlanSections`), all in one
    `<fieldset disabled>`, named by the heading, while the write is in
    flight, so every select, menu, Reset, Show more, fold line and settings
    field is disabled. Each section is a region named by its visible heading
    (`aria-labelledby`); a file set's by the format and the files' title.
    `people-section.tsx` is the Patients and
    Practitioners, wherever they come from ("Patient and Practitioner",
    "Other records reference these.", a group per type, no menu);
    `file-section.tsx` is one file set, under the format's
    `display.title` from the registry and the set's title in mono: a group
    per type of its other records, then what its decode noted, one plain
    line each (information, not a `Notice`), then its format's Settings.
    A section is keyed by its set's id (`FormatDecode.makeId`), which a
    read again under other settings keeps, so it and its groups' paging,
    folds and open Settings survive one.
  - `file-settings.tsx` — a file's Settings, at the end of its section, for
    a format with a settings picker in the registry: a `<details>`, its
    marker hidden, whose summary reads "Settings" in the accent and, muted,
    what the settings say (the registry's `settingsLineOf`: a DICOM image's
    time zone, a LifeLabs report's time zone and health card province),
    with " · for every DICOM image in this import" when the format brings
    several file sets, since settings are a format's while sections are
    file sets'; its panel holds the format's registered picker, wired to
    `applySettings`. The summary says the settings as the reviewer set them;
    whether the plan shown was read under them is said once, above the import
    bar. Whether it is open is the element's own state. Every section of
    the format shows a change made in one, and the picker being typed in
    keeps its element, focus and draft: both are `react-tundraish`'s
    `TimeZoneField`'s own rule, which takes a zone set from outside and
    leaves its own report echoing back alone. The panel is a card whose gap
    spaces the picker's fields (`file-settings.module.css`).
  - `plan-sections.ts` — the `PlanSections` namespace, pure: the sections of
    Decided automatically read off a review (`sectionsOf`), every record
    that does not need a decision in exactly one group, so a card's record
    is never also a row. A `Section` is `People`, when a Patient or
    Practitioner needs no decision, or a `FileSet` (by its origin and
    format, its notes, and how many file sets its format brings), each
    holding `Group`s by type in the order the types first come (people:
    Patient, then Practitioner). The file sets are the batch's as read,
    format by format in registry order, each format's in the order of their
    first picked files among those it claimed (so a section keeps its place
    when a format is read again): each set Place finished and,
    for a format with settings (`hasSettings`), each file it could not read
    as a set of its own, since a setting may be why and its settings are
    where that is put right. A set has a section when it has a row, notes or
    settings. A record several sets bring is under the set it is listed
    under (`IncomingRecord.Type`'s `listedUnder`). A `Row` is the resolved record, its
    label (`RowLabel`, never `Open`, since a record decided automatically
    always has a choice), its suggestion's reason narrowed to a
    `DecidedReason`, the differences of the merge its suggestion makes
    (`suggestedDifferences`, from the review's possible merges), its title and
    detail (`row-text.ts`, every record of the plan titled once per review),
    how many records reference it, and its possible merges, each with the title
    its option names it by. A row is the same object while its resolved
    record, its possible merges and the text it shows are the same: the
    text (title, detail, referrer count) is worked out for each review and
    compared by value, and each list of possible merges with their titles
    is the same array for the same possible merges and `readAt`. Both
    memos are the module's mutable values, private to it (kitchen-sink's
    `Memo`). A group's `listed` rows run changed first, then by
    label (Update, Create, Don't add and not needed, Link to existing), plan
    order among equals (`rowOrder`); its `folded` rows are those the same as
    existing (`isSameAsExisting`: one identifier match, no differences from
    the record it merges into, linked, not changed). It also gives a group's
    keys (its menu acts on every record, folded ones included), and holds
    its counts by label; it gives a page of its listed rows
    (`listedPageOf`: the first `FIRST_PAGE_SIZE`, 6, then `PAGE_SIZE`, 20,
    more per "Show more") and a row's last line (`reasonLineOf`). Long
    groups page with "Show 20 more" where the style guide prefers infinite
    scroll: the design and the maintainer chose it for these groups
    (2026-11-27).
  - `record-group.tsx` — one type's rows, no landmark of its own:
    "MedicationRequest · 9" (every row, folded ones included), its status line ("2 new · 7 linked"), in a
    file set's section a `Menu` "Set every MedicationRequest" (Create all N,
    Reset to suggested, Don't add any, the last destructive), the listed
    rows a page at a time, "Show N more", then "N same as existing ·
    Show/Hide" over the folded rows. The rows, "Show N more" and the fold
    line are one keyed list, so a row keeps its element, and its select its
    focus, when a choice moves it between the folded and the listed rows.
    How many rows are shown and whether the fold is open are its own state,
    kept across a choice since the group is keyed by its type within its
    section.
  - `plan-record-row.tsx` — one row: react-tundraish's `RecordRow` with the
    row's title, a Changed `Chip` and Reset (the import's `reset`) only when
    the reviewer changed its choice (`PlannedRecord.isChanged`; Reset takes
    itself away, so it commits the reset and moves focus to the row's
    select), its detail
    and its last line, and a select named "On import: {title}" of
    `row-options.ts`' options: one "Use {title}" per existing record
    (choosing it merges taking the fields that fill a gap,
    `RecordChoice.mergeFillingGaps` over its current differences; ", updated"
    and the success tone exactly when the merge the option stands for, the
    record's own when it merges into that record, else the one picking it
    makes, takes at least one of that possible merge's current differences, the
    neutral tone otherwise), then Save
    as a new record (accent) and Don't add (muted). The selected option is
    the record's choice: a merge selects its existing record's option
    whatever fields it takes. The select holds choices only. A Patient's or
    a Practitioner's row also carries a link into the existing-record
    picker, `RecordRow`'s `action` under its select: "Use existing…" while the
    record has no existing record, else "Choose another existing record…".
    It is a link rather than an option because arrowing through a closed
    select changes its value per option on Windows and in Firefox, so an
    option that opened the picker would open it under a keyboard reader.
    The picker puts focus back on the link when it closes; the link keeps
    its element when the row moves among the changed rows.
  - `existing-picker.tsx` — the **existing-record picker**: point an
    incoming Patient or Practitioner at an existing record the matcher did
    not offer. It is for people only: a record of another type is someone's,
    and the picker cannot yet show whose (the record sheet, #1464). It is
    react-tundraish's `Dialog`, titled "Existing records", since there is no
    sheet component yet (#1464, the record sheet, which reuses the picker,
    brings one). It heads "Choose an existing Patient record", "For Tyra
    Banks from a.har", then a search field ("Search", its placeholder what
    a search of the type looks at), then the records as radio rows in two
    groups: **Similar records**, the record's existing records
    (`PlannedRecord.existingRecordsOf`: the search's matches, each with its
    grade as a badge in a tone no screen reader announces as a success or a
    warning, Certain and Probable info, Possible neutral, then
    the record under its derived id and the one the reviewer chose, with no
    grade), filtered by the search's words over their title, detail and
    identifiers; and **Other existing records**, the server records of the
    type the search finds, those already listed left out. A row shows the
    record's title (`existingRecordTitleOf`), its detail
    (`existingDetailOf`: a Patient's birthDate and gender, a Practitioner's
    first identifier, any other record's references as they show by
    themselves), its qualified identifiers' values in mono, and "updated
    YYYY-MM-DD" when it says. Under the groups, never inside one, so it is
    there when a group lists none: the list's end, which reads the next
    page as it scrolls into view (infinite scroll) or says the page limit
    cut the list off; one status line, always mounted so it is announced,
    saying "Searching the existing records…" while nothing is read yet,
    while a new search is read under the last one's records (which stay
    listed, the selection with them), or while more pages are read for a
    list that lists none yet; a danger `Notice` when a search fails (never
    an empty list); and, only once the list is read to its end, "No records
    match “q”." or, with no text, "There are no existing Patient records.".
    A selected record the search no longer lists once it lands is not
    selected. Once one is, what merging into it would change, worked out
    in the plan under review (`differencesInPlan`, once per selection): the
    card tray's list of differences (`DifferenceList`), or "No fields
    differ", and each identifier the merge adds. Last, a footnote saying
    what a grade is read off, while a record listed has one, over Cancel
    and Use this record, which reads "Choose a record" and is disabled until
    a record listed is selected. Using it calls its `onPick` and closes the
    dialog; Cancel, Escape and the × close it
    leaving the choice as it was. The search field takes focus once the
    dialog opens, and the `Dialog` puts focus back on what opened it (the
    row's link, the card's link) when it closes. The row and the card open
    it as `plan-existing-picker.tsx`'s `PlanExistingPicker`, the container
    that hands it the plan under review, `readAt`, and an `onPick` calling
    the import's `chooseExisting` for its record. The opener mounts the
    picker while it is open and unmounts it once it has closed, so a read
    again that drops the record takes its picker away with its row or
    card. The lists it shows are worked out once per search and selection,
    not per keystroke. A third
    group, "Other imported records", picking which would merge two incoming
    records, is #1470 and not built.
  - `use-existing-record-search.ts` — `useExistingRecordSearch`, the
    picker's records: the search field's text, searched once typing pauses
    300ms (`useDebouncedCallback`), through TanStack Query and
    `useRunAuthed`, keyed under `SERVER_RESOURCES_QUERY_KEY` so a write
    invalidates it, never stale on its own, and the last search's records
    kept while the next is read (`keepPreviousData`). Its paging
    (`ListPaging`, `LIST_PAGING`: 50 to a page, 10 pages at most) is a
    parameter, which a test makes short. No text lists the type's stored
    records a page at a time (`fhir-r4/clients`' `searchPageOfType`), up to
    the page limit, then said to be cut off. Any other text is searched on
    the server, each search read whole up to the page limit
    (`searchPagesOfType` under the type's own search parameters: the
    importer builds only the parameters). What it finds is `Searching`,
    `Failed` or `Found` with its records, where its list ends (`ListEnd`:
    `Complete`, `MorePages` with a stable way to read the next page,
    `CutOff`) and whether they are the last search's (`isUpdating`).
  - `existing-record-query.ts` — the `ExistingRecordQuery` namespace, pure:
    what the text asks for, by the person type searched
    (`PersonResourceType`: Patient or Practitioner; `of`): blank text every record
    (`Everything`); for a Patient, text typed as a date (`1990`, `1990-01`,
    `1990-01-02`) those born on it, within the year or month for a partial
    one, and for a bare year those carrying it as an identifier's value too
    (`BornOn`, a `birthdate` search, and an `identifier` search); for a
    Patient or a Practitioner, any other text those whose name holds every
    word (a `name` search for any of the words, each found kept only when
    its title holds them all) and, for one word, those carrying it as an
    identifier's value of any system (`NameOrIdentifier`). Also
    `holdsEveryWord` (case and accents aside) and `personTypeOf`, a record's
    type when it is a person the picker searches for.
  - `reason-tag.ts` — a row's tag, the suggestion's whatever the reviewer
    chose since: "Identifier match · same as existing", "Identifier match ·
    N field(s) differ" (`suggestedDifferences`), or, with no field differing
    but the record counted an `Update` (an identifier or a link it adds),
    "Identifier match · adds an identifier or a link"; "New · no match",
    "New · not referenced". `DecidedReason` is a suggestion's reason that
    `Suggestion.needsDecision` does not list under Needs a decision, so a
    row's tag is exhaustive over what a row can have. A person's last line adds its file and its
    referrers; a record that is `Unneeded` adds that it is not written.
  - `row-detail-text.tsx` — `RowDetailText`, a row's or an existing
    record's detail as shown: its text, or an identifier's value in mono.
  - `row-text.ts` — a row's title (a person's name, else the resource's
    one-line summary, `describe-resource.ts`' `summaryIfDescribed`, else
    the plan's title for it), an existing record's title in an option (the
    same, else its literal reference), an existing record's detail in
    the existing-record picker (`existingDetailOf`, read off the stored
    resource, its references as they show by themselves), and a row's
    detail (`RowDetail`): a
    Patient's birthDate and gender ("No birthDate"), a Practitioner's key
    identifier in mono ("No identifier"), any other record's resolved
    references as `field: display` ("No references" for none), the display
    being the title of the record of the import a reference names by
    literal (where it is written or linked, or a provisional literal a reference
    to a record with no choice yet keeps) or by identifier, whatever its
    choice, with " (display only)" for a record not added or a reference
    that names nothing, else the reference's own display, else its literal.
  - `describe-resource.ts` — a resource's one-line summary per type, read in
    its wire form (`summaryIfDescribed`, `None` for a type with no summary
    or one whose summary fields say nothing), worked out once per resource
    object and remembered by it (its one mutable value, kitchen-sink's
    `Memo`), since a record's resource is the same object from one review
    to the next.
  - `import-complete-notice.tsx` — a section labelled by its heading,
    **Import complete**, then a success `Notice` of what was created,
    updated and linked, with **Import more files** as its action.
  - `plan-text.ts` — every sentence, label and plural the page shows.
    `record-text.ts` — how a record or resource is named in a sentence:
    `titleOf` (a record: a Patient's or Practitioner's name, else the plan's
    title for it), `titleOfResource` (a stored resource: a person's name,
    else its literal reference), `updatedOnOf` (when a stored resource was
    last updated), `fileTitleOf` (the file set it is listed under) and `statedIdentityFieldsOf` (name, birthDate, gender for a
    Patient; name for a Practitioner). `field-value-text.ts` — a top-level
    field's value as text: each name as shown, an address as its lines,
    each contact point as its system and value, each with its `use`;
    identifiers as their values (in mono); `extension` as how many; the
    common FHIR shapes by what they say (a Narrative as "Narrative", a
    CodeableConcept, Coding, Reference, Period or Quantity as its text);
    anything else as compact JSON cut short at 80 characters, the whole in a
    tooltip (`field-value.tsx`). `differenceTextsOf` shows two values that
    differ but would read alike as JSON.
- **`src/registry.ts`** — the React half of the closed format registry (above).
- **`src/sources/`** — the picker. Every source here yields
  `PickedFile.NamedBytes` (`{ fileName, bytes }`); the id a pick is known by is
  `importer-core`'s `readBatchCopies` to mint, and nothing in this directory does.
  `local-file.ts` is the
  format-blind "read a local file's bytes and identify it against the
  registered formats' `detect`" gate — no format's `decode` runs at
  pick time; `server-source-file-list.tsx` is the uploaded-source-files pick
  source (one flat list of rows, paged by a bottom sentinel, a per-row
  selection control and an explicit **Preview** with the raw-contents modal it
  opens), spanning every registered format through
  `PickedFile.FromDocumentReference` under that format's constants, and
  exported for the anonymizer shell's `serverSource` slot as much as used
  here. Its one knob is **`maxPicks`**: left out there is no cap, and the one
  **Use selected as source** action fetches every checked row and hands them on
  as one list; `maxPicks={1}` renders the rows as radios sharing a name — so
  selecting one deselects every other — and names the action **Use as source**;
  any other cap disables the remaining checkboxes once it is reached.
  `source-picker.tsx` composes the drop-and-pick zone, the file input it opens,
  a **Choose files** button, a **Choose a folder** button, and that server list.
  There are no modes: a local pick is never trimmed, and the server list inside
  it is mounted with no cap. The folder pick is the same batch path —
  a DICOM study arrives as a directory of hundreds of `.dcm` files, and the
  files it yields go through the same detectors and the same by-name rejection
  notice. The list decides
  nothing about what an import _is_ — and groups nothing: a row that names a
  `context.related` resource shows it as a secondary line, the selected rows go
  on as one pick, and the format's `decode` groups them.
- **`src/queries/`** — the reads. `source-files.ts` is the paged, format-blind
  `DocumentReference` search: one request per page with `category` set to
  the comma-joined `system|code` tokens of every registered format
  (`SOURCE_FILES_CATEGORY_TOKEN`), each returned resource classified by
  dispatching `PickedFile.isSourceFile` over every format's `sourceFileFormat`
  in registry order (disjoint by construction) so rows are tagged with the
  format they came from, each row dated by the stored resource's own
  `meta.lastUpdated`; plus `fetchSourceFile` — the one
  fetch-and-decode through `PickedFile.FromDocumentReference` under that
  format's constants, which both a row selection and the preview modal read
  through.
  The continuation cursor comes out of a bundle's `next` link through
  `fhir-r4/clients`' `nextPageToken` (see the trap); `keys.ts` holds the
  query-key roots.
- **The source file is a record of the plan Place minted.**
  Every pick's source file `DocumentReference` is minted by `importer-core`'s
  Place step, which `readBatchCopies` runs over every format's `decode`, under
  that format's constants, and is its file set's first copy, keyed `<pick
  id>/source-file/<fileName>`. The shell neither mints it nor keys it, and
  dispatches on no format tag to get it: the plan suggests a choice for it like
  any other record. Its id is deterministic in the file, so the `meta.source`
  links survive a re-read, and a file re-picked off the server mints the source
  file it came from, which the plan links to rather than writes again. The
  source-file list query is invalidated after every write that was sent (a fresh
  source file is a new `DocumentReference` the picker should see next pick).

## Traps

- **The read half writes nothing, and the split is the whole product.**
  Reaching the import plan issues no writes — `decode` requires no client,
  only the PDF extractor, and planning only searches and reads the server —
  and Import writes exactly the resolution on screen (`ImportWrite.of`) with
  no re-parse. A test pins this on the wire (no writes to reach the plan, and
  the reads are the source list, one identifier search per type and one batch
  reading what is stored under the ids the import would write); do not add a
  write to the read path (e.g. an "auto-upload on pick") that would collapse
  the opt-in seam.
- **A plan is resolved by importer-core, never in a component.**
  `resolvePlan` is a plain function of the plan and the review's `readAt`,
  the plan holding the fresh ids it writes records under, and the import
  state's review is the one value the page shows and the write is read
  from, so the write sends exactly the resolution on screen.
- **The write lands whole or not at all, and a failed write keeps the
  plan.** The plan is one `transaction` bundle, which the server lands every
  entry of or none (`fhir-r4-rust`'s `batch_bundle_at_base.rs` pins HFS doing
  so). `persistTransactionBundle`'s error channel is `never`, so a refusal is
  every entry's outcome failing under the one cause, not a raised error: the
  page goes back to `Reviewing` with `WriteFailure.Refused`, and the plan and
  its resolution as they were, so Import can be pressed again. An outcome of
  `NO_RESPONSE_STATUS` means no readable answer came back, so the
  transaction may have landed: that, and a run that failed outright, is
  `Unanswered`, and the page says it is not known whether the records were
  written. Nothing offers a way off the page while the write is in flight,
  since it lands whatever the page shows.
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
  registered formats' `detect`, not a full parse.** `acceptLocalFile`
  runs `importer-fundamentals`' `identify` over the registered importers,
  so every format's `detect` runs on every drop — cheap on purpose — and a
  file no format claims is rejected _at the picker_, next to the control
  the user just used. In a batch the accepted files are handed on together
  and the rejected ones are named in the notice; a **lone** rejected file
  with nothing accepted keeps its own rejection message. The full parse
  still runs in that format's `decode` one step downstream, so a file the
  picker accepted whose bytes are malformed lands in the import plan as its own
  unreadable file rather than a batch-wide error.
- **`fhir-r4/clients`' `nextPageToken` reads a present-but-empty
  `_cursor=` as token-less.** `''` is not `null`, so TanStack Query would
  take it for a real cursor and re-request page one forever.
- **The list carries rows, not source files.** A source file's bytes are the whole
  file, potentially megabytes (a multi-MB HAR, a PDF); `SourceFileRow` holds
  only the id, its classified format, the title, what it is a source of, and
  the stored resource's `meta.lastUpdated`.
  `fetchSourceFile` reads the one file the user selected or previewed. Listing
  the bytes to render a title would pull every source file onto the device to
  draw a list.
- **A row selection decodes through its format's source file codec and keeps
  the bytes verbatim.** `fetchSourceFile` decodes
  `PickedFile.FromDocumentReference` with the row's format's
  `sourceFileFormat` provided as the `PickedFile.Format` service, as
  `importer-core`'s Place step (`fileCopiesOf`) provides it to build each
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
  deterministic — `FormatDecode.makeId` over the format tag and each picked
  file's id — so there is no client-side `crypto.randomUUID()` anywhere in
  the flow.)
- **Upload takes bytes, not text.** The source file mint stores the file
  verbatim so a truncated or mis-encoded upload is preserved and the
  attachment `hash` means something. `PickedFile.bytes` is a `Uint8Array` from
  the picker all the way to the mint, and nothing in between re-encodes it.
- **A group format's files are re-picked together or not at all.** Picking one
  source file of a study off the server yields a one-file study, which is a
  different `ImagingStudy` than the one that was imported. That is why the list
  is multi-select and hands every selected row on as one pick, and why each row
  shows what it is a source of (`context.related` — a study's source files name the
  `ImagingStudy` they were read into, which `subject` cannot distinguish, since
  every study of one patient shares it). The line is a label, not a grouping:
  what the rows make up is the decode's `groupBy` to decide.
- **The drop zone is a button, so drop is an enhancement rather than the only
  path.** The zone itself opens the file picker on click, so the whole
  surface is keyboard-reachable and screen-reader named; the
  `<input type="file">` it opens is visually hidden but kept a named,
  reachable input (`aria-label="Import file"`), not `display: none` — some
  upload implementations refuse an invisible input. The folder pick's input is
  the same, named `aria-label="Import folder"`; `webkitdirectory` is set on it
  through a ref rather than as JSX, since React does not declare the attribute
  and writing it as a prop would need a cast.
- **The source-file list runs on the page's SMART runtime, one way.**
  `useSourceFilesQuery`, the picker's row-select, and the preview modal's
  fetch all read `useRunSmart()` (`SmartRuntimeContext`, which
  `SmartHandshakeGate` provides), since the listing's next-link read needs
  `SmartClient`, which the router context's `useRunAuthed()` runner is not
  typed to provide; the query also exposes
  `sourceFilesInfiniteQueryOptions(runSmart)` taking the runner, for a test
  that drives the query itself. The rest of the slice reads
  `useRunAuthed()`. There is no prop-threaded way in.

## Testing

Property-based where there is an invariant, example-based where there is a
behaviour to document — see
[Property Testing Reference](../../../docs/Testing/Property%20Testing%20Reference.md)
and [React Testing Reference](../../../docs/Testing/React%20Testing%20Reference.md).
Use the workspace-local `node_modules/.bin/vp` for jsdom runs.

- `sources/source-picker.test.tsx` mocks only the two runner seams
  (`useRunAuthed` and `fhir-r4-react/smart`'s `useRunSmart`), both one real
  SMART runtime, and drives the whole picker over
  a stub `HttpClient`; the runner is built through `fhir-r4-react/smart`'s
  `buildSmartRouterContext` so a bearer token rides the wire and the test can
  assert `Authorization: Bearer …` and the search URL against the recorded
  requests. The three-paths test synthesizes a `DataTransfer` for the drop,
  uploads to the hidden input for the pick, and clicks a row for the server source;
  the server source file fixtures are hand-built `DocumentReference` JSON with base64
  `data` so a `Uint8Array` from jsdom's realm never has to satisfy the codec's
  `instanceof` check.
- `importer-screen.test.tsx` is the end-to-end one: it replaces only the router
  seam and drives the whole flow over the recording stub FHIR server in
  `screen-server.test-helpers.ts`, reading one ordered request log back. It
  pins the opt-in seam (no writes to reach the plan, and only searches and
  reads), the summary of a capture, Import as one transaction holding every
  record and its source file (each record's `meta.source` naming it), the
  complete notice, a refused transaction keeping the plan and Import pressed
  again, a re-import with nothing to import and no Import button, a source
  file re-picked off the server linked rather than written, a Patient two
  server records carry the identifier of left open and blocking Import, the
  Needs a decision cards (a capture of one person off a second FHIR server,
  `screen-fixtures.ts`' `tyraBanksHar` over `SERVER_A` and `SERVER_B`,
  offered the stored Patient already selected and written as one Patient
  carrying both servers' identifiers that both subjects name; two stored
  namesakes left not selected, blocking Import, with Go to record focusing
  the card's first radio, and each of the namesake chosen, Save as a new
  record and Don't add written as chosen; the update checkbox partly
  checked, then taking every field, then none; every control of a card
  disabled while a held transaction is in flight; a refused write still
  said after a choice, and gone once Import lands), the Decided
  automatically rows (a re-import with every row folded behind "N same as
  existing", each tagged the same as existing once shown, nothing written;
  a person changed to Don't add, its Changed chip, the counts moving, its
  referrers' detail "(display only)", and Reset; a group's Don't add any,
  Reset to suggested, and Create all writing new records; an identifier
  match whose field differs, its update selected and written; a folded
  row's select keeping focus when it is changed, and getting it back on
  Reset; every select and menu disabled while a held transaction is in
  flight), the existing-record picker (a Patient with no birth date, which
  no search matches, merged into a server Patient picked from every
  existing Patient through the row's link, its select listing choices
  only, focus in the search field and back on the link, the same element
  once the row is changed,
  written as one Patient under the stored id carrying both identifiers that
  both subjects name; a row's identifier match, graded Certain, merged into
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
  file's Settings (a DICOM study read again when its time zone
  changes, the plan read before kept on screen and Import disabled until
  the read lands, the settings field keeping its element and focus, a
  capture's row keeping its Don't add, a choice made while the read is in
  flight kept, and the plan read again written; a field a merge took that
  no longer differs dropped, so the update becomes a link, and the time
  zone kept for the next files; a second study's field showing a change
  made in the first's, both summaries saying it is every study's; a read
  again whose search fails keeping the plan and saying so once, above
  Import; still saying so after a refused write, and Try again reading
  again and writing the plan read again;
  a study's decode notes before its Settings, and no Settings for a
  capture), the red lines of an unreadable and an unrecognised file with no record read
  from either, the loader card while a read is in flight, a failed search,
  a runner that rejects the read, no way to
  leave while a held transaction is in flight, cancel, and a batch of
  several files with a DICOM study among them. It
  re-wraps `TextEncoder` output through the ambient `Uint8Array` (a jsdom
  single-realm workaround; the production encode stays `new
  TextEncoder().encode(text)`). The stub server holds what it is seeded with
  and what is written to it, and answers identifier searches, the name
  stage's `birthdate` and `name` searches (as HFS does: any of the dates; a
  name part starting with any of the words, case and accents folded), paged
  lists and batch reads from that; it refuses a `transaction` one of whose
  entries fails as a whole, as HFS does, fails every typed search, or each
  one a predicate names, when told to, finds an identifier by a bare value
  of any system, a partial birth date as the year or month it names, pages
  a typed search `_count` to a page by `_cursor`, and holds a transaction's answer until a promise it is given settles.
  It reads a `POST`ed body with `tryParseBundle`, a Schema decode that is
  `None` for a body that is not a Bundle, so a non-bundle `POST /` falls
  through to the other routes.
- `importer-screen.settings-keys.test.tsx` replaces the DICOM decode with
  one that keys each file's Patient by the equipment time zone (no format a
  jsdom test can read changes a key with a setting), and pins that a time
  zone change says the choice it could not keep above the import bar, keeps
  the other, and stops saying so at the next choice.
- `plan/plan-text.test.ts` pins the page's sentences as whole values (both write failures' and a file's settings' among them), and as a property that a file set's line
  leaves out exactly its zero parts and its parts sum to its records; `plan/record-text.test.ts` pins a record's
  and a stored resource's title in a sentence and the identity fields it
  states; `plan/field-value-text.test.ts` pins each field's text, and as
  properties that a scalar reads as itself and a value of no common shape as
  compact JSON cut short at 80 characters, and the two sides of a difference
  that would read alike shown as JSON;
  `plan/merge-differences.test.ts` pins a record's possible merges (a second
  record into one existing record compared with it as the first's merge
  leaves it, a record that needs no decision compared too, none for one
  with no existing record) and what is read off them (a field taken that
  no longer differs counting for nothing); `plan/plan-sections.test.ts`
  pins as properties over arbitrary plans (records two file sets bring,
  placeholder copies, records not needed, identifier matches whose suggestion
  fills gaps) that every record that needs no decision is in exactly one
  group and none that needs one is, that the people's section holds
  exactly the Patients and Practitioners and each file set's section its
  own records, and that changed rows come first and the fold holds exactly the unchanged identifier matches with nothing to merge, and as examples the order by label and the pages, a choice on one record leaving the row of a record that neither is it nor names it the same object, and a row naming that record a new one once it shows that record otherwise (not added, or edited to another name with the row's own resolution the same), and a file set
  with a row, with notes alone, or of a format with settings (an unreadable
  file of one included) getting a section, in the order of its files, and
  one with none of them not;
  `plan/plan-sections.worked-out-again.test.ts` holds, as a property over
  reviewer steps (choices, resets, a person renamed by an edit, and a read
  again carrying the choices onto a fresh plan), what the last plan's
  sections show (each row, its last line, its options, the one selected,
  whether it is changed) to what a fresh instance of the modules gives,
  every memo empty; `plan/describe-resource.test.ts` pins each type's
  summary and that a resource is described once, a lookalike afresh;
  `plan/reason-tag.test.ts` and
  `plan/row-text.test.ts` pin the tags, titles and details whole (a
  reference to a record with no choice yet titled by that record);
  `plan/row-options.test.ts` pins the option each choice selects, ", updated"
  exactly when the merge an option stands for takes a current difference,
  and an option's merge filling that possible merge's gaps;
  `plan/existing-record-query.test.ts` pins what text asks for by type
  (and, as a property, exactly the words typed whatever the spacing), the
  words a text holds and the person types; `plan/existing-picker.test.tsx`
  renders the picker searching, with no server record, with a failed
  search, paging as its end comes into view until a short page limit cuts
  it off (three reads), saying a search was cut off though nothing it read
  holds every word, and keeping
  the last search's records and selection while the next is read, the
  selection dropped once it lands without it;
  `plan/record-group.test.tsx`, under `TestImportStateProvider` over a
  state reviewing a plan, sets every record of a group from its menu, the
  rows not shown and those folded included (read off the events
  dispatched), and renders only the rows it unfolds when it renders again,
  its listed rows' props and callbacks unchanged;
  `plan/plan-record-row.test.tsx` renders a row suggested new, an
  identifier match's update, each with its choices only and its link into
  the existing-record picker, and a changed row reset, and pins that a row
  is not rendered again with its parent while its props are unchanged, and
  is once one changes (each counts a row's renders by its detail's);
  `plan/decision-card.test.tsx` renders a
  card not selected, with an existing record selected, with Don't add
  selected, and for a record several existing records carry the identifier
  of; `plan/decided-automatically.test.tsx` and
  `plan/needs-a-decision.test.tsx`, under `TestImportStateProvider`, pin
  that a choice renders again the row or card of the record chosen for, a
  row naming it, a row sharing a server record with it, a placeholder's
  row once it is no longer needed and a card whose possible merges it
  changes, and not one it leaves as it was, and that every card renders
  again when the import starts (each counts renders per row by its
  select's name, per card by its radio group's). They build
  records and plans with `plan/plan.test-helpers.ts`.
- `import-state/import-state-provider.test.tsx` drives the provider through
  the step hooks, reading a capture with the real runner over the screen
  tests' stub server, and pins one transaction sent for one Import asked,
  a settings change while it is held included (under StrictMode); one
  methods object at every render; that a choice renders again a probe
  reading the resolved plan once and neither one reading the files read
  nor one reading the settings; and that a settings change renders again
  the one reading the settings and not one reading the choices.

## References

- [slices/importer AGENTS.md](../../../slices/importer/AGENTS.md) — the slice's package roles,
  guardrails, and the per-URL pick-review-confirm pipeline this package's flow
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
