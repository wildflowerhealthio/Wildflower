# AGENTS.md — slices/importer

The **importer**: the user-facing offering that turns a file the user picked
into FHIR resources on the server, planned first, one entry per record,
and written only on an explicit Import. The slice is the app-facing flow plus per-file-format
import pipelines — HAR, LifeLabs PDF, and DICOM today; a future CSV importer joins as
a sibling pipeline wrapping a pure decode dialect, never touching
`slices/http-extraction`.
The HAR importer is the one format whose contents _are_ HTTP traffic, so it alone
reaches into the `http-extraction` slice to recognize which registered response
kinds claim each archived response and to extract with them.

The slice is layered as a mostly resource-agnostic
**fundamentals** package under a **format binding** (core + React), under a
pure **core** (the registry, the batch machinery and the import plan) and a
**shell**. See the [Adding a File-Format Importer How-To](./docs/Adding%20a%20File-Format%20Importer%20How-To.md)
before adding a format, and the [Pipeline Explanation](./docs/Pipeline%20Explanation.md)
for how an import's phases, machines and steps fit together.

The Importer web app that mounts the shell is
[`apps/importer-web`](../../apps/importer-web/AGENTS.md), published at
<https://importer.wildflowerhealth.io/>. The Synthetic Data Loader proves its
generators through the same `importer-fundamentals` and format bindings.

