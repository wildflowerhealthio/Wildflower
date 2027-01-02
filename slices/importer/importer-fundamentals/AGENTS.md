# AGENTS.md — slices/importer/importer-fundamentals

The **format-agnostic upstream** of the importer slice: the
contract every file-format binding implements, a file set's records under
file-set-scoped keys and their placing beside their provisional ids, and the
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
  records. **`linkSourceFile(sourceFile, fileSetResources)`** makes a source
  file name the records read out of it: it runs once per picked file of a set,
  with that file's source file, as minted, and the resource of every record
  of the set, under its provisional id, in the set's sections
  (`SectionedList.Type<FhirResourceWithId>`), and returns
  the source file to list and stamp with (its `id` must not change; left out,
  the source file is stored exactly as minted). **`linkToSourceFiles(resource,
  sourceFiles)`** makes a record name the source files it was read from: an
  effect run over every record of the set once its source files are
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
- `src/file-set-id.ts` — the **`FileSetId`** namespace: **`Type<TFormat>`**,
  a file set's id, the template literal `` `${TFormat}/${string}` ``, so what
  is keyed by it can be typed by its format, and **`make(format,
  pickedFiles)`**, the one place an id is built: over the format and every
  picked file's id, in order, so it is the same before and after a settings
  change.
- `src/format-decode.ts` — the **`FormatDecode`** namespace: **`Decoded<K, P>`**
  (what a format's `decode` returns of the picked files `P` it was given:
  its files, its **`DecodedFileSet`**s apart, an **`UnreadableFile`**
  `{ format, pickedFile, error }` for each pick its `groupBy` put in no
  file set, and an **`UnreadableFileSet`** `{ pickedFiles, error }` for each
  file set its decode rejected),
  **`makeUnreadableFile`** (its constructor), **`titleOf`** (the title a format's picks are
  reported under), and the identity derivations every id and batch-scoped key is
  built from.
  They all read a picked file's **`id`** — minted once, over the whole batch in
  pick order, by `importer-core`'s `claimPicks`, so two picks of the same name
  (two `report.pdf`s out of two folders) stay distinct and a settings re-decode
  yields the same ids. **`makeFileId`** names
  one pick of a format, and **`keyPrefix`** is the namespace every batch-scoped key of
  one file set carries: Place builds each file-set record's batch-scoped key as the
  prefix of the set's first picked file before the record's file-set-scoped key
  (**`batchScopedKey(prefix, fileSetScopedKey)`**, the one rule for it, which
  `sourceFileKey` uses too), which
  is what keeps a fixed file-set-scoped key like DICOM's `patient`, or HAR's per-archive
  `har-entry-<index>`, from colliding across the file sets one format claimed.
  **`sourceFileKey`** is the batch-scoped key of a picked file's source file
  (`FileSetRecord.fromSourceFile`), its own prefix before `source-file/<name>`.
