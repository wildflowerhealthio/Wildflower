# AGENTS.md — slices/importer/har-importer-core

The **HAR binding** of the importer slice: the concrete `FileImporter` for
format `'har'`, assembled from three seams that each already have a home. It is where the resource-agnostic `importer-fundamentals`
contract is bound to a concrete format (HAR) and resource type (FHIR). No DOM, no
`fs`, no React: HAR text in, FHIR resources out, an opt-in write through the
shell's shared `persistTransactionBundle`.

## Shape

- **The HAR 1.2 format itself now lives in the `http-archive` package**
  (`slices/file-formats/http-archive`): `Har`/`HarFromJson`, `emitHar`, and the
  `HttpArchive` projection (`Entry`, `Log`, `LogFromHarJson`). It was the `/har`
  subpath of this package until it was hoisted into the `file-formats` slice so
  the anonymizer could consume it without reaching into the importer. This
  binding consumes it from `decode-har.ts`.
- `src/source-file.ts` — **the coding axis an uploaded `.har` file is stored
  under**, and nothing more: a re-export of `HAR_ARCHIVE_CODE` and
  `WEB_TRACE_CODE_SYSTEM` so a downstream reader can build the search token
  from one import. Exported as the `/source-file` subpath — the seam every
  binding has, so a reader asks each format the same question; HAR's answer
  happens to be web-trace's, which is why these two constants are re-exported
  rather than declared. This binding owns the _choice_ of axis, not the axis.
  The FHIR encoding
  itself is not written here — `har-importer.ts` passes that coding,
  `application/json`, and the web-trace raw `securityLabel` as its one
  `sourceFileFormat`, which `PickedFile.categoryToken` / `PickedFile.isSourceFile`
  / `PickedFile.FromDocumentReference` are read with and which
  `importer-core`'s Place step mints the source file under.
  A whole source file lives as one attachment under the `har-archive`
  category, disjoint from a trace on the same axis (this format's
  `isSourceFile` and `isWebTrace` never both hold).
- **The source file is minted by Place.** `importer-core`'s Place step mints
  every pick's source file `DocumentReference` under this importer's
  `sourceFileFormat` — a deterministic id from the file's SHA-256 and name, no
  instant of any kind, **no PUT** — leads the set's file-set records with it, and stamps
  every extracted resource's `meta.source` with `DocumentReference/<id>`. A file
  re-picked off the server mints exactly the source file it came from, which the
  import plan finds stored under its own id. The shell plans the minted resource
  like any other record and writes it in the same `persistTransactionBundle` as
  the extracted resources; re-importing the same file upserts rather than
  duplicating.
