# AGENTS.md — slices/importer/importer-fundamentals

The **format-agnostic upstream** of the importer slice: the
contract every file-format binding implements, a file set's records under
local keys and their placing into file set rows under per-set importer-assigned keys, and the
structural failure record the sinks report against. It is the
layer a concrete binding (`har-importer-core`, `lifelabs-pdf-importer-core`)
sits on top of.

No DOM, no `fs`, no React: pure data and transitions the shell drives.

## Shape

- `src/file-importer.ts` — **`FileImporter.Type<TSettings, TFormat>`**, "a
  file-format importer" as one first-class value a closed registry lists:
  `format`, `display`, `detect`, `defaultSettings`, the format's `decode`,
  `sourceFileFormat` (the format's `PickedFile.FormatValue` — its `coding` /
  `contentType` / `securityLabel` / `descriptionPrefix`, the last spelled by
  the binding, conventionally `` `${display.title}: ` ``), the optional
  `linkSourceFile` and `linkToSourceFiles` hooks, and the optional
  `notesAcrossFileSets`. **An interface and nothing
  else**: a binding writes the value as a **literal**, because every
  field is either a constant it states or a function it already has, and
  `decode` comes from `DecodeFunction.make`. A `FileImporter` is a **plain
  record, not a class instance**: an adapter layer extends one by spreading it
  (which is how `importer-react`'s registry attaches a format's
  `SettingsPicker`), and a spread is only total when there is no prototype to
  lose. The **write direction is not a field**: minting the source file a
  picked file is stored as is something only `importer-core`'s Place step does, through
  `PickedFile`'s own codec, under the importer's `sourceFileFormat`. What a
  reader of the server's source-file list needs — `PickedFile.categoryToken`,
  `PickedFile.isSourceFile`, `PickedFile.FromDocumentReference` — it gets by
  applying those to the same `sourceFileFormat`, which is why that value is
  spelled **once** per binding. Two optional hooks sit beside it, both run by
  Place, one each way between a set's source files and its
  records. **`linkSourceFile(sourceFile, adopted)`** makes a source file name
  the records read out of it: it runs once per picked file of a set, with that
  file's source file, as minted, and the set's records, adopted, and returns
  the source file to list and stamp with (its `id` must not change; left out,
  the source file is stored exactly as minted). **`linkToSourceFiles(resource,
  sourceFiles)`** makes a record name the source files it was read from: an
  effect run over every row of the set once its source files are
  linked, with each **`PickedSourceFile`** (`{ pickedFile, sourceFile }`) of
  the set, and returning the record to write (left out, every record is kept
  as it is). A record matches a source file by the source file's
  `masterIdentifier`, what its picked file identified itself as
  (`DecodedFileSet.PickedFileIdentity`), since the decode that built the
  record never saw a source file; DICOM sets each `ImagingStudy` instance's
  `gridfsFileId` there. A record naming a file no source file of the set
  identifies as fails with **`SourceFileNotFound`**, which Place
  reports as the set being unreadable.
  **`notesAcrossFileSets(fileSet, otherFileSets)`** gives the notes one
  file set earns from the batch's other file sets of the format, each given
  by its records' resources: a note about several file sets, which no file
  set's decode sees alone (DICOM's: another file set states its study).
  `importer-core`'s `notesOf` asks it each time a file set's notes are read,
  with the file sets as they stand; left out, a file set has only the notes
  its own decode left.

