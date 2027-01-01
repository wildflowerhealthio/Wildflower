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
  `importer-core`'s import stage mints the source file under.
  A whole source file lives as one attachment under the `har-archive`
  category, disjoint from a trace on the same axis (this format's
  `isSourceFile` and `isWebTrace` never both hold).
- **The source file is minted by the import stage.** `importer-core`'s import
  stage mints every pick's source file `DocumentReference` under this
  importer's `sourceFileFormat` — a deterministic id from the file's SHA-256 and name, no instant of any
  kind, **no PUT** — prepends it as its own "Source file" section, and
  stamps every extracted resource's `meta.source` with
  `DocumentReference/<id>`. A file re-picked off the server mints exactly the
  source file it came from, which the server diff then reads as `unchanged`. The
  shell reviews the minted resource like any other and writes it in the same
  `persistTransactionBundle` as the extracted resources; re-importing the same file
  upserts rather than duplicating.
- `src/har-importer.ts` — **`harImporter`**, the one value the shell's
  registry lists — a `FileImporter.Type` literal whose `decode` is a
  `DecodeFunction.make` with no `groupBy` (a HAR stands alone), and which
  states no `linkSourceFile` (the import stage files a capture under each
  patient it names, and a HAR has nothing more to relate it to), and which has
  no settings: its
  `TSettings` and `defaultSettings` are `null`, so the shell shows no settings
  form for HAR. Its `decodeFileSet` runs the whole read half for one
  archive:
  `decodeHar`, then `review.ts`'s `preview` over the pool (each kind yields
  detached records), then
  `mergeSharedResources`, folded into one `DecodedFileSet.Type` (each picked
  file `DecodedFileSet.unidentified`) — one section per response URL, a plain
  insertion-ordered map (first-seen order, only responses that parsed to at
  least one resource), each record's local key its preview key,
  `<response id>:<index>`, and its source URL `None`, except a `Binary` a read
  served, whose source URL is the read's URL less its query,
  `<root>/Binary/<id>` (`fhir-r4-adoption`'s
  `DetachedResource.serverBinaryUrlIfRead`): the server's URL for it, which a
  reference or an `Attachment.url` naming it is detached to, so the import
  stage resolves one to the other. Only the first record per source URL is
  kept (`withRepeatedRecordsAsDuplicates`, after `mergeSharedResources`), so
  a Binary read twice is one record, and a response left with none is noted
  as a duplicate of the one that held it —
  plus one diagnostic note per response that yielded nothing (no kind
  matched, parse failure, body absent, duplicate, or a `Binary` read served
  as its raw content, which parses to no record). The import stage adopts the
  records and puts them under the source-file section described above. Never
  fails: a malformed source file comes back as that file's `unreadableFiles`
  entry, leaving the batch's other files reviewable. Local keys are
  `responseId:index`, unique **within one decode of one source file**; the
  import stage prefixes each set's keys with its slot in the batch, so
  two source files in one pick cannot collide on `responseId:index`.
- `src/review.ts` — the **HAR preview pipeline**: `preview(pool, responses)`
  routes each response to its top-specificity kind (`Extraction.routeTo` —
  there are no per-response overrides) and parses through it
  (`Extraction.parseWith`). A previewed
  response keeps its response ref and the name of the kind it routed to. Every
  non-resource outcome is folded to data so one bad response cannot abort the
  archive's decode. Consumed by the importer's `decodeFileSet`; the per-resource selection
  (exclude/edit) lives in `importer-fundamentals`' `StagedImport`.
- `src/merge-shared-resources.ts` — **`mergeSharedResources`**, where a
  source's `mergeResources` runs. Over the whole preview, for each source that
  gives one, the detached records sharing a key,
  `(identifier[0].system, resourceType, identifier[0].value)`, become one: the
  merged record under the first copy's local key and in its place, the later
  copies dropped. A keyless record never merges. A response's pick is matched
  to its source by kind name. A source without a merge keeps every copy, and
  the confirm writes the later one (`planWrite`'s last candidate under one
  `Type/id`).