- `src/sectioned-list.ts` — the **`SectionedList`** namespace: the
  container a binding's decode carries a file set's records in, through Place's
  placing, linking and stamping. **`Type<E>`** is `{ sections }`, each a
  `Section.Type<E>`. **`map`** works row by row;
  **`rows`** flattens; **`groupBy`** sections rows by title in the order each
  first appears; **`make`**, **`empty`** and **`append`** build. Section order
  is meaning (a set's records in section order, its implied records last), so
  every function keeps the order of sections and of the rows in each.
- `src/section.ts` — the **`Section`** namespace: **`Type<E>`**, one titled
  group of rows `{ title, rows }`, and **`make(title, rows)`**.
- `src/decoded-record.ts` — the **`DecodedRecord`** namespace: **`Type`**,
  one record of a file set `{ fileSetScopedKey, resource, sourceUrl, sourceRecordId }`, as its format's
  decode read it, not yet given an id. `resource` is its decoded resource,
  detached (`DecodedResource`).
  `fileSetScopedKey` is the decoder's stable name for the record within its set: it
  only has to be unique within the set and stable across a settings
  re-decode, and its one job is to become the record's batch-scoped key, which Place
  builds from it (`FormatDecode.batchScopedKey`, in `importer-core`'s
  `FileSetRecord.fromRecordWithProvisionalId`). `sourceUrl` is the URL a
  source served the record at, for a record nothing else names: a FHIR server's `Binary`, at the server's URL for it,
  which a reference or an `Attachment.url` naming it is detached to; `None` for
  every other record. `sourceRecordId` is the id the source keeps the record
  under, stated by the format that knows it (a Rexall profile's `uid`, a
  Shoppers `patientId` or prescription id, a FHIR server's id, a LifeLabs
  `Lab No`, a hospital's patient number under the URI its DICOM files name
  the issuer by): two files with the same one hold the same record, read
  twice, and `importer-core`'s `RecordKey` joins them. `None` when the source
  gives none, and always for a number or a name that says who a person is
  (a health card number, a Patient ID with no URI issuer, a printed name
  and birth date). **`literalTo(fileSetScopedKey)`** is the literal,
  `urn:wildflowerhealth:file-set-scoped-key:<key>`, a decoded resource names
  another record of its set by when no identifier names that record alone
  (a DICOM Patient named only by a name, two LifeLabs patients of one health
  card number); Place puts it on that record's provisional literal.
- `src/decoded-resource.ts` — the **`DecodedResource`** namespace: what
  **detached** means for the resource a decoded record holds, and the
  identifier it lists first. A detached resource is a `fhir-r4`
  `FhirResourceWithoutId`, naming every other record of its file set by a
  logical reference, or by `DecodedRecord.literalTo`.
  **`firstIdentifierOf(resource)`** is its qualified `identifier[0]`
  (`None` when it has none, a `Binary` always), and
  **`firstIdentifierWireOf(resource)`** the same as a
  `QualifiedIdentifierEncoded`, its `system` a string. A fact about the
  resource: which record of its source it is, is its `sourceRecordId`.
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
  **`fromUnexpectedAnswer(answered)`** is the note a reviewer reads for an
  answered decode diagnostic question: its question's reviewer's note as
  `AttentionNeeded`, only when the answer is unexpected
  (`DecodeDiagnosticQuestion.hasUnexpectedAnswer`) and the question has one; never
  `ActionRequired`. `importer-core`'s `notesOf` makes these notes from the
  answers a file set holds.
- `src/content-decode-diagnostics.ts` — the **`ContentDecodeDiagnostics`** namespace:
  the content decode diagnostic questions, about a file set's finished resources,
  answered the same way whichever format decoded them
  (**`questions`**, each a **`ContentQuestion`**, a
  `DecodeDiagnosticQuestion.Answerable` from the file set's records: each one's
  resource, and the URL it was served at, by which a reference can name it). They are FHIR's own invariants an importer here can
  break (`per-1`, `mdd-1`, `dom-3`, `qty-3` and `drt-1`, `medication[x]`,
  `obs-3` and `obs-6`), each a predicate in `fhir-r4` beside its data type
  or resource, and what the import plan depends on that FHIR does not
  require (no date, birth dates among them, before 1900, records naming their patient,
  how many references name a record of the files and which elements hold the rest, and how many
  patients have a `Patient` resource in a file set). Every word they count under is the
  question's own or an element path; none is a value from a file.
- `src/decoded-file-set.ts` — the **`DecodedFileSet`** namespace: one file
  set as its format decoded it. **`Type`** is exactly what a format's
  `decodeFileSet` returns: its `pickedFiles` (read together, in the order
  they were picked, never empty), its **`sectionedList`**, a
  `SectionedList.Type` of `DecodedRecord`, its `notes`, each a
  `FileSetNote`, its `asOfTimes`, every time its files state that part of
  what they hold is as of, and its **`answeredDecodeDiagnosticQuestions`**, what the decode's
  diagnostic questions answered about it (`DecodeDiagnosticQuestion.Answered`):
  its format's own, as `decodeFileSet` gives them, then the content
  questions, which `DecodeFunction.make` appends. **`asOf(fileSet)`** is the
  one time the whole set is as of: the latest of its `asOfTimes`, else the
  latest `lastModified` of its picked files, or `None`.
  Each picked file is a **`PickedFileIdentity`**: the file beside
  `identifiedAs`, the FHIR `Identifier` its own content names it by (DICOM's
  SOP Instance UID as `urn:oid:`), or `None` for a format whose files do not
  name themselves; Place writes it onto the file's source file as
  `masterIdentifier`. Both are generic in the picked file they hold, so a
  `PickedFile.WithContentHash` the decode was given comes back as one.
  **`unidentified(pickedFile)`** is a picked file
  identifying as nothing, which HAR and LifeLabs give for each of theirs. A
  decoder builds one section per report, study or response URL and writes or
  detaches its own records, so a section carries no source base URL or
  system. A set's source files are minted by Place, never
  decoded.
  **`recordsWithProvisionalIdsOf(sectionedList, mintId)`** places a file set's records
  before anything is chosen for them, each a **`RecordWithProvisionalId`**
  `{ fileSetScopedKey, resource, sourceUrl, sourceRecordId, provisionalId, isImplied }` (a decoded
  record's four fields, or those of an implied record; `isImplied`: Place built
  the record from a reference to a record no file of its set holds), in
  sections, an Effect failing with the
  `ParseError` an implied record's schema rejects it with. It is what this
  package gives `importer-core`'s Place (`fileSetsOf`), which builds each
  record's file-set record from it, the batch-scoped key and the designation its own
  (`FileSetRecord.fromRecordWithProvisionalId`). Placing gives every record its
  provisional id (`assignProvisionalIds`: `ProvisionalId.make`, none
  implied), a record with a source record id the id it derives and any
  other an id `mintId` mints (a random UUID unless a test injects one), in
  record order. Each reference by a file-set-scoped literal
  (`DecodedRecord.literalTo`) of one of the set's records is then put on
  that record's provisional literal (`withFileSetScopedLiteralsPlaced`); one
  naming no record of the set is a defect of its format, and throws. A record that names its patient by an identifier with no `type`
  is held naming a Patient by it (`fhir-r4/resources`'
  `withPatientReferenceTyped`), so the reference is a logical reference to
  every later step: it can call for an implied Patient, and the import plan
  links it. It adds an implied record for
  each record the set's references name and no record of the set is
  (`impliedSectionOf`, a pipeline over the records' references,
  `ResourceReferences.collect`: each logical reference,
  `LogicalReference.tryFromReference`, that has a `display` and whose target
  no record of the set holds by any identifier,
  calls for one implied record per distinct logical reference, built by
  `ImpliedRecord.tryFromLogicalReference` from the first reference to name
  it, under the file-set-scoped key `ImpliedRecord.fileSetScopedKeyOf` gives, its source record id
  `ImpliedRecord.sourceRecordIdOf`, its provisional id `ProvisionalId.make` from that, and marked implied),
  in a section of their own titled `Implied records`, the last of the set's
  sections, added only when the set calls for an implied record. So a provider a
  source names only by a printed name, or a Rexall prescriber carebook names
  as `Practitioner/<id>` and never serves, is a row of its own. A
  record of the set is named by any qualified identifier it carries
  (**`heldLogicalReferencesOf(resources)`**, which the content question of
  references naming no record of the files reads too). No reference is resolved: where each lands is
  the import plan's Resolve. The format decode tests read a decode through
  it, each record detached beside its provisional id, its references as
  decoded.
- `src/implied-record.ts` — the **`ImpliedRecord`** namespace: the record a
  reference names when no record of its file set is that record, built from
  what the reference says of it.
  **`tryFromLogicalReference(logicalReference, display)`** reads an
  exhaustive table over `fhir-r4`'s `FhirResource` of an `Option` of an
  **`ImpliedRecordMaker`** per type: a `Patient` or `Practitioner`'s maker
  builds its `identifier` and one `name` whose `text` is the display; a
  `Practitioner`'s name also carries the `family`, `given`, `prefix` and
  `suffix` the display reads as (`HumanName.partsOfText`, casing as printed:
  "DR J BROWN MD" is family `BROWN`, given `J`, prefix `DR`, suffix `MD`), so a `name` search for its family
  finds it, and stays text-only when no family name can be read; each is
  decoded with no `id` (`withForbiddenId`), so it gives the
  record or the `ParseError` its schema rejects it with; every other type
  has none, its row stating the R4-required elements a reference cannot
  carry (a `MedicationRequest`'s `subject` among them, so a Shoppers
  history-only fill's `authorizingPrescription` stays logical). A type the
  table does not list (one `fhir-r4` does not model) calls for none too.
  **`fileSetScopedKeyOf(referencingFileSetScopedKey, logicalReference)`** is
  `<referencingFileSetScopedKey>#placeholder:<Type>|<system>|<value>`, only a key: stable
  across a settings re-decode, and unique within the set since the
  referencing record's file-set-scoped key is. Nothing reads it back; a record with its provisional id
  says it is implied by its `isImplied`.
  **`sourceRecordIdOf(logicalReference)`** is the source record id of the
  implied record a reference calls for: the reference's identifier, the id
  its source keeps the record under (a Shoppers `patientId`), or `None` for
  a provider's printed name (`fhir-r4`'s `Practitioner.isNameIdentifier`),
  so each file set that names a provider only by name has a record of its
  own.
- `src/provisional-id.ts` — the **`ProvisionalId`** namespace: where one
  resource of a file set is written, decided by Place before anything is
  chosen for any record of its set, as a FHIR server decides each transaction
  entry's id before rewriting the references between them. **`Type`** is
  **`Derived`** (`{ id }`: the same location on every import, a record's
  `localResourceId(id.system, Type, id.value)` from its source record id, or
  a source file's content-derived id) or **`Minted`** (`{ id }`: a record
  with no source record id, a new location every import), matched with `ProvisionalId.match`. It holds no
  type: whoever reads one has the resource beside it.
  **`derived(resourceType, sourceRecordId)`** is the provisional id of a
  record its source keeps under `sourceRecordId`, its id derived there, once;
  **`make(resourceType, sourceRecordId, mintId)`** gives one record its own,
  `derived` from its source record id or minted when it has none. A
  record's identifiers never count: two files' Patients that share a health
  card number have two ids. **`randomResourceId`** is a fresh UUID, the `mintId` every
  caller passes outside tests. **`literalReference(resourceType, provisionalId)`** is
  `<Type>/<id>`. Every `FileSetRecord` of `importer-core` holds one, a source file's
  included.
- `src/decode-function.ts` — the **`DecodeFunction`** namespace: a format's
  decode's signature **and the one constructor that builds it**. **`Type`** is
  the signature a `FileImporter` exposes (files and settings in, one
  `FormatDecode.Decoded` out, never failing, requiring `R`: `never` for a
  format that reads its bytes itself, a platform service such as
  `positioned-text`'s `PositionedTextExtractor` for one that cannot).
  `FileImporter.Type` carries the same `R`, and `make` takes it from the
  `Config`'s `decodeFileSet`. It is generic in the picked files it is
  given, and so is `decodeFileSet`: a file set holds the picks its decode
  was given, as given, so `importer-core`'s read hands it
  `PickedFile.WithContentHash`s and gets them back with their hashes.
  **`make(config)`** takes one **`Config`**: the `format`, a `decodeFileSet`
  (the picked files of one set in, a `DecodedFileSet.Type` out, as Place
  receives it: its `pickedFiles`, each paired with what it identifies as,
  `DecodedFileSet.unidentified` for a format whose files do not name themselves;
  its records in sections under their file-set-scoped keys; its notes; its
  `asOfTimes`; and what its format's own decode diagnostic questions answered), and —
  optionally — a `groupBy`. **`groupBy`** is called per file and returns the key
  it shares with its set-mates, or a `Left` that reports it as its own
  `unreadableFiles` row (in the order the files were picked); left out, every file is its own set, keyed by its own id. A
  format that needs a parse to state that key **parses twice** — once here, once
  in `decodeFileSet` — which is the deliberate price of a constructor with no
  parsed-value passthrough in it. Per set, concurrently across sets, `make` runs
  `decodeFileSet` and keeps a set that fails apart, as one
  `unreadableFileSets` entry: its picked files and the `ParseError`, so the
  import knows which picks were read together. To each set it reads it
  appends the content questions' answers (`ContentDecodeDiagnostics.questions`),
  answered from the
  set's records, each resource naming its patient as Place holds it
  (`withPatientReferenceTyped`), so no format writes or forgets them. It returns each set apart, with its picked
  files and its records under their file-set-scoped keys, because `importer-core`'s Place
  step builds each set's source files and batch-scoped keys and sets its records'
  `meta.source`.

- `src/picked-file.ts` — the **`PickedFile`** namespace: the picked file
  vocabulary _and_ the codec that source files one. **`Type`**
  (`{ id, fileName, bytes, lastModified }`) is the one value every `decode`
  receives, and **`NamedBytes`** (`{ fileName, bytes, lastModified }`) the
  id-free half it extends — one
  name for the shape a picker source, `FormatDetector.claiming` and the read of
  a stored source file all take, instead of three structural copies of it. Bytes
  rather than text so the picker stays format-blind. `lastModified` is the
  file's modified time on the reviewer's device, `None` for a stored source
  file, which keeps none. The `id` is the batch slot
  `importer-core`'s `claimPicks` stamped, and **the picker never mints one**.
  The codec is one schema over one format's **`FormatValue`**, which reaches it
  as the **`Format`** `Context.Tag`: **`FromDocumentReference`**, whose read leg
  accepts only a source file of this format carrying attachment data (so a rejected
  source file reports through the schema's own issue) and projects it — stored id,
  attachment title, decoded bytes — and whose write leg hashes the picked
  file and mints its source file. **`WithContentHash`** is a picked file with its
  `contentHash` (a `ContentHash`), and **`precomputeContentHash(pickedFile)`** makes one,
  a runtime that cannot digest being a defect; `importer-core`'s
  `claimPicks` hashes every pick of a batch with it, and the pick carries
  its hash through its decode and every settings re-read.
  **`mintSourceFile(picked)`** is the mint, from a `WithContentHash` alone: an id
  from `fhir-r4/identity`'s `localResourceId` over its hash plus the file
  name namespaced by the coding system, and the resource built around
  them. `importer-core`'s Place calls it; the write leg serves a caller
  holding a picked file that was never hashed. The encode ignores the value's own `id`, so decoding a source file and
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
  SHA-256 the source file attachment's `hash` carries, over Web Crypto, as a
  **`ContentHash`**: a branded string only `sha256Base64` makes, so nothing
  but a digest of some bytes can stand where one is asked for. It digests
  the bytes where they lie, copying them only when they are over a
  `SharedArrayBuffer`, which Web Crypto refuses. The same digest as
  `web-trace-core`'s helper (the standard digest, no project-specific
  behaviour), kept here so the codec above needs no `web-trace-core`
  dependency — a copy, because moving it would invert the importer →
  web-trace direction.

## Layering

Depends on `effect`, `kitchen-sink` (its test helpers alone),
`decode-diagnostics` (`DecodeDiagnosticQuestion`, the vocabulary a file set's
answered questions and the content questions are written in), and `fhir-r4`
(it depends on no importer package): for the
`DocumentReference` schema and the `Identifier` a picked file identifies itself
as, `fhir-r4/resources` for `FhirResourceWithoutId` and `identifiersOf` (a
`DecodedRecord`'s resource, `DecodedResource`'s readers, `ProvisionalId`'s source record ids,
`DecodedFileSet.recordsWithProvisionalIdsOf` and the records `ImpliedRecord` builds), for
`LogicalReference`, which the records a set holds are known by, for
`FhirResourceWithId`, the resource a format's hooks read and return under
its provisional id (concrete, not generic — every format binds it, so there
is no `TParsed` left to abstract over), for the `Patient` and `Practitioner` schemas an implied record decodes through, and for
`ResourceReferences`, its one reference walk, the walks and predicates
the content questions ask with (`ResourceWalk`,
`ContainedField`, `PatientSubject`, and those beside `Period`, `Quantity`, `Duration`,
`MedicationRequest`, `MedicationDispense` and `Observation`),
`fhir-r4/data-types` for `Meta` (the slot `MetaSource.stamp` writes into),
`IdentifierAndReference`, and `HumanName`, the parts an
implied Practitioner's name reads as, `fhir-r4/identity` for the shared id
derivation, and `fhir`'s wire types. Hosting the source file codec is what widened
`fhir-r4` from a type-only import to the `DocumentReference` runtime schema
(it builds and decodes the resource). No write sink: `importer-core`'s Writing machine
sends the plan's write as one `persistTransactionBundle` (`fhir-r4/clients`). It deliberately does **not** depend
on `web-trace-core`: the digest helper (`sha256.ts`) and `meta-source.ts` are
both verbatim-in-spirit copies of web-trace's, for the same reason — standard,
project-neutral helpers, and moving them would invert the importer →
web-trace direction. A HAR binding passes web-trace's coding constants in as
data. Names no source file _format_ (each binding supplies its `decodeFileSet` and
its coding), no HTTP vocabulary (the HAR binding's recognition machinery lives in
`har-importer-core`), and no UI framework. Never imports a `*-importer-core`,
an `importer-core`, a `*-importer-react`, or anything of `slices/http-extraction`.

## Guardrails

- **Decode-at-preview, write-what-you-reviewed.** `decode` yields the actual
  resources the reviewer sees; the import writes the plan's resolution
  (`importer-core`'s `resolvePlan`, `ImportWrite`) — the same objects, each entry's choice
  applied and the edits substituted — with no re-parse. This split is the whole point; do
  not collapse it.
- **A format's decode diagnostic questions answer with counts, never values.**
  A format states its own questions (`DecodeDiagnosticQuestion.Answerable` over
  what its decode still holds) and gives their answers as its file set's
  `answeredDecodeDiagnosticQuestions`; the content questions it never states, since
  `DecodeFunction.make` answers them. A word copied from a file goes
  through `CopiedName` (`decode-diagnostics`), and only from a field whose
  values are the portal's or lab's own vocabulary.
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
- **Batch-scoped keys are namespaced per file set, in Place and nowhere
  else.** A `decodeFileSet` gives file-set-scoped keys unique within _one_ set, because
  that is all it can see, while the import plan reads the file-set records of every
  file set of the batch together, and a file-set record's batch-scoped key is what
  the `RecordKey` of a record with no source record id or source URL, and the reviewer's choices, fall back to. Place builds each batch-scoped key as the prefix
  of the set's first picked file (`FormatDecode.keyPrefix`) before the file-set-scoped
  key (`FormatDecode.batchScopedKey`, in `importer-core`'s `FileSetRecord.fromRecordWithProvisionalId`), which is what makes a
  fixed file-set-scoped key safe. Do not push that obligation down into a
  `decodeFileSet` — one that tries to be unique across its format's file sets
  cannot be, since it is given one set.

## References

- [Pipeline Explanation](../docs/Pipeline%20Explanation.md) — an import's
  nine steps, Decode and Place among them.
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