Part of the offline FHIR HAR importer epic (#489).

## Vocabulary

- **Pick**: one file the user picked, its name, bytes and modified time (`PickedFile`).
- **Batch**: everything picked in one go — all the picks, across every
  format, planned together and imported as one write.
- **File set**: the picks one format decodes together (`DecodedFileSet`): a
  single file for HAR and LifeLabs, a study's files for DICOM. As Place
  gives it (`FileSet`), it is read or unreadable, and holds the settings it
  was read under.
- **Entity**: the real thing: a person, a prescription, a result.
- **Record**: one system's account of an entity: a file set's, the import's,
  the server's.
- **Resource**: the FHIR data a record holds.
- **Decoded record**: one record as a format's decode gives it, not yet given
  an id (`DecodedRecord`).
- **File-set record**: one file set's record of an entity, as Place leaves
  it: its resource detached beside its file set, its batch-scoped key
  and its provisional id (`FileSetRecord`). File-set records with equal keys
  were read from one source record, in one file or several, and become one
  incoming record (`RecordKey`).
- **Source record id**: the id a source keeps a record under, as its format
  states it (`DecodedRecord`'s `sourceRecordId`); never a number or a name
  that says who a person is. Records with the same one are joined; people
  who only share a number, a name or a birth date are asked about
  (`SamePersonQuestion`).
- **Incoming record**: what the import says of one record, settled by Group
  from the file-set records under one key (`IncomingRecord`), and, for who a
  fill is for, from its prescriptions' too.
- **Implied record**: a record no file contains, which a reference in a file's
  resources names and Place adds to the file set from what the reference says
  of it (`ImpliedRecord`, `isImplied`). A file set holds its decoded records
  and names its implied ones.
- **Provisional id**: the id Place gives a resource before it is written,
  derived from its source record id or its content, or minted (`ProvisionalId`).
- **File-set-scoped key**: the key a record has within its file set, which
  its format's decode gives a decoded record and Place builds for an implied
  one (`fileSetScopedKey`).
- **Batch-scoped key**: a file-set record's key within the batch, its file
  set's prefix before its file-set-scoped key (`batchScopedKey`,
  `RecordKey.ByBatchScopedKey`).
- **Plan entry**: the import plan's entry for one incoming record
  (`PlanEntry`). It holds the record, the server records matched to it, the
  suggested choice, and the reviewer's choice and edit.
- **Incoming / existing**: the two sides of a merge, always this pair. The
  incoming record is the one merged in; the existing record is the server
  record it goes into.
- **Combination into an incoming record**: two records of the import said to be
  one (`RecordChoice.CombineIntoIncomingRecord`). It combines identity
  alone and takes no field. Records combined together are the **constituents** of
  one record; one of them is **terminal** (`ImportPlan.terminalEntryOf`),
  and its choice decides where they all go. Only the answer to a
  same-person question makes one.
- **Same-person question**: which of a group of incoming records are one
  person (`SamePersonQuestion`). It is asked once for all the Patients, or all
  the Practitioners, of an import that match each other, straight or through
  others, only when none of them has a match on the server. Those presumed to be one
  start ticked. The plan follows the ticks from the start, and nothing is written
  until the reviewer confirms them. One left unticked is an ordinary record,
  with a choice of its own.
- **Contribution**: what one incoming record brings to the existing record
  it merges into (`Contribution`). A merge that takes no field still
  contributes the record's identifiers.
- **Accumulated into existing**: records merge one at a time, in merge
  order (`IncomingRecord.mergeOrder`). What has accumulated into existing
  when a record's turn comes is, for each existing record, the merge
  sequence of the records that merged into it first
  (`accumulatedIntoExisting`). The record's own contribution is in none of
  them.
- **Possible merge**: an existing record an entry's record could merge into,
  how the plan knows of it, the existing record with what has accumulated
  into it applied, and the differences of the entry's resource from it
  (`PossibleMerge`).
  A search's **candidates** are something else: the server records Find on
  server found that may be of the same entity as a record. A **match** is a
  candidate once the import has graded it.
- **Carrying choices over**: the reviewer's choices on a plan carried over
  onto the plan of
  the same batch read again under other settings (`carryChoicesOver`).
- **Decode diagnostic question**: one thing asked about the files a decode was
  given, which no file format promises, answered with counts under words,
  never a value from a file (`decode-diagnostics`' `DecodeDiagnosticQuestion`). It
  may state an expectation: the only words the decode is built for, and the
  reviewer's note when the answer counts under another. A file set holds
  what its decode's questions answered about it (`answeredDecodeDiagnosticQuestions`): its
  format's own and the content questions every decode is asked
  (`ContentDecodeDiagnostics`).
- **Decode diagnostics**: every file set's answered questions, by format,
  each question's answers summed (`DecodeDiagnostics`), and their text, which
  the files' owner can copy from the import plan page and share. They say
  how well a decode read its files. Always say _decode_ with _diagnostics_: the
  files themselves are often medical diagnostics.

A batch holds picks, each file once: a pick whose bytes are an earlier
pick's is a duplicate, read by no format. Each format claims its picks
(`claimPicks`) into file sets; each file set is read, under its own settings, as file-set records
(`fileSetsOf`), and the batch's file-set records are planned together as one import
plan.

## Package roles

Each package's own AGENTS.md is the authority on its shape; the roles:

- **[`importer-fundamentals`](./importer-fundamentals/AGENTS.md)**
  (format-agnostic, and resource-agnostic but for the types an implied
  record can be) — the `FileImporter` contract (an interface a binding
  writes as a literal, with its `sourceFileFormat` coding constants and
  optional `linkSourceFile` and `linkToSourceFiles` hooks) and
  `DecodeFunction.make`, the one constructor of a format's `decode`: a binding
  gives how one file set decodes (`decodeFileSet`) and — only if its files
  are read together — the key they share (`groupBy`). Back comes one
  `FormatDecode.Decoded` per format: each file set apart (`DecodedFileSet`:
  its picked files, its records in sections (`SectionedList`) under file-set-scoped keys
  unique within the set, and its notes), plus an `unreadableFiles` entry
  per picked file its `groupBy` rejected: its format, the file and why. `DecodedFileSet.recordsWithProvisionalIdsOf` is the part of Place
  that gives each record its provisional id and adds the implied records the
  set's references call for: what this package gives `importer-core`, each
  record a `RecordWithProvisionalId`, in sections. No reference is resolved there: the
  import plan's Resolve lands each. Also the `PickedFile` vocabulary and the codec that stores a
  pick as a source file and reads it back, the `FormatDetector` seam the picker
  sniffs with.
- **[`har-importer-core`](./har-importer-core/AGENTS.md)** (the HAR binding) —
  `harImporter` for format `'har'`: HAR decode through the
  FHIR response-kind pool into per-URL sections of detached records (with a
  note per response that yielded nothing), under the HAR source-file coding
  Place mints its source files with. Each response routes to its top-ranked
  kind, so the format has no settings (its `TSettings` is `null`) and no React
  package: the shell's import plan page covers it.
- **[`lifelabs-pdf-importer-core`](./lifelabs-pdf-importer-core/AGENTS.md)** (the
  LifeLabs PDF binding) — `lifeLabsPdfImporter` for format
  `'lifelabs-pdf'`: takes a picked LifeLabs report PDF's raw bytes end-to-end,
  reading their text through `positioned-text`'s `PositionedTextExtractor`
  service (which `importer-react` provides with `positioned-text-web`'s pdfjs
  layer, the extraction the PDF anonymizer uses) before the positioned-text
  dialect and the FHIR R4 synthesis, under its own PDF source-file coding. Its decode yields one section
  per report the PDF carries; this format makes no HTTP routing decisions (no
  response-kind recognition; this format is documents, not archived HTTP
  traffic).
- **[`lifelabs-pdf-importer-react`](./lifelabs-pdf-importer-react/AGENTS.md)**
  (the LifeLabs PDF UI) — `LifeLabsPdfSettingsPicker` (the report's time zone and health card province).
- **[`dicom-importer-core`](./dicom-importer-core/AGENTS.md)** (the DICOM
  binding) — `dicomImporter` for format `'dicom'`: byte-level `.dcm`
  detection (DICM magic at offset 128 or `.dcm` extension), the source-file
  coding that stores a DICOM file as a FHIR `DocumentReference` filed under
  the Patient the decode synthesized and related to the `ImagingStudy` it was
  read into, header tag parsing, and FHIR R4 synthesis (Patient /
  ServiceRequest / ImagingStudy). The one format that states a **`groupBy`**:
  its decode groups a pick by `StudyInstanceUID` (and patient) and yields one
  `ImagingStudy` per study, with one source file per file.
- **[`dicom-importer-react`](./dicom-importer-react/AGENTS.md)** (the DICOM
  UI) — `DicomSettingsPicker` (the acquiring equipment's time zone).
- **[`importer-core`](./importer-core/AGENTS.md)** (the pure core) — the closed
  importer registry (`FormatKind`, `FormatSettings`, `BoundFormat<K>`,
  `formatRegistry`, and `formatKinds` derived from the registry) and the
  batch machinery over it. `readPickedFiles` reads a picked batch into
  file sets, the picks in none and the picks no format claimed: it splits the picks by the first
  claiming `detect`, runs each format's `decode` under its
  `defaultSettings`, and reads each file set with `fileSetsOf`, through the
  parts of Place (minting each set's source files, placing its records,
  linking and stamping `meta.source`, and finishing each record as a file-set record, its
  batch-scoped key the set's key prefix before its file-set-scoped key
  (`FormatDecode.batchScopedKey`), so one set's keys cannot collide with
  another's) with no reference between a set's records resolved.
  `readFileSetAgain` reads one file set again under
  other settings. The steps they run stay inside `planning/`. `FindCandidates.findCandidatesOnServer`
  answers an import's candidate queries once against the server, and
  `FindExternalReferenceTargets.findExternalReferenceTargetsOnServer` its
  external references' queries; their `nothingFound`s answer against none;
  `planImport` builds the queries, assigns the answers and builds its
  `ImportPlan`; `importWithSuggestions` imports a
  picked batch with no reviewer, every suggestion taken, and gives back the
  resources of one transaction for the caller to persist. No DOM and no React; the one
  client it asks is the server's (`FhirR4ResourcesHttpApiClient`), which
  the two on-server finders require, and `planImport` and `importWithSuggestions`
  when handed them. It also holds the **import plan** (`ImportPlan`: one
  entry per record across files, each holding a choice suggested from what
  the server holds of the record, resolved by those choices into a `PlanResolution` and written as one
  `ImportWrite`, and its `PlanTotals`). Its code is grouped by the machine
  that runs it: `src/planning/`, `src/review/` and `src/writing/` each hold
  one machine and the pipeline steps it runs, `src/domain/` the values two or
  more machines know, `src/merging/` the walk in merge order Planning and
  Review share, `src/formats/` the registry, `src/import-machine/`
  the import, and `src/import-with-suggestions/` the import with no
  reviewer. The package has no root entry: each of those folders but
  `merging/`, which only the package's own folders import, is a sub-path
  (`importer-core/domain` and so on), and `src/testing/`, the builders
  other packages' tests share, is one more (`importer-core/testing`). An import moves through
  **phases**, where it is, and runs **machines**, each waiting on something
  outside the import: the Planning machine on the files and the server's searches,
  the Review machine on a person, the Writing machine on the server's
  write. The import is itself a machine, their parent
  (`ImportMachine`): its state is the phase the import is at (Picking,
  Planning, Failed, Reviewing, Writing, Done), which holds each file set's
  requested settings beside the review, changed by
  events through one pure function. That function gives side effects
  (`ImportMachine.SideEffect`), and `ImportMachine.handleSideEffect` runs
  each with its machine's handler: reading the files, planning the batch,
  and writing the resources as one `persistTransactionBundle`. A kitchen-sink `Machine` runs the two
  together. From Reviewing to Done the state holds the review of the
  planned batch (`Review`): the Review machine makes it (`reviewOf`), and
  the page reads it off the phase.
- **[`importer-react`](./importer-react/AGENTS.md)** (the shell) —
  `ImporterScreen`, the whole flow a host app mounts: choose files, read them
  into an import plan against the existing records (a `Machine` over
  `ImportMachine` the screen holds through `useImportMachine`, its side
  effects handled with `FindCandidates.findCandidatesOnServer` and `FindExternalReferenceTargets.findExternalReferenceTargetsOnServer`), review the plan on the
  import plan page (its summary, its Needs a decision cards, its import
  bar, the records decided automatically and each file set's notes and
  Settings, a settings change reading again the file sets it sets: one,
  or every file set of the format with Apply to all),
  and write it as
  one transaction; plus the React half of the registry (each `importer-core`
  importer spread with that format's `SettingsPicker` and the line that
  says what its settings are, for a format that has settings). Also `ServerSourceFileList`, the uploaded-source-files pick
  source the anonymizer slice's shell takes through its `serverSource` slot.

A host that provides the FHIR write client and the authed runner sits above
`importer-react` and mounts `ImporterScreen` — the Importer web app
([apps/importer-web](../../apps/importer-web/AGENTS.md)) pairs it
with the anonymizer slice's `AnonymizerScreen`
([slices/anonymizer](../anonymizer/AGENTS.md), home of the HAR anonymizer's
engine and panel) under one Import | Anonymize tabstrip.

## Why this slice is layered this way

The HAR import is assembled from pieces that each already have a home, and the
assembly belongs to none of them:

- **`http-extraction-fundamentals`** (in `slices/http-extraction`) owns the
  FHIR-agnostic machinery (`Extraction.routeTo` / `recognize` / `parseWith`,
  `HttpResponseKind`, `Specificity`) but names no source file format and no resource
  type.
- **`fhir-r4-source`** (same slice) owns the FHIR R4 source descriptor
  (`fhirR4Source` and its `responseKinds`) but knows nothing about HAR
  or about a registry of formats.
- **`web-trace-core`** owns the HAR codec but is
  deliberately consumer-agnostic.

`har-importer-core` is the one place those three meet: HAR text in, a per-URL
recognition against the FHIR pool, and an opt-in write out. `importer-fundamentals`
sits above `http-extraction` and below every binding.

## Guardrails

- **The importer is per-URL, not per-archive.** Each response is recognized
  independently against the flat `pool` (highest specificity wins), so a mixed
  source file extracts every recognized URL — a stray FHIR URL inside a portal
  capture extracts, instead of being quarantined to one winning source. Nothing
  claims a whole archive for a single source; each response carries its own
  recognition.
- **The read half never writes.** `decode` requires no services — in
  particular not `FhirR4ResourcesHttpApiClient` — so what a file decodes to
  is a pure function of its bytes and its format's settings, and the write
  client is unreachable from it by construction. Planning the decoded records
  only searches and reads the server (`FindCandidates.findCandidatesOnServer`). Writing is
  `importer-core`'s Write step, one `persistTransactionBundle` of the
  resolved plan's write (`ImportWrite.of`), sent only when the reviewer
  presses Import, with no re-parse. This split is the whole point; do not collapse it. A settings
  change on the import plan page (the LifeLabs or DICOM time zone, the
  LifeLabs health card province) is one file set's: it reads that file set
  again from its own picked files (`readFileSetAgain`), plans the batch
  again and carries the reviewer's choices over onto the new plan (`carryChoicesOver`) —
  still the read half.
- **Identity is decided by the import plan, never by a format.** The file-set
  records read from one source record become one incoming record, with one entry in
  the plan (`RecordKey` says when); a format only states which record of its
  source each is (`sourceRecordId`). Its candidates are found once on the server (`FindCandidates.findCandidatesOnServer`),
  and its entry holds one choice (save as new, merge into an existing
  record, combine into another incoming record by a same-person question's
  answer, or don't add) that every
  reference to it lands on when the plan
  is resolved. No format links
  anything itself: a format's job is to make each resource name its
  identity, by a literal to a resource the same decode emits or by a logical
  reference that states its `type` and carries an `identifier` with a
  `system` and a `value` (`Practitioner.tryReferenceFromName` in the
  source's own name system for a provider known only by a printed name; with
  a `display`, Place adds an implied record for the record such a
  reference names when the set holds none). See the
  [Source Identity Explanation](../fhir/fhir-r4/docs/Source%20Identity%20Explanation.md#the-import-plan)
  for the model.
- **The picker takes bytes, and identifies against every registered
  format.** A picked file is a name + raw bytes: HAR is UTF-8 JSON, a
  LifeLabs report is a PDF, a DICOM file is binary, and every downstream step
  reads bytes. Where the file came from rides nowhere — the read gives every
  pick its id and every pick is stored, and a file re-picked off the server
  mints the source file it came from, because the id is a hash of its bytes and its
  name. The picker runs each registered format's `detect` on every file
  staged, and stages it as recognised by the first format that claims it
  (a file none claims is staged by name and never sent; a file whose bytes
  are already staged, from this device or by a ticked row's hash, is
  skipped, and the picker says so), so
  a batch may span formats — `importer-core`'s `readPickedFiles` splits the batch by
  the format that claims each pick, runs each format's `decode` on the picks
  it claimed under that format's default settings, and places what it decoded:
  `importer-core`'s Place step mints each picked file's source file
  `DocumentReference` under the format's constants, lets the format link it to
  the records and the records to it, makes it a file-set record of its file set, and stamps
  every extracted resource's `meta.source` with it; nothing else mints or stamps
  anything. Which files decode _together_ is its own business too: HAR and
  LifeLabs decode a file at a time, DICOM a whole study — the shell hands every
  claimed file to one `decode` either way, and the server source-file list hands
  on every row the reviewer selected without deciding what they make up. The
  write itself is format-blind — one shared `persistTransactionBundle`, of the resolved
  plan's write across every format, landing whole or not at all.
- **The registry is closed and compile-time.** The importer registry is
  `importer-core`'s literal `{ har, 'lifelabs-pdf', dicom }`, and
  `importer-react`'s registry spreads each entry with that format's
  `SettingsPicker` and `settingsLineOf` — composition, not a subclass, so a field added to
  `FileImporter` cannot be silently dropped on the way through. Every slot is a
  mapped or exhaustive type over `FormatKind`, so a format missing one part
  fails to compile. The settings slot is conditional per format: forbidden for a
  format whose settings are `null` (HAR), required for every other, so a
  format without one has no settings form.
  Dispatch over the registry is generic (`<K extends FormatKind>`), not a
  `Match` branch per format. The review display is not a registry
  slot: every format's records are shown by the shell's one import plan
  page. There is no separate registry
  package — the importer has no HTTP wire union to derive.
- **The slice imports only the accepted seams.** `har-importer-core` depends on
  `web-trace-core` for the HAR codec and the source-file coding constants only —
  the `meta.source` stamping and the source-file mint are `importer-core`'s
  Place step — plus `http-extraction-fundamentals` (extraction + recognition),
  `decode-diagnostics` (the archive's decode diagnostic questions),
  `fhir-r4-source` (the pool),
  `importer-fundamentals` (the contract), and `fhir-r4` (resources). It
  re-derives none of them.
- **A future file format gets its own binding, not a widened HAR one.** A CSV
  or another imaging import decodes a _document_: its decode belongs in a pure dialect package
  (the way rexall's carebook dialect and `web-trace-core`'s codec work), wrapped
  here by a sibling `*-importer-core` binding built on the same
  `DecodeFunction.make`. The dialect sits below both transports, which is what
  keeps the graph acyclic.

## References

- [Pipeline Explanation](./docs/Pipeline%20Explanation.md) — an import's
  phases, the machines that run its nine steps, and the values between
  them.
- [Adding a File-Format Importer How-To](./docs/Adding%20a%20File-Format%20Importer%20How-To.md)
  — the checklist for a new format binding.
- [importer-fundamentals AGENTS.md](./importer-fundamentals/AGENTS.md) — the
  `FileImporter` contract and the source-file seam.
- [importer-core AGENTS.md](./importer-core/AGENTS.md) — the closed importer
  registry, the pure batch machinery the shell drives, and the import plan.
- [har-importer-core AGENTS.md](./har-importer-core/AGENTS.md) — the HAR binding's
  decode, pool, and source-file coding.
- [dicom-importer-core AGENTS.md](./dicom-importer-core/AGENTS.md) — the DICOM
  binding's detect, source file, and decode.
- [dicom-importer-react AGENTS.md](./dicom-importer-react/AGENTS.md) — the DICOM
  settings picker (the equipment time zone).
- [importer-react AGENTS.md](./importer-react/AGENTS.md) — the shell, the
  registry's React half, and the flow from choosing files to writing their
  import plan.
- [slices/http-extraction/AGENTS.md](../http-extraction/AGENTS.md) — the
  vocabulary and source packages the HAR importer recognizes and extracts with.
- [web-trace-core AGENTS.md](../web-trace-core/AGENTS.md) — the HAR
  codec (the `HttpArchive` namespace) and the coding constants the HAR source
  file shares an axis with.
- [slices/AGENTS.md](../AGENTS.md) — slice layering rules this slice follows.