- `src/format-detector.ts` — the **`FormatDetector`** namespace: **`Type`**
  (`{ format, detect }`, the two fields it takes to claim a picked file) and
  **`claiming(detectors, file)`** (the first detector whose `detect` claims it,
  returned at the caller's own element type). The detection seam, held apart
  from `FileImporter` because the picker and `importer-core`'s `claimPicks` need
  it **without** needing the format: neither reads a `decode`, a
  `defaultSettings` or a codec, and neither should have to name the settings
  type of a format it is only sniffing. A `FileImporter.Type` satisfies it
  structurally, so the registry's values pass straight through.
- `src/settings-picker-props.ts` — **`SettingsPickerProps<TSettings>`**, the
  `{ settings, onChange }` contract a format's settings picker renders
  against (a format whose settings are `null` has none), below every format's
  React package. Its own module rather than a member of `file-importer.ts`: it
  describes a _component_, not the importer value.
- `src/format-decode.ts` — the **`FormatDecode`** namespace: **`Decoded<K>`**
  (what a format's `decode` returns: its files, its **`DecodedFileSet`**s
  apart, an **`UnreadableFile`** `{ format, pickedFile, error }` for each
  pick its `groupBy` put in no file set, and an **`UnreadableFileSet`**
  `{ pickedFiles, error }` for each file set its decode rejected),
  **`makeUnreadableFile`** (its constructor), **`titleOf`** (the title a format's picks are
  reported under), and the identity derivations every id and importer-assigned key is
  built from.
  They all read a picked file's **`id`** — minted once, over the whole batch in
  pick order, by `importer-core`'s `claimPicks`, so two picks of the same name
  (two `report.pdf`s out of two folders) stay distinct and a settings re-decode
  yields the same ids. **`makeId`** names one format's picks, an
  **`Id<TFormat>`**, the template literal `` `${TFormat}/${string}` `` its
  text is, so what is keyed by it can be typed by its format; **`makeFileId`**
  one pick among them, and **`keyPrefix`** is the namespace every importer-assigned key of
  one file set carries: Place builds each row's importer-assigned key as the
  prefix of the set's first picked file before the record's local key, which
  is what keeps a fixed local key like DICOM's `patient`, or HAR's per-archive
  `har-entry-<index>`, from colliding across the file sets one format claimed.
  **`sourceFileKey`** is the importer-assigned key of a picked file's source file
  (`PlacedResource.fromSourceFile`), its own prefix before `source-file/<name>`.
- `src/sectioned-list.ts` — the **`SectionedList`** namespace: the
  container a binding's decode carries a file set's records in, through Place's
  placing, linking and stamping. **`Type<E>`** is `{ sections }`, each a
  `Section.Type<E>`. **`map`** and
  **`forEach`** (the `Effect` traversal) work row by row;
  **`rows`** flattens; **`groupBy`** sections rows by title in the order each
  first appears; **`make`**, **`empty`** and **`append`** build. Section order
  is meaning (a set's records in section order, its placeholders last), so
  every function keeps the order of sections and of the rows in each.
- `src/section.ts` — the **`Section`** namespace: **`Type<E>`**, one titled
  group of rows `{ title, rows }`, and **`make(title, rows)`**.
- `src/file-set-record.ts` — the **`FileSetRecord`** namespace: **`Type`**,
  one record of a file set `{ localKey, resource, sourceUrl }`, read from the
  set or a placeholder its references call for, not yet given an id. `resource` is the record **detached**
  (`fhir-r4-adoption`'s `DetachedResource`: no id, keyed by its first
  identifier, naming every other record of the set by a logical reference).
  `localKey` is the decoder's stable name for the record within its set: it
  only has to be unique within the set and stable across a settings
  re-decode, and its one job is to become the record's importer-assigned key, which Place
  builds from it (`DecodedFileSet.placedRowsOf`; `adopt` too, for a set read on
  its own). `sourceUrl` is the URL a source served the record at, for a record
  nothing else names: a FHIR server's `Binary`, at the server's URL for it,
  which a reference or an `Attachment.url` naming it is detached to; `None` for
  every other record.
- `src/file-set-row.ts` — the **`FileSetRow`** namespace: **`Type`**, one row
  of a file set once its records have ids,
  `{ importerAssignedKey, title, isPlaceholder, resource }`: the `importerAssignedKey` its copy is
  keyed by in the import plan (`PlacedResource`), the `title` the plan shows it
  under, `isPlaceholder` (the record is a placeholder, built from a reference to a
  record no file of its set holds; a set's source file is not one), and
  the record, with an id to be written under.
- `src/adopted-file-set.ts` — the **`AdoptedFileSet`** namespace, type-only:
  **`Type`**, one file set's records under the ids they are written under,
  what `DecodedFileSet.adopt` returns and what Place
  (`importer-core`'s `linkAndStamp`) hands a format's `linkSourceFile`: its
  **`sectionedList`**, a `SectionedList.Type` of `FileSetRow` (or of any row
  that is one, such as a `DecodedFileSet.PlacedRow`, the type parameter
  defaulting to `FileSetRow`), beside its `notes`.
- `src/file-set-note.ts` — the **`FileSetNote`** namespace: one thing a
  format's decode says about a file set beside its records, as its `text`
  and the job it does for the reviewer, a `Data.TaggedEnum`:
  **`ActionRequired`** (unless the reviewer acts, the import writes
  something wrong), **`AttentionNeeded`** (a record they may have expected
  is not in the plan, the decode chose between values the file disagrees
  on, or it keyed a value less precisely than the file states it) or
  **`Routine`** (how the decode ran). The format that writes a note
  says its job with `actionRequired`, `attentionNeeded` or `routine`, since
  only the format knows what is normal for its files; the import plan page
  shows a note by its job alone, never by its text or format.
- `src/decoded-file-set.ts` — the **`DecodedFileSet`** namespace: one file
  set as its format decoded it. **`Type`** is exactly what a format's
  `decodeFileSet` returns: its `pickedFiles` (read together, in the order
  they were picked, never empty), its **`sectionedList`**, a
  `SectionedList.Type` of `FileSetRecord`, and its `notes`, each a
  `FileSetNote`.
  Each picked file is a **`PickedFileIdentity`**: the file beside
  `identifiedAs`, the FHIR `Identifier` its own content names it by (DICOM's
  SOP Instance UID as `urn:oid:`), or `None` for a format whose files do not
  name themselves; Place writes it onto the file's source file as
  `masterIdentifier`. **`unidentified(pickedFile)`** is a picked file
  identifying as nothing, which HAR and LifeLabs give for each of theirs. A
  decoder builds one section per report, study or response URL and writes or
  detaches its own records, so a section carries no source base URL or
  system. A set's source files are minted by Place, never
  decoded. **`writtenReferenceTitle(provisionalId, importerAssignedKey)`** is every decoded
  record's review title, read off its `ProvisionalId`: for a `Derived` one
  the literal reference Place writes it under, `<Type>/<id>`, or
  `<Type> (<importerAssignedKey>)` for a `Minted` one, whose id changes on every
  re-decode; `adopt` titles each row with it, so no decoder titles its
  records.
  **`adopt(decoded, keyPrefix, mintId?)`** makes a file set's records the
  device's own: given the set's `sectionedList` and
  `notes` and the prefix every importer-assigned key of the set starts with, an Effect
  of an `AdoptedFileSet` failing with the `ParseError` a placeholder's
  schema rejects it with. It first places the set's records
  (**`placedRecordsOf(sectionedList, mintId)`**, each a **`PlacedRecord`**
  `{ record, provisionalId, isPlaceholder }`, the step the import plan reads a set's
  records through too). Placing gives every record its provisional id
  (`assignProvisionalIds`: `ProvisionalId.make`, none a placeholder). It adds a placeholder for
  each record the set's references name and no record of the set is
  (`placeholderSectionOf`, a pipeline over the placed records' references,
  `ResourceReferences.collect`: each logical reference,
  `LogicalReference.tryFromReference`, that has a `display` and whose target
  no record of the set holds by any identifier, `LiteralReferenceMap.holds`,
  calls for one placeholder per distinct logical reference, built by
  `Placeholder.tryFromLogicalReference` from the first reference to name
  it, under the local key `Placeholder.localKeyOf` gives, its provisional id
  `ProvisionalId.derived` from the reference's own identifier, and marked a placeholder),
  in a section of their own titled `Placeholders`, the last of the set's
  sections, added only when the set calls for a placeholder. It builds the set's
  `fhir-r4-adoption` `LiteralReferenceMap` from the `Derived` provisional ids
  (`literalReferenceMapOf`; one entry for each qualified identifier of a keyed
  record, its key and every other, each resolving to its provisional id's literal
  reference: the one place that decides which identifiers resolve; a keyless
  record's identifiers stay out) and from the `Minted` provisional ids of records with a
  `sourceUrl` (`sourceUrlEntryOf`; one source URL entry each, resolving to
  its provisional id's literal reference; a keyed record is named by its identifiers
  alone), and puts it in force
  (`Effect.provideService` of `LiteralReferenceMap.InForce`, so every adoption step
  reads it from the environment and none takes it as a parameter), then runs
  `fhir-r4-adoption`'s `adopt` over each record with its provisional id's `id`
  (`adoptRecords`, over `SectionedList.forEach`), each in its `FileSetRow`
  (`rowOf`: keyed by `keyPrefix` before the record's local key, titled by
  `writtenReferenceTitle`, keeping whether it is a placeholder). So a keyed record lands on the id its key derives, a keyless one
  on an id `mintId` mints (a random UUID unless a test injects one), in
  record order, and a logical reference resolves when
  the set holds a keyed record it names by any of that record's identifiers,
  whichever section holds it, as a FHIR server resolves a conditional
  reference against a transaction bundle; one naming a record the set does
  not hold, a keyless one, or an identifier two records of the set share
  (`LiteralReferenceMap`'s ambiguous case; a record listing one identifier twice
  is no clash), stays logical. A literal reference or
  an `Attachment.url` that spells a keyless record's source URL resolves to
  that record, as a FHIR server resolves a transaction bundle's reference to
  an entry by its `fullUrl`; one spelling none keeps its literal, the
  source's absolute URL for its target. Since the set holds every placeholder it
  calls for, a provider a source names only by a printed name, or a Rexall prescriber carebook names as
  `Practitioner/<id>` and never serves, is a row of its own, and every
  reference to it resolves to it. The last step of placing, with the
  literal reference map over every record in force (`fileDispenses`), files each
  `MedicationDispense` with no `subject` (`takeSubjectFromPrescription`): it
  takes its authorizing prescriptions' `subject`, as they spell it, when
  they agree: every
  `authorizingPrescription` resolving (`LiteralReferenceMap.literalReferenceIfResolved`)
  to a keyed `MedicationRequest` of the set has a copy whose `subject` names a
  Patient of the set (copies naming none are skipped), and every copy that
  names one names the same Patient; otherwise it is left with no `subject`.
  A dispense that has a `subject` keeps it, whatever it names: it is the
  source's own statement of who received the fill. It is how a source that
  knows who a prescription is for, but not who a fill was for, files the
  fill. The format decode tests read a decode through it and
  `placedRowsOf`, each record under its provisional id and its references
  as decoded.
  **`placedRowsOf(placed, keyPrefix)`** is each placed record in the same
  row, a **`PlacedRow`** (the `FileSetRow` beside its `PlacedRecord`), under
  its provisional id with its references as decoded: no reference is
  resolved. It is what the import plan's copies are linked and stamped
  through, since there the reviewer's choices decide where each reference
  lands.
- `src/placeholder.ts` — the **`Placeholder`** namespace: the record a
  reference names when no record of its file set is that record, built from
  what the reference says of it.
  **`tryFromLogicalReference(logicalReference, display)`** reads an
  exhaustive table over `fhir-r4`'s `FhirResource` of an `Option` of an
  **`PlaceholderMaker`** per type: a `Patient` or `Practitioner`'s maker
  builds its `identifier` and one `name` whose `text` is the display; a
  `Practitioner`'s name also carries the `family`, `given`, `prefix` and
  `suffix` the display reads as (`HumanName.partsOfText`, casing as printed:
  "DR J BROWN MD" is family `BROWN`, given `J`, prefix `DR`, suffix `MD`), so a `name` search for its family
  finds it, and stays text-only when no family name can be read; each is
  decoded detached (`DetachedResource.decodeUnknownEither`), so it gives the
  record or the `ParseError` its schema rejects it with; every other type
  has none, its row stating the R4-required elements a reference cannot
  carry (a `MedicationRequest`'s `subject` among them, so a Shoppers
  history-only fill's `authorizingPrescription` stays logical). A type the
  table does not list (one `fhir-r4` does not model) calls for none too.
  **`localKeyOf(referencingLocalKey, logicalReference)`** is
  `<referencingLocalKey>#placeholder:<Type>|<system>|<value>`, only a key: stable
  across a settings re-decode, and unique within the set since the
  referencing record's local key is. Nothing reads it back; a row says it is
  a placeholder by its `isPlaceholder`.
- `src/provisional-id.ts` — the **`ProvisionalId`** namespace: where one
  decoded record is written, decided by Place before any record of its set
  is adopted, as a FHIR server decides each transaction entry's id before
  rewriting the references between them. **`Type`** is **`Derived`**
  (`{ resourceType, id, identifier }`: a keyed record, the same location on
  every import, its `id` `localResourceId(key.system, Type, key.value)` and
  its `identifier` its key alone, `[identifier[0]]` as a
  `QualifiedIdentifier`, so a `Derived` provisional id is the `LogicalReference` to its
  record)
  or **`Minted`** (`{ resourceType, id }`: a keyless record, a new location
  every import), matched with `ProvisionalId.match`.
  **`derived(resourceType, identifier)`** is the provisional id of a record keyed by
  `identifier`, its id derived there, once; **`make(resource, mintId)`** gives
  one record its own, `derived` from its key or minting a keyless one's id; a
  placeholder's provisional id is `derived` from the identifier of the reference that
  calls for it. **`literalReference(provisionalId)`** is `<Type>/<id>`.
  `importer-core`'s `PlacedResource.ProvisionalId` is the provisional id of any placed
  resource, a source file included; a decoded record's is this one without
  its key.
- `src/decode-function.ts` — the **`DecodeFunction`** namespace: a format's
  decode's signature **and the one constructor that builds it**. **`Type`** is
  the signature a `FileImporter` exposes (files and settings in, one
  `FormatDecode.Decoded` out, never failing, requiring `R`: `never` for a
  format that reads its bytes itself, a platform service such as
  `positioned-text`'s `PositionedTextExtractor` for one that cannot).
  `FileImporter.Type` carries the same `R`, and `make` takes it from the
  `Config`'s `decodeFileSet`.
  **`make(config)`** takes one **`Config`**: the `format`, a `decodeFileSet`
  (the picked files of one set in, a `DecodedFileSet.Type` out, as Place
  receives it: its `pickedFiles`, each paired with what it identifies as,
  `DecodedFileSet.unidentified` for a format whose files do not name themselves;
  its records in sections under their local keys; and its notes), and —
  optionally — a `groupBy`. **`groupBy`** is called per file and returns the key
  it shares with its set-mates, or a `Left` that reports it as its own
  `unreadableFiles` row (in the order the files were picked); left out, every file is its own set, keyed by its own id. A
  format that needs a parse to state that key **parses twice** — once here, once
  in `decodeFileSet` — which is the deliberate price of a constructor with no
  parsed-value passthrough in it. Per set, concurrently across sets, `make` runs
  `decodeFileSet` and keeps a set that fails apart, as one
  `unreadableFileSets` entry: its picked files and the `ParseError`, so the
  import knows which picks were read together. It returns each set apart, with its picked
  files and its records under their local keys, because `importer-core`'s Place
  step builds each set's source files and importer-assigned keys and sets its records'
  `meta.source`.

- `src/picked-file.ts` — the **`PickedFile`** namespace: the picked file
  vocabulary _and_ the codec that source files one. **`Type`**
  (`{ id, fileName, bytes }`) is the one value every `decode` receives, and
  **`NamedBytes`** (`{ fileName, bytes }`) the id-free half it extends — one
  name for the shape a picker source, `FormatDetector.claiming` and the read of
  a stored source file all take, instead of three structural copies of it. Bytes
  rather than text so the picker stays format-blind. The `id` is the batch slot
  `importer-core`'s `claimPicks` stamped, and **the picker never mints one**.
  The codec is one schema over one format's **`FormatValue`**, which reaches it
  as the **`Format`** `Context.Tag`: **`FromDocumentReference`**, whose read leg
  accepts only a source file of this format carrying attachment data (so a rejected
  source file reports through the schema's own issue) and projects it — stored id,
  attachment title, decoded bytes — and whose write leg **mints**: SHA-256 of the
  bytes, an id from `fhir-r4/identity`'s `localResourceId` over that hash plus
  the file name namespaced by the coding system, and the resource built around
  them. The encode ignores the value's own `id`, so decoding a source file and
  encoding it again is the identity on the id — which is what makes a file
  re-picked off the server mint the source file it came from rather than a second
  copy. The source file states **no instant**: what it is, not when it arrived; the
  server's own `meta.lastUpdated` is what dates a row.
  **`categoryToken`** and **`isSourceFile`** are plain projections of the
  constants — not codec work, so not schemas. **`SourceFile`** is the codec's
  encoded side, a `DocumentReference` with the id it is stored under
  (`WithMandatoryId<DocumentReference.Type>`): what the mint yields and the read
  leg accepts, a `DocumentReference` with no id being no stored source file.
  Note the internal `DocumentReferenceAsItself` is a `Schema.declare` over that
  type rather than
  `Schema.typeSchema(DocumentReference.Schema)`, whose encode walks the struct
  and turns a `null` optional into `undefined`.
- `src/sha256.ts` — **`sha256Base64`** (+ `DigestUnavailable`), the base64
  SHA-256 the source file attachment's `hash` carries, over Web Crypto. A verbatim
  copy of `web-trace-core`'s helper (the standard digest, no project-specific
  behaviour), kept here so the codec above needs no `web-trace-core` dependency
  — a copy, because moving it would invert the importer → web-trace direction.

## Layering

Depends on `effect`, `kitchen-sink` (its test helpers alone), `fhir-r4-adoption` for
`DetachedResource`, `LiteralReferenceMap`, `adopt` and
`randomResourceId` alone (a
`FileSetRecord`'s record, `ProvisionalId`'s keys,
`DecodedFileSet.adopt` and the records `Placeholder` builds; it depends on no importer package), plus `fhir-r4` for the
`DocumentReference` schema and the `Identifier` a picked file identifies itself
as, `fhir-r4/resources` for
`FhirResourceWithId` (`file-set-row.ts` is concrete over
it, not generic — every format binds it, so there is no `TParsed` left to
abstract over; a reviewed resource always has the id it is written under), for the `Patient` and `Practitioner` schemas a placeholder decodes through, and for
`ResourceReferences`, its one reference walk,
`fhir-r4/data-types` for `Meta` (the slot `MetaSource.stamp` writes into),
`IdentifierAndReference`, and `HumanName`, the parts an
placeholder Practitioner's name reads as, `fhir-r4/identity` for the shared id
derivation, and `fhir`'s wire types. Hosting the source file codec is what widened
`fhir-r4` from a type-only import to the `DocumentReference` runtime schema
(it builds and decodes the resource). No `persistResources`: the write sink stays at the
shell (`fhir-r4/clients`' `persistBatchBundle`). It deliberately does **not** depend
on `web-trace-core`: the digest helper (`sha256.ts`) and `meta-source.ts` are
both verbatim-in-spirit copies of web-trace's, for the same reason — standard,
project-neutral helpers, and moving them would invert the importer →
web-trace direction. A HAR binding passes web-trace's coding constants in as
data. Names no source file _format_ (each binding supplies its `decodeFileSet` and
its coding), no HTTP vocabulary (the HAR binding's recognition machinery lives in
`har-importer-core`), and no UI framework. Never imports a `*-importer-core`,
an `importer-core`, a `*-importer-react`, or anything of `slices/http-extraction`
but `fhir-r4-adoption`.

## Guardrails

- **Decode-at-preview, write-what-you-reviewed.** `decode` yields the actual
  resources the reviewer sees; the import writes the plan's resolution
  (`importer-core`'s `resolvePlan`, `ImportWrite`) — the same objects, each entry's choice
  applied and the edits substituted — with no re-parse. This split is the whole point; do
  not collapse it.
- **Sections and notes are the whole review surface.** A format's per-import
  knobs (the LifeLabs and DICOM time zones) are _settings_, and its decode
  folds everything that yielded no resources into notes — there is no
  per-format review state and no format review UI. Don't add either.
- **`importer-core`'s Place step provides `PickedFile.Format`; the shell
  provides it at its one read; no other production code does.** The codec is
  parameterized by that tag, Place discharges it once per format
  from the importer's `sourceFileFormat`, and `importer-react`'s read of a stored source file
  (`fetchSourceFile`) provides it from the registry entry's own
  `sourceFileFormat`. See "Bake an internal context requirement to reshape the
  public type" in the
  [Effect Patterns Reference](../../../docs/Effect/Patterns%20Reference.md).
  A new source file operation belongs in `picked-file.ts` requiring the tag,
  not in a wrapper closing over `coding`.
  This is also what keeps **`sourceFileFormat` spelled once** per binding: a
  second copy could hand the import constants that disagree with the ones a
  reader of the server list searches and recognizes by, and nothing would catch
  it.
- **`decode` never fails.** Malformed input is an `unreadableFileSets`
  entry (or, for a pick `groupBy` puts in no set, an `unreadableFiles` row),
  not an error channel: a decode constructor keeps the `ParseError` beside
  the picks it belongs to, so one bad file in a batch leaves the rest
  reviewable and nothing above this package needs a `catchAll`.
- **Nothing here is re-exported twice.** A symbol has one route: `index.ts`
  exposes each module as its namespace, and a flat re-export beside it would
  give the same symbol a second spelling. Only modules that are _not_
  namespaces (`sha256.ts`, `settings-picker-props.ts`) export flat.
- **The source file is the format's, minted by Place.** What a
  source file is, which resources point at it, and what happens to those links
  are each format's decisions, expressed through its importer's
  `sourceFileFormat`, `linkSourceFile` and `linkToSourceFiles` over the `picked-file.ts`
  vocabulary and codec; `importer-core`'s Place step runs them. The shell has
  no source file knowledge at all — it reviews the minted source file like any
  other record. Do not put the mint in the shell or in a decode.
- **Importer-assigned keys are namespaced per file set, in Place and nowhere
  else.** A `decodeFileSet` gives local keys unique within _one_ set, because
  that is all it can see, while the import plan reads the copies of every
  file set of the batch together, and a copy's importer-assigned key is what
  a keyless record's `RecordKey` and the reviewer's choices fall back to. Place builds each importer-assigned key as the prefix
  of the set's first picked file (`FormatDecode.keyPrefix`) before the local
  key (`DecodedFileSet.placedRowsOf`, and `adopt`), which is what makes a
  fixed local key safe. Do not push that obligation down into a
  `decodeFileSet` — one that tries to be unique across its format's file sets
  cannot be, since it is given one set.

## References

- [Pipeline Explanation](../docs/Pipeline%20Explanation.md) — an import's
  eight steps, Decode and Place among them.
- [slices/importer AGENTS.md](../AGENTS.md) — the slice's package roles and
  layering.
- [har-importer-core AGENTS.md](../har-importer-core/AGENTS.md) — the HAR binding
  that builds on this contract.
- [importer-core AGENTS.md](../../../slices/importer/importer-core/AGENTS.md) — the closed registry,
  the batch machinery built on this contract, and the import plan.
- [importer-react AGENTS.md](../../../slices/importer/importer-react/AGENTS.md) — the shell whose
  import plan page reviews each import.
- [Doc Comments Reference](../../../docs/Documentation/Doc%20Comments%20Reference.md)
  — TSDoc conventions the modules here follow.