- `src/decode-har.ts` — **`decodeHar`** (the byte-level parse step) and
  `toInput`. `HttpArchive.LogFromHarJson` (`http-archive`) decodes the
  archive into an `HttpArchive.Log`; each `HttpArchive.Entry` is restated
  field-for-field as an `Extraction.Input` via `toInput`. Restated explicitly,
  not passed through, so a drift between `HttpArchive.Entry` and
  `Extraction.Input` is a compile error here — the one seam the two packages
  (neither of which imports the other) meet.
  Requires nothing and writes nothing; fails only with a `ParseError` on a
  malformed file.
- `src/fhir-pool.ts` — **`fhirSources`**, the registered `SourceDescriptor`s —
  `fhir-r4-source`'s `fhirR4Source`, `rexall-be-well-source`'s
  `rexallBeWellSource`, and `shoppers-drugmart-source`'s `shoppersDrugMartSource`.
  The flat pool responses are recognized and decoded through is
  `SourceDescriptor.poolOf(fhirSources)`, and `mergeSharedResources` matches
  a response's kind to its source through the same list. Every kind yields
  detached records (`SourceDescriptor<DetachedResource.Type>`). Registering
  another source is one static append to `fhirSources`.
- `src/anonymizer/` — **the shape-preserving pseudonymizer** behind the
  anonymized `.har` export. `shapes.ts` is `detectShape` / `generateFake`: the
  classes (`iso8601`, `dotNetDate`, `jwt`, `uuid`, `email`, `currency`,
  `postalCode`, `phone`, `epochMillis`, `numericId`, `alphanumericId`,
  `freeText`) are ordered most-specific-first and disjoint by construction, and
  every generator re-detects to its own class. A value a consumer parses with a
  regex needs its own class — `/Date(…)/` read as free text scrambled the word
  and broke `lifelabs-source`'s date parse — so add a leaf shape before loosening
  `freeText`, and extend the example table in `shapes.test.ts` when you touch a
  pattern. `redact.ts` is the policy and the derivation loop; `leaves.ts` the
  traversal. See [Anonymization Explanation](../../../slices/anonymizer/docs/Anonymization%20Explanation.md).
- `src/fixtures/` — the archives `decode-har.test.ts` decodes:
  `chrome-fhir-capture.har.json`, a Chrome DevTools export of FHIR traffic,
  and the two portal sessions `*.generated.har.json`
  (`rexall-be-well`, `shoppers-drugmart`). Those two are written by the
  synthetic-data generators (`apps/synthetic-data/synthetic-data-rexall-be-well`
  and `-shoppers-drugmart`) from fixed inputs, and each generator's
  `importer-fixture.test.ts` fails when its file is stale. Never hand-edit
  them: regenerate with that package's `fixtures:importer` script. `vp fmt`
  skips them (root `vite.config.ts`), since the check is byte for byte.

## Layering

Depends on `http-archive` (the HAR format + `HttpArchive` projection it decodes
through), `importer-fundamentals` (the contract), `http-extraction-fundamentals`
(`Extraction.Input`), `fhir-r4-source` and the portal sources
(the pool), `fhir-r4-adoption` (`DetachedResource`), `web-trace-core`
(`sha256Base64` from `capture`, and the trace-side codec constants the source file
codec still shares — transitional until #578 dissolves that slice), `fhir-r4`
(resources), and `effect`. Never imports `importer-react`.

## Guardrails

- **The read half never writes.** `decodeHar` requires no services, so the write
  client is unreachable from a decode by construction. Writing is the shell's
  shared `persistTransactionBundle`, gated on a confirmed review; no importer field
  takes a write client.
- **Records arrive detached.** Each kind detaches or writes its own records,
  so nothing here, the sections and the import stage included, carries a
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
