# AGENTS.md — slices/importer/lifelabs-pdf-importer-core

The **LifeLabs PDF binding** of the importer slice, and its pure layer. The
importer opens a picked LifeLabs "Reports" PDF's raw bytes end-to-end. Its
decode asks `positioned-text`'s `PositionedTextExtractor` service for the
PDF's text, runs the positioned-text dialect over the extracted
`wildflower-positioned-text` document to typed `LifeLabsReport` records, and
synthesizes Patient, DiagnosticReport, and Observation FHIR resources, Place
adding an implied Practitioner for each provider a report names — the
importer's opt-in write happens through the shell's shared
`persistTransactionBundle` afterwards. The picker's user hands in the PDF
itself, not the anonymizer's JSON output: this binding does its own extraction.

It holds no DOM code, no `fs`, no React and no extraction library. The
extractor is a requirement of the decode's `Effect`, so it reaches the caller
through `FileImporter.Type`'s `R` and `importer-core`'s `readPickedFiles`. The host
provides `positioned-text-web`'s `positionedTextExtractorPdfjs`, the same pdfjs
extraction the anonymizer's PDF format descriptor calls; tests provide a fake
that hands back a hand-written positioned-text document.

## Shape

- `src/document/` — **the positioned-text dialect's region parsers**, the read
  half's toolkit. `table.ts` clusters a page's runs into visual lines
  (`LINE_TOLERANCE` = 5.5pt: a label and its differently-sized value share a
  line, consecutive grid rows 9pt apart never do); `column.ts` names the grid's
  column bands by `x` (section 0 · group ~14 · test name ~28 · flag ~255 ·
  result/comment ~283 · reference range ~391 · unit ~485 · lab licence ~586),
  and `neighbourIfNearEdge` gives the column across a band's edge when a run
  sits within three points of it;
  `page-header.ts` is the per-page header shape, its `get` accessor,
  `fromLines`, and the `LABELS` it knows (`isLabel`);
  `page-footer.ts` reads the status line and footer notes, and the
  `Page n of N` index the parse ignores (`pageIndexFromLines`), and the cells
  that share a line with any of them (`cellsBesideFooterText`);
  `page-parts.ts` (`split`) cuts one page into header / grid body
  / footer, keeping the header's and footer's lines beside what it reads
  from them, and the page's width and height; `grid.ts` (`Grid`) is the mutable per-report grid accumulator
  (`create` / `read` / `freeze`, opaque state) fed line by line (section →
  group → row → comment), each line's kind its leftmost cell's column
  (`lineKindOf`), and `placedCellsOf` gives the cells of a line whose
  column decides what is read, each with what any column would make of it; `printed-text.ts` holds the shared `fast-check` text
  primitives the model arbitraries use.