- `src/har-importer.ts` — **`harImporter`**, the one value the shell's
  registry lists — a `FileImporter.Type` literal whose `decode` is a
  `DecodeFunction.make` with no `groupBy` (a HAR stands alone), and which
  states no `linkSourceFile` (a captured session is an engineering artifact,
  kept out of `Patient/$everything`), and which has no settings: its
  `TSettings` and `defaultSettings` are `null`, so the shell shows no settings
  form for HAR. Its `decodeFileSet` runs the whole read half for one
  archive:
  `decodeHar`, then `review.ts`'s `preview` over the pool (each kind yields
  detached records), then
  `mergeSharedResources`, folded into one `DecodedFileSet.Type` (each picked
  file `DecodedFileSet.unidentified`, its `asOfTimes` when each response
  began) — one section per response URL, a plain
  insertion-ordered map (first-seen order, only responses that parsed to at
  least one resource), each record's file-set-scoped key its preview key,
  `<response id>:<index>`, and its source URL `None`, except a record of a type that
  cannot hold identifiers (a `Binary`) that a read
  served, whose source URL is the read's URL less its query,
  `<root>/<Type>/<id>` (`fhir-r4-source`'s
  `ServerRecord.sourceUrlIfTypeCannotHoldIdentifiers`): the server's URL for it, which a
  reference or an `Attachment.url` naming it is detached to, so the import
  plan resolves one to the other. Each record's source record id
  (`DecodedRecord.Type`'s `sourceRecordId`) is its first identifier
  (`DecodedResource.firstIdentifierOf`): every source read through an
  archive lists the id it keeps a record under first (a FHIR server's id, a
  Rexall profile's `uid`, a Shoppers `patientId` or prescription id), so the
  same record in two archives is one record of the plan. Only the first record per source URL is kept
  (`withRepeatedRecordsAsDuplicates`, after `mergeSharedResources`), so a Binary
  read twice is one record, and a response left with none is noted as a
  duplicate of the one that held it — plus one diagnostic note per response that
  yielded nothing, each by its job for the reviewer (`FileSetNote`): no kind
  matched and a duplicate are `Routine`; a parse failure, an absent body and
  a `Binary` read served as its raw content, which parses to no record, are
  `AttentionNeeded`. Its `answeredDecodeDiagnosticQuestions` are `archive-decode-diagnostics.ts`'s
  `askAboutArchive` over the previews before the merge. Place
  places the records and puts them under the source-file section described
  above. Never fails: a malformed source file comes back as that file's
  `unreadableFileSets` entry, leaving the batch's other files reviewable. File-set-scoped
  keys are `responseId:index`, unique **within one decode of one source file**;
  Place prefixes each set's keys with its slot in the batch, so two source files
  in one pick cannot collide on `responseId:index`.
- `src/review.ts` — the **HAR preview pipeline**: `preview(pool, responses)`
  routes each response to its top-specificity kind (`Extraction.routeTo` —
  there are no per-response overrides) and parses through it
  (`Extraction.parseWith`), answering the kind's body questions beside the
  parse (`Extraction.answerDecodeDiagnosticQuestions`, `bodyDecodeDiagnosticAnswers`), whether it reads or
  fails. A previewed
  response keeps its response and the name of the kind it routed to. Every
  non-resource outcome is folded to data so one bad response cannot abort the
  archive's decode. Consumed by the importer's `decodeFileSet`. A
  response's source, for the merge and the questions, is
  `SourceDescriptor.findByKindName` of the kind that claimed it; a test
  pins that kind names are unique across `fhirSources`.
- `src/archive-decode-diagnostics.ts` — **`askAboutArchive(sources, previews)`**,
  what a HAR decode answers about its archive, from the previews before
  `mergeSharedResources`: first the archive's own questions,
  `har/claimed-responses-by-status` (by status class, expecting `2xx`),
  `har/claimed-responses-are-read` (expecting `yes`, so a kind that fails
  shows among the unexpected answers),
  `har/claimed-responses-by-outcome` (`<kind name>: read`, `not parsed`,
  `no body`), `har/unclaimed-fhir-by-type` (the R4 resource types of the
  JSON bodies no kind claimed, a Bundle's entries included, read with
  `fhir-r4-source`'s `FhirJson`; a body is read as JSON only when its
  content type or first byte says JSON),
  `har/records-read-twice-agree` (for a source with no `mergeResources`,
  whose later record the import plan writes; `meta.lastUpdated` aside),
  `har/records-read-twice-differ-in` (the fields such copies differ in, each
  counted once per record; `src/differing-fields.ts` names them by path),
  `har/responses-by-content-type` (every response, claimed or not; only a
  type or family listed in the module is named) and
  `har/bodies-parse-as-json` (each body present, whether it parses beside
  whether it is labelled JSON; one labelled JSON that does not parse is
  unexpected, and a media, script or stylesheet body is not read); then every kind's body
  questions, each summed across the archive's responses
  (`DecodeDiagnosticQuestion.sumById`); then each source's questions, from each
  response it claimed and parsed beside its records
  (`SourceDescriptor.ResponseResources`), for a source that claimed a
  response. A
  word is a status class, a kind's name, an outcome, a listed content type,
  an R4 resource type or a field's path, never a URL.
- `src/merge-shared-resources.ts` — **`mergeSharedResources`**, where a
  source's `mergeResources` runs. Over the whole preview, for each source that
  gives one, the detached records sharing a key,
  `(identifier[0].system, resourceType, identifier[0].value)`, become one: the
  merged record under the first record's file-set-scoped key and in its place, the later
  records dropped. A record with no qualified first identifier never merges. A response's pick is matched
  to its source by kind name. A source without a merge keeps every record, and
  the import plan writes the later one in the archive (`IncomingRecord.leastToMostPrevailing`).
- `src/decode-har.ts` — **`decodeHar`** (the byte-level parse step) and
  `toInput`. `HttpArchive.LogFromHarJson` (`http-archive`) decodes the
  archive into an `HttpArchive.Log`; each `HttpArchive.Entry` is restated
  field-for-field as an `Extraction.HttpResponseDataInput` via `toInput`. Restated explicitly,
  not passed through, so a drift between `HttpArchive.Entry` and
  `Extraction.HttpResponseDataInput` is a compile error here — the one seam the two packages
  (neither of which imports the other) meet.
  Requires nothing and writes nothing; fails only with a `ParseError` on a
  malformed file.
- `src/fhir-pool.ts` — **`fhirSources`**, the registered `SourceDescriptor`s —
  `fhir-r4-source`'s `fhirR4Source`, `rexall-be-well-source`'s
  `rexallBeWellSource`, and `shoppers-drugmart-source`'s `shoppersDrugMartSource`.
  The flat pool responses are recognized and decoded through is
  `SourceDescriptor.poolOf(fhirSources)`, and `mergeSharedResources` matches
  a response's kind to its source through the same list. Every kind yields
  detached records (`SourceDescriptor<FhirResourceWithoutId>`). Registering
  another source is one static append to `fhirSources`.
- `src/fixtures/` — the archives `decode-har.test.ts` decodes:
  `chrome-fhir-capture.har.json`, a Chrome DevTools export of FHIR traffic,
  and the two portal sessions `*.generated.har.json`
  (`rexall-be-well`, `shoppers-drugmart`). Those two are written by the
  synthetic-data generators (`slices/synthetic-data/synthetic-data-rexall-be-well`
  and `-shoppers-drugmart`) from fixed inputs, and each generator's
  `importer-fixture.test.ts` fails when its file is stale. Never hand-edit
  them: regenerate with that package's `fixtures:importer` script. `vp fmt`
  skips them (root `vite.config.ts`), since the check is byte for byte.

## Layering

Depends on `http-archive` (the HAR format + `HttpArchive` projection it decodes
through), `importer-fundamentals` (the contract), `http-extraction-fundamentals`
(`Extraction.HttpResponseDataInput`), `decode-diagnostics` (the archive's questions),
`fhir-r4-source` (the pool, and `FhirJson` for unclaimed bodies) and the
portal sources (the pool), `web-trace-core`
(`sha256Base64` from `capture`, and the trace-side codec constants the source file
codec still shares — transitional until #578 dissolves that slice), `fhir-r4`
(resources), `kitchen-sink` (`groupInOrder`), and `effect`. Never imports `importer-react`.

## Guardrails

- **The read half never writes.** `decodeHar` requires no services, so the write
  client is unreachable from a decode by construction. Writing is the shell's
  shared `persistTransactionBundle`, gated on a confirmed review; no importer field
  takes a write client.
- **Records arrive detached.** Each kind detaches or writes its own records,
  so nothing here, the sections and Place included, carries a
  source base URL or system.
- **Per-URL, not per-archive.** Recognition against `fhirPool` is per response
  (highest specificity wins), so a mixed source file extracts every recognized
  URL, and every record from one URL lands in that URL's one section.

## References

- [slices/importer AGENTS.md](../AGENTS.md) — the slice's package roles and why
  the three seams meet here.
- [importer-fundamentals AGENTS.md](../importer-fundamentals/AGENTS.md) — the
  `FileImporter` contract this binding is built on.
- [fhir-r4-source AGENTS.md](../../http-extraction/fhir-r4-source/AGENTS.md) — the
  `fhirR4Source` descriptor whose kinds the pool flattens.
- [http-archive AGENTS.md](../../file-formats/http-archive/AGENTS.md) — the HAR
  format + `HttpArchive` projection this binding decodes through.
- [web-trace-core AGENTS.md](../../web-trace-core/AGENTS.md) —
  the trace-side codec constants the source file codec shares.
- [Doc Comments Reference](../../../docs/Documentation/Doc%20Comments%20Reference.md)
  — TSDoc conventions the modules here follow.