- `src/models/` — **the report model, one namespace per shape** (`Patient`,
  `Lab`, `LabNumber`, `TestTableRow`, `Group`, `Section`, `Report`). Each
  `<name>.ts` holds its `Type` (the report's own text, nothing interpreted)
  and — for the header-derived blocks — a `fromPageHeader` reader.
  `LabNumber` is a printed `Lab No`, a string that is never blank:
  `LabNumber.make`, which refuses a blank one, is how a caller building a
  report itself spells one.
  `Report` additionally owns **`tryFromDocument`**, the parse of a whole
  positioned-text document into `DocumentReports` (`pagePartsOf` cuts its
  pages, `tryFromPageParts` reads them): one `Report.Type` per
  `Lab No`, every page printing it wherever it is in the document (the
  orchestration over `document/`), beside
  `pagesWithoutLabNo`, the pages it skipped for printing none
  (`labNumberIfPrinted` is the `Lab No` a page prints). It is an
  `Effect` that fails with `UnrecognizedLifeLabsDocument` when a non-empty
  document carries no `Lab No` or grid heading on any page, and otherwise reads
  totally (masked fields → `''`, no grid → no sections). `TestTableRow` is a
  printed grid line, structural not clinical (a `Collection Date` line is a
  `TestTableRow`, not an observation) — the FHIR synthesis layer mints the
  clinical `Observation`. Each shape's `fast-check` `arbitrary` lives in a
  test-only `<name>-arbitrary.ts` sibling, never imported by production code, so
  `effect`'s `FastCheck` stays out of the bundle.
- `src/fhir/` — **the FHIR R4 synthesis** that converts parsed reports into
  standard resources. `to-fhir.ts` (`toFhirResources`) is the orchestrator:
  it validates each wire object through the `fhir-r4` schema decoders and
  emits `Patient`, `DiagnosticReport`, and `Observation` resources
  detached, each keyed by a real identifier the report prints (see
  `source-system.ts`), grouped as one `ReportResources` per report, each
  resource a record whose file-set-scoped key is `<Type>/<key value>` — a `Patient`
  several reports share (one key) is minted once, in the group of the first
  report naming it, so flattening the groups in order writes every reference
  target before its referrer. A shared Patient is written from the
  latest-reported of its reports (the earlier in the document on a tie), so a
  card reissued between reports carries its current version code. Reports
  are of one Patient when they print one key, or none, and one name and
  birth date; one key under another name or birth date is another Patient,
  whose file-set-scoped key adds them (`Patient/<value> (<name>, <birth date>)`)
  and whose reports and results name it by that key too
  (`DecodedRecord.literalTo`), so each is on the right one. A Patient with no
  health card number has no identifier: its file-set-scoped key is
  `Patient/<name>, <birth date>` as printed, and its reports and results name
  it by that key alone. A report's and a result's key, its `Lab No`, is its
  source record id (`DecodedRecord.Type`'s `sourceRecordId`); a Patient has
  none: a health card number says who a person is, not which record, so two
  PDFs' Patients are two records and the import plan asks whether they are
  one person. A provider
  is no record: the `DiagnosticReport`'s `resultsInterpreter` names the
  ordering provider and each CC'd one, once per name, as `fhir-r4`'s
  `Practitioner.tryReferenceWireFromName` in
  `LifeLabsIdentifierSystem.PractitionerName` (the printed name, its
  whitespace collapsed, also its `display`), and Place adds one
  implied Practitioner per name across the document
  (`DecodedFileSet.recordsWithProvisionalIdsOf`). The
  keys: the Patient's `HC #` in the settings'
  province's health card system (decoded by `fhir-ca-infoway`'s
  `HealthCardIdentifier.FromPrinted`, spaces and hyphens stripped: an Ontario
  number's ten digits, its version code in CA Baseline's identifier version
  extension, so a reissued card keys the same Patient; a British Columbia
  PHN's ten digits; an `Other` number as printed), else none: a name and
  birth date are no identifier, as matching takes a shared identifier as
  certain and would link a namesake born the same day with nobody asked
  (`patientKeyOf`; the printed `Patient ID` is the `Lab No` without its
  hyphen, so it is read nowhere); the `DiagnosticReport`'s
  `Lab No` (`reportKeyOf`); a result row's
  `<Lab No>/<section>/<test name>/<ordinal>` (`observationKeyOf`).
  An `HC #` that is not the chosen province's shape fails the synthesis with
  the schema's `ParseError`, which names the shape expected, so the import
  reads the file set as unreadable rather than keying the Patient some
  other way, and reads it once its province is set; an empty `HC #` is no
  card.
  The per-resource wire builders live in `wire/`:
  `wire/patient.ts`, `wire/observation.ts`,
  `wire/diagnostic-report.ts`, with shared helpers (`timingWire`,
  `reportStatus`, `performerWire`, `quantityWire`) in `wire/shared.ts`.
  Supporting modules: `dates.ts` (printed timestamps to FHIR `date` /
  `dateTime`), `reference-range.ts` (printed reference range to bounds),
  `result-value.ts` (printed result to quantity or text), `printed-number.ts`
  (the printed-number grammar and reading those two share), `units.ts` (the
  LifeLabs display-unit → UCUM mapping `quantityWire` stamps as
  `Quantity.system` / `Quantity.code` beside the printed spelling; a spelling
  not in the table is carried as `unit` alone rather than guessing a code).
- `src/source-system.ts` — **`LIFELABS_SYSTEM`** and
  **`LifeLabsIdentifierSystem`**: the source file's coding system, and the
  identifier systems the synthesis keys its records and references in — the
  printed `Lab No`, and the Wildflower-minted
  result and practitioner-name systems for what the
  report prints no number for (the last keys the implied Practitioners
  Place adds). The health card number is not among them: it is written in
  its province's health card system, which `fhir-ca-infoway` declares. A leaf
  module so the
  importer and the FHIR synthesis import it without a cycle.
- `src/lifelabs-decode-diagnostics.ts` — **the format's decode diagnostic questions**: twenty
  questions about the page's layout and what its printed text means, each
  an `Answerable<Read>`, `Read` being what the decode holds before it
  writes FHIR: the pages as `pagePartsOf` cut them, once, the parsed
  reports, and the settings' health card province. `ask` answers them all. An answer copies a word from a report
  only from a flag on a list written there and from a status line
  of one status word (`PageFooter.REPORT_STATUS_WORDS`) and `RESULTS`, and gives a page's size in
  points; header
  labels the parser does not know and units are counted without their
  text, under words written there.
- `src/decode.ts` — **`decodeLifeLabsPdf`** (one picked file's decode, a
  `DecodedFileSet.Type` but its `pickedFiles`, which the importer's
  `decodeFileSet` adds) and **`decodeLifeLabsPdfDocument`** (the pure
  "document ↦ sections" leg tests drive directly).
  `decodeLifeLabsPdf(file, settings)` requires a `PositionedTextExtractor`,
  runs its `extract` on the picked file's bytes
  and hands the extracted `Document.Type` to `decodeLifeLabsPdfDocument`,
  which runs the
  dialect, then `synthesis.ts`'s `decodedReportsOf`, and adds an
  `AttentionNeeded` note (`FileSetNote`) for each page skipped for printing
  no `Lab No`
  (`Page 3 prints no Lab No, so it was skipped.`), and gives the
  decode diagnostic questions' answers (`lifelabs-decode-diagnostics.ts`) as the file set's
  `answeredDecodeDiagnosticQuestions`. Place
  places the records.
  Both extraction failure (`UnreadablePdf`) and an unrecognized LifeLabs
  document surface as `ParseError` — the one error channel the format's decode keeps as that
  file's `unreadableFileSets` entry. It reads only the picked file's name and bytes: this
  format derives no id from its source file, and Place does the
  `meta.source` stamping.
- `src/synthesis.ts` — **the FHIR synthesis without the PDF decoder**,
  exported as the `/synthesis` subpath: the `Report` model's types and
  `LabNumber`, `toFhirResources`, **`decodedReportsOf`**
  (the reports as the decode yields them, one per `Lab No`, a
  `DecodedFileSet.Type` but its `pickedFiles`: the synthesis,
  its records written
  detached and keyed by what the report prints, one section per
  report titled by **`reportSectionTitle`** (the report's `Lab No`, and its
  date of service when it prints one), each record's
  file-set-scoped key `<Type>/<key value>`, its `asOfTimes` each
  report's "Reported on")
  and the
  `ReportResources` / `SynthesisOptions` types, none of which requires an
  extractor. For callers that build reports themselves
  (`synthetic-data-lifelabs`, which generates them). The main entry re-exports only
  `reportSectionTitle`: it carries the importer's own surface (decode,
  detect, the importer, `Report`, the settings and the source-system
  constants).
- `src/detect.ts` — **`detectLifeLabsPdf`**, the importer's `detect`:
  `%PDF-` magic bytes or a `.pdf` extension. Kept syntactic so the picker can
  call every registered format's `detect` on every drop; the real recognition
  is `decode`.
- `src/source-file.ts` — **the coding axis an uploaded LifeLabs report PDF is
  stored under**, exported as the `/source-file` subpath: a narrowing of
  `source-system.ts` to `LIFELABS_SYSTEM`, `LIFELABS_PDF_SOURCE_FILE_CODE`, and
  `LIFELABS_PDF_SOURCE_FILE_CONTENT_TYPE` — not `LifeLabsIdentifierSystem`,
  which the FHIR synthesis uses and this seam has no business exposing. The
  FHIR encoding is not written
  here — `lifelabs-pdf-importer.ts` states those constants as its
  `sourceFileFormat` (PDF content type, LifeLabs coding under
  `LIFELABS_SYSTEM|lifelabs-pdf-source file`, no web-trace security label) and
  gets the read-back, and Place's mint, derived from them. Nothing parses the PDF on
  that path; the bytes are carried, hashed, and handed back exactly as they
  arrived. The mint derives a deterministic id from the file's SHA-256 and
  name, and encodes to a `DocumentReference` —
  **no PUT**; the shell writes it in the same `persistTransactionBundle` as the
  synthesized resources. Same shape as HAR's.
- `src/lifelabs-pdf-importer.ts` — **`lifeLabsPdfImporter`**, the
  `FileImporter.Type` literal for format `'lifelabs-pdf'`, its `decode` a
  `DecodeFunction.make` whose `decodeFileSet` is `decodeLifeLabsPdf` of the
  set's one picked file, beside `pickedFiles` each
  `DecodedFileSet.unidentified` — no
  `groupBy` (a report stands alone), and it states no `linkSourceFile`. Its
  `R` is `PositionedTextExtractor`. The decode it returns keeps a file
  whose bytes yield no report as that file's `unreadableFileSets` entry; Place
  mints every pick's source file `DocumentReference`, reviews it as its own
  "Source file" section, and stamps every synthesized resource's `meta.source`
  with it. What the import returns is what the user reviews — this format has no
  routing decisions to interpose, and the write is the shell's one
  `persistTransactionBundle`, not an importer field.
- `src/settings.ts` — **`LifeLabsPdfSettings`** `{ timeZone,
  healthCardProvince }`, the zone an `effect` `DateTime.TimeZone.Named`, so
  a settings value holds only a zone the runtime resolves. Every value is
  built by `makeLifeLabsPdfSettings` (`Data.case`), so two with the same
  zone and province are `Equal.equals` and the importer shell reads a
  report set back to the settings it was read under as unchanged. Default
  `America/Toronto`
  (`DateTime.zoneUnsafeMakeNamed`, a name every runtime's zone data carries)
  and Ontario (`'ON'`): the
  report prints local clock times with no zone, and FHIR's
  `dateTime`-with-time / `instant` need one; and it prints the `HC #` but not
  which province issued the card (LifeLabs runs labs in Ontario and British
  Columbia, and the report prints the lab's address; `'Other'` takes a card
  from anywhere else). Both are passed to
  `decode` as settings and to the synthesis as `SynthesisOptions`. Changing
  the province re-decodes, and a Patient keyed by its `HC #` changes key, so
  its row on the import plan page and any choice made on it reset.
- `src/test-helpers.ts` (`./test-helpers` subpath) — `layoutReport` /
  `layoutDocument`, the print's inverse: a `LifeLabsReport` laid out as
  positioned text at the real column x's, header labels and footer. The
  dialect is pinned as `Report.tryFromDocument ∘ layoutReport = id` over the
  reports `models/report-arbitrary.ts` generates.

## Layering

A `-core`: pure, `lib: ["es2024"]` with no DOM, and no adapter among its
dependencies, directly or through other packages. Depends on
`positioned-text` (the positioned-text schema, the neutral seam between
extraction and the dialect, and the `PositionedTextExtractor` service the
decode requires), `fhir-r4` (resource schemas, `withForbiddenId` and `LogicalReference`),
`importer-fundamentals` (`DecodeFunction.make`, `DecodedFileSet`, `PickedFile`),
`decode-diagnostics` (`DecodeDiagnosticQuestion`, `CopiedName`),
`fhir-ca-infoway` (`HealthCardIdentifier`, `HealthCardProvince`),
`kitchen-sink`
(`numRunsFor`, in tests only), and `effect`
(peer; `Report.tryFromDocument` returns an `Effect`). `effect`'s `FastCheck`
is reached only from the `*-arbitrary.ts` modules and `printed-text.ts`, and
must stay out of the production bundle. Never imports `har-importer-core`,
`pdf-anonymizer-core`, `http-extraction-fundamentals`, `positioned-text-web`,
`pdfjs-dist`, or a `*-importer-react`.

## Guardrails

- **The dialect interprets nothing.** A `ReportRow.result` is the printed
  string; deciding it is a quantity is the FHIR synthesis layer's job
  (`src/fhir/`). Keep that split — it is what makes the round-trip property
  possible.
- **Every grid row is a row**, `Collection Date` and `Reference Interval Note`
  included: each is a line the report prints, and deciding some are metadata
  would drop them silently.
- **A masked field is absent, not invented.** The anonymizer's `Xxx 00 0000`
  reads as no date of birth.
- **One `Lab No`, one report.** Every page printing a `Lab No` is a page of
  its report, wherever in the document it is and whatever its `Page n of N`
  footer says. A page that prints no `Lab No` is skipped in the parse, and
  noted. A masked export, every lab number masked to the same digits, reads
  as one report. So every record of a LifeLabs file set has its own key and
  file-set-scoped key.
- **A key is a real identifier, never a digest.** What the report prints,
  in a system named for it, or a Wildflower-minted system over printed text
  for what it prints no number for.
- **Every key is persisted wire format.** The id a record is stored under
  derives from its key, so changing a system or how a value is spelled
  re-keys every LifeLabs record of that type already imported.

## References

- [slices/importer AGENTS.md](../AGENTS.md) — the slice's package roles.
- [positioned-text AGENTS.md](../../file-formats/positioned-text/AGENTS.md)
  — the positioned-text schema this dialect parses.
