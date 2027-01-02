# Adding a File-Format Importer How-To

The end-to-end checklist for adding a new file format the importer can turn into
FHIR resources — a `.csv`, a `.json` export, another imaging archive. For _why_
the slice is layered the way it is, read
[slices/importer/AGENTS.md](../AGENTS.md) first; this doc is the recipe. HAR
(`har-importer-core`, a format with no settings), LifeLabs PDF, and DICOM are
the worked examples throughout.

A format is registered with exactly **two static edits** — its importer entry in
`importer-core`'s closed `formatRegistry`, and its entry in `importer-react`'s
registry on top of it (with its `SettingsPicker`, when it has settings) —
because the slice has no runtime registry. Everything before those edits lives
in a new `*-importer-core` binding (and, for a format with settings, its
`*-importer-react` settings UI) built on `importer-fundamentals`'
`DecodeFunction.make`.

## What you're building

The importer slice is layered as a resource-agnostic
**fundamentals** layer (`importer-fundamentals`), a per-format **binding** (core +
React), a pure **core** (`importer-core`: the registry and the batch machinery),
and a **shell** (`importer-react`). A new format adds the binding and the two
registry entries; it touches neither `importer-fundamentals` nor
`http-extraction`. There is **no per-format review UI**: the shell shows every
format's records on its one import plan page, one choice per record across
files, with each file's notes. A format's whole review surface is what its
`decodeFileSet` returns — sections of records, each under a file-set-scoped key, plus a
note (`FileSetNote`) per thing the reviewer should hear of, each saying the job
it does for them.

| Piece           | Where                                          | Contract                                                     |
| --------------- | ---------------------------------------------- | ------------------------------------------------------------ |
| Decode dialect  | a pure dialect package (below both transports) | the format's document → structural records                   |
| Response kinds  | `slices/http-extraction/*-source/`             | `HttpResponseKind` — recognize + parse (only if HTTP-shaped) |
| Importer        | `*-importer-core/src/<format>-importer.ts`     | one `FileImporter.Type` literal over `DecodeFunction.make`   |
| Settings        | `*-importer-core/src/settings.ts`              | `TSettings` + `defaultSettings` (both `null` if none)        |
| Persistence     | `importer-core`'s Write step                   | one `persistTransactionBundle` — write no sink               |
| Source file     | the `sourceFileFormat` you state               | minted by `importer-core`'s Place step                       |
| Settings picker | `*-importer-react/src/settings-picker.tsx`     | `SettingsPickerProps<TSettings>` (only if it has settings)   |
| Registry entry  | `importer-core/src/formats/registry.ts`        | `FormatSettings` + `formatRegistry`                          |
| Picker entry    | `importer-react/src/registry.ts`               | the same key's `SettingsPicker`                              |

## When a format is _not_ HTTP traffic

HAR is the odd one out: its contents _are_ HTTP traffic, so it recognizes each
archived exchange against `slices/http-extraction`'s response kinds and sections
its output by URL. A format whose contents are a **document** (a CSV, a DICOM
file, a LifeLabs report PDF) does not have HTTP responses. Its decode belongs in
a pure dialect (the way the LifeLabs positioned-text dialect works), and its
sections come from the document's own structure — the LifeLabs binding emits one
section per report, titled by the report's `Lab No` and date of service. The
dialect sits below both an importer binding and (if the same source is ever
reachable over HTTP) an `http-extraction` source package, which is what keeps
the graph acyclic. Do **not** widen HAR's binding to cover it.

## 1. The decode

You write **one file set at a time**. `decodeFileSet(pickedFiles, settings)` takes
the picked files that are decoded together — each a `PickedFile.Type`
(`{ id, fileName, bytes, lastModified }`, the `id` being the slot the batch
read gave it) —
and yields one `DecodedFileSet.Type`: its `pickedFiles` (§1, below), titled
sections (`SectionedList`) of records, each a `DecodedRecord`
`{ fileSetScopedKey, resource, sourceUrl, sourceRecordId }` with its resource **detached**,
notes, each a `FileSetNote` (see **Notes, not silence** below),
`asOfTimes` (see **Every time it is as of** below), and the
answers to the format's own decode diagnostic questions (see **Decode diagnostic
questions** below; `[]` for a format that states none). `sourceUrl` is `Option.none()` unless a source served the
record at a URL that is the only thing naming it (a FHIR server's `Binary`).
It is generic in the picked files `P` it is given and hands back those same
picks, as given: the read gives each its content hash (`PickedFile.WithContentHash`)
before the decode, and Place mints each one's source file under it.

```ts
const decodeMyFormat = <P extends PickedFile.Type>(
  pickedFiles: Arr.NonEmptyReadonlyArray<P>,
  settings: MySettings
): Effect.Effect<DecodedFileSet.Type<P>, ParseResult.ParseError> => …
// { pickedFiles: pickedFiles.map(DecodedFileSet.unidentified), sectionedList, notes, asOfTimes, answeredDecodeDiagnosticQuestions }
// each section:
//   Section.make(
//     title,
//     resources.map((resource): DecodedRecord.Type => ({
//       fileSetScopedKey,
//       resource,
//       sourceUrl: Option.none(),
//       sourceRecordId,
//     }))
//   )
```

Write each resource detached (`fhir-r4`'s `FhirResourceWithoutId`): no
`id`, its own identifier first (`identifier[0]`), and
linked to your other resources by logical reference by that identifier
(`LogicalReference.makeEncodedReference`). Key a record by a real identifier
the file prints, in that identifier's own system (LifeLabs keys a report by
its `Lab No`, a Patient by its health card number,
decoded with `fhir-ca-infoway`'s `HealthCardIdentifier.FromPrinted` rather
than in a system of your own, so a number that is not its province's shape
fails the decode); where the
file prints none for a record that must be referenced, use a Wildflower-minted
system with a readable value made of what it does print (LifeLabs' result rows
and providers), never a digest (DICOM keys a Patient by its Patient ID under its
issuer). A record nothing references may have no identifier.

State each record's `sourceRecordId` (`DecodedRecord.Type`): the id the
source itself keeps the record under, when it has one (a report's `Lab No`, a
pharmacy's prescription id, a hospital's patient number under the URI its
files name the issuer by). Two files with the same one hold the same record,
read twice, and the import plan joins them with nobody asked, so leave it
`None` for a number or a name that says who a person is rather than which
record this is (a health card number, a Patient ID with no issuer, a printed
name and birth date): the plan asks whether such people are one. Write no
identifier from a name and birth date either: matching takes a shared
identifier as certain, so one would link a namesake born the same day with
nobody asked, where matching by name finds them probable and asks. A Patient
several of a set's records name by an identifier another patient of the set
shares is named by its file-set-scoped key as well
(`DecodedRecord.literalTo`), so each record is on the right one.
Decode each wire with `Schema.decodeUnknown(withForbiddenId(<Type>.Schema))`, which
fails a wire that carries an `id`. A section carries no source base URL or
system: everything Place needs is on the records. A record's
`fileSetScopedKey` is your stable name for it within the set: it only has to be unique
within the set, and Place builds the record's batch-scoped key from it;
for a format with settings it must be stable across a settings re-decode. Place
designates every record by the reference it will be written under
(`FileSetRecord.fromRecordWithProvisionalId`), and makes every `wf-` id; the decode
makes neither.

A format whose files stand alone reads `pickedFiles[0]` and says nothing more:
each picked file is its own set by default, in the order the files were picked.
A format whose files must be read **together** — a multi-part archive, a
manifest naming its siblings, a DICOM study — states a `groupBy` instead (see
§5).

`DecodeFunction.make` lifts that into the format's `decode(files, settings)`
the shell runs across the picks the format claimed. That lifted decode:

- keeps a set that fails apart, as an `unreadableFileSets` entry: its picked
  files and the `ParseError`;
- returns each set apart, as your `decodeFileSet` returned it.

`importer-core`'s Place step (`fileSetsOf`, which `readPickedFiles` runs
over every format's `decode`) then, per set:

- mints a source file for **every** picked file, its `masterIdentifier` what
  the picked file identified itself as (§1);
- places the set's records (`DecodedFileSet.recordsWithProvisionalIdsOf`): a record
  with a source record id is placed under the `wf-` id that id derives and
  any other under a random id, so every record has its id before the hooks below run. No
  reference is resolved here: the import plan lands every reference where
  the record it names is written or linked;
- lets the format link each source file to the set's records
  (`linkSourceFile`, §4) and each record to the source files it was read from
  (`linkToSourceFiles`, §4), and leads the set's file-set records with its source
  files;
- stamps every extracted resource's `meta.source` with the set's representative
  source file — the one with the lexicographically smallest id, which is a content
  hash, so the stamp is the same however the files were picked;
- gives each record its file-set record (`FileSetRecord.fromRecordWithProvisionalId`), its
  batch-scoped key the set's first picked file's prefix
  (`FormatDecode.keyPrefix`) before its file-set-scoped key
  (`FormatDecode.batchScopedKey`), so two sets cannot collide on a key
  (see the obligations below);
- reads a set as unreadable when its source files cannot be built or
  `linkToSourceFiles` fails (`FileImporter.SourceFileNotFound`), leaving the
  other sets in the plan.

Every set comes out as a `FileSet`, read or unreadable, holding the settings
it was read under; a set the decode rejected is an unreadable one too.

The decode and Place **never fail**, require **nothing but what your
`decodeFileSet` requires**, and write nothing — so reading a batch can never
reach the write client by construction, and one bad file in a batch of five
leaves the other four in the plan. The whole opt-in seam rests on this.

A format that needs a platform library to read its bytes keeps its binding
pure by requiring that library as an Effect service rather than importing it.
LifeLabs' `decodeFileSet` requires `positioned-text`'s
`PositionedTextExtractor`, so its importer is a
`FileImporter.Type<LifeLabsPdfSettings, 'lifelabs-pdf', PositionedTextExtractor>`.
The requirement surfaces at `importer-core`'s `readPickedFiles` as part of
`DecodeRequirements`, and `importer-react` provides the adapter's layer
(`positioned-text-web`'s `positionedTextExtractorPdfjs`) where it runs the read.
A new service of this kind is one more `Effect.provide` there. Tests provide a
fake layer built from hand-written fixtures.

A format whose records name the stored file they were read from (DICOM's
`ImagingStudy` `gridfsFileId` extension) does not name it at decode: a decode
never sees a source file. Its `decodeFileSet` instead says what each picked
file's own content identifies it as: beside its sections it returns
`pickedFiles`, each picked file it was handed paired with a FHIR `Identifier`
as `identifiedAs` (`DecodedFileSet.PickedFileIdentity`; DICOM: the SOP Instance
UID as `urn:oid:<uid>` under `urn:ietf:rfc:3986`). Place writes that
onto the file's source file as `masterIdentifier`, and the format's
`linkToSourceFiles` (§4) matches each record to a source file by it. A format
whose files name nothing returns `pickedFiles.map(DecodedFileSet.unidentified)`,
each picked file identifying as nothing.

Five obligations:

- **Stable file-set-scoped keys.** A record's `fileSetScopedKey` becomes its batch-scoped key when
  it is placed (`FileSetRecord`'s `batchScopedKey`), so it must be unique within one
  decode of a set (HAR uses `<response id>:<index>`). For a format with
  settings it must also be stable across settings changes where the
  underlying resource is unchanged (DICOM names it by the resource's role),
  because the reviewer's choice in the entry of a record with no source record id is kept under
  it and must survive a settings re-decode. Name records **within one
  set** and do not try to make them unique across the format's other sets
  yourself — Place prefixes each set's file-set-scoped keys with its first picked file
  (`FormatDecode.keyPrefix`), which is what makes a
  fixed file-set-scoped key like `patient` safe when the reviewer picked eight images
  at once.
- **Sections are the order.** Pick a sectioning that means something: HAR
  sections by URL, LifeLabs by report. A set's records come into the plan in
  section order.
- **Every time it is as of.** `asOfTimes` lists every time your files state
  that part of what they hold is as of (HAR: when each response began;
  LifeLabs: each report's "Reported on"; DICOM: each file's study date and
  time), as instants, and is empty when they state none. Leave out one you cannot read,
  and do not choose between them: when two file sets hold one record, the
  import takes it from the set whose latest time is newest. A set that gives
  none is dated by its picked files' own modified times
  (`DecodedFileSet.asOf`).
- **Notes, not silence.** Anything the decode dropped (a response no kind
  matched, a body the archive never captured, a duplicate) becomes one note,
  so the reviewer's opt-in stays informed. A note is a `FileSetNote.Type`
  (`importer-fundamentals/src/file-set-note.ts`): its `text`, the whole
  sentence the reviewer reads, and its job, which alone decides where the
  plan page says it. Only the format knows what is normal for its files, so
  it picks the job with the constructor it writes the note with:
  - `FileSetNote.actionRequired` when the import writes something wrong
    unless the reviewer acts (DICOM's two file sets keying one study under
    different patients). The page says it as a warning above the write bar,
    once for every file set carrying an equal note, so put whatever tells
    two such cases apart (the study's UID) in the text.
  - `FileSetNote.attentionNeeded` when the reviewer would want to know it
    happened: a record they may have expected is not in the plan, or the
    decode chose between values, or keyed one less precisely than the file
    states. The page says it as a line in the file set's section.
  - `FileSetNote.routine` for how the decode ran (a response no importer
    reads, a duplicate, which instance a file is). The page folds it at the
    end of the file set's section.
- **Every patient and provider names its identity.** The import plan
  decides which of the server's records each person and provider a batch
  names is; it can only match what a resource identifies. A `subject`, `requester` or `performer`
  carries a literal to a `Patient` or `Practitioner` the same decode emits, or
  is a logical reference: `type` stated, and an `identifier` with both
  `system` and `value`. A provider known only by a printed name is `fhir-r4`'s
  `Practitioner.tryReferenceFromName(<system>, <name>)` (or its
  `tryReferenceWireFromName`), `<system>` the format's own practitioner-name
  system, the name identifier beside
  the `display`, as the Shoppers and Rexall prescribers, LifeLabs' providers
  and DICOM's referring physician are. The format emits no Practitioner for
  such a name: Place adds one implied record per name across the set
  (`DecodedFileSet.recordsWithProvisionalIdsOf`), named by the display. A `display`-only
  reference, or an identifier-only one that states no type, names no record.
  See the
  [Source Identity Explanation](../../fhir/fhir-r4/docs/Source%20Identity%20Explanation.md#the-import-plan).

### Decode diagnostic questions

A decode written against sample files depends on things no format
promises: a date is written one way, two feeds agree, a status word is one
it knows. State each as a `DecodeDiagnosticQuestion`
(`slices/file-formats/decode-diagnostics`) in the format's own package, in a
file of its own, and give their answers as the file set's
`answeredDecodeDiagnosticQuestions`:

- **Answer from what still holds the fact.** A question is an
  `Answerable<Read>`, and the format chooses `Read`: a response body before
  its schema drops what it does not read (`unreadFieldsOf(schema, json)`
  answers "which fields does the schema not read?"), a lab report's text,
  the resources before two feeds merge. DICOM asks its questions of a
  study's parsed headers, which the synthesis drops, and the settings it
  decodes under (`dicom-importer-core`'s `dicom-decode-diagnostics.ts`). Answer each with
  `DecodeDiagnosticQuestion.ask(question, read)` inside `decodeFileSet`.
- **An HTTP source states its questions where it reads.** A response kind's
  `bodyQuestions` are answered from one body as parsed JSON, and a
  `SourceDescriptor`'s `questions` from each response it claimed, its
  request beside its resources, before its merge (`ResponseResources`,
  `http-extraction-fundamentals`); the HAR
  binding asks both, beside its own questions about the archive
  (`har-importer-core`'s `archive-decode-diagnostics.ts`).
- **Counts under words, never values.** Count with `countYesOrNo` or
  `countByWord`. A word is the question's own, or a status or flag word
  copied from the file through `CopiedName.statusWordOf`, and only from a
  field whose values are the portal's or lab's own vocabulary: the bound
  cannot tell a one-word name from a status word. The answers reach a
  report anyone may read.
- **An expectation only for what the decode is built for.** `expecting.only`
  names the words the decode expects, and `reviewerNote` the sentence the
  reviewer reads where the answer counts under another; the page says it as
  an `AttentionNeeded` line in the file set's section. A shortcut the decode
  is known to take has no expectation: its count is for a developer.
- **Not the content questions.** `DecodeFunction.make` answers the questions
  about any decode's finished resources (`ContentDecodeDiagnostics`) and appends
  them; a format writes none of them.

## 2. The settings

`TSettings` is the format's per-file-set knobs, and `importer-core`'s
`FormatSettings` names it by tag; every file set of the format is first read
under `defaultSettings`. Settings are **pre-decode input**, and each file set
holds its own: the shell mounts the format's `SettingsPicker` in each file
set's Settings on the import plan page, and a change re-runs `decode` on that
file set's own picked files from their retained bytes, keeping the reviewer's
choices (`carryChoicesOver`). A file set a setting makes unreadable (a LifeLabs
report whose health card is read as another province's) stays on the page,
with its Settings, so the reviewer can put it right.
Anything the user should be able to change about _how_ a file decodes is a
setting — the LifeLabs report time zone and health card province, and DICOM's
equipment time zone, live here. A time-zone setting is an `effect`
`DateTime.TimeZone.Named`, so it only ever holds a zone the runtime
resolves; its picker is `react-tundraish`'s
`TimeZoneField`, which reports only a zone the runtime makes of the typed
name, a short wait after the last keystroke, so a half-typed zone never re-runs
`decode`. There is
no post-decode review state besides the plan's one choice per record.

A format with nothing to set (HAR) has `null` settings: its `TSettings` and
`defaultSettings` are `null`, its `decodeFileSet` ignores the argument, it
has no `*-importer-react` package, and the shell renders no settings form for
it, so it is never re-decoded.

## 3. Persistence — nothing to write

There is no `persist` field. Every FHIR-targeting importer writes through
`importer-core`'s Write step, one `persistTransactionBundle` (`fhir-r4/clients`), so a binding
brings no write sink and names no write client — `FileImporter`'s `R` is only
what its decode requires to read its bytes (§1). The resolved import plan's
write (`importer-core`'s `ImportWrite`) holds every record of every
format once, and the Writing machine sends it as one `POST /` transaction bundle when
the reviewer presses Import. The write adds nothing to any resource: the
`meta.source` links are already there, set by Place.

## 4. The source file

A source file is the picked file itself, stored as a FHIR `DocumentReference` with
the bytes verbatim. It is **the format's**, not the shell's — but a binding does
not write the encoding. You state one **`sourceFileFormat`** — a
`PickedFile.FormatValue`: a `coding` (`{ system, code }`), a `contentType`, a
`descriptionPrefix` (conventionally `` `${display.title}: ` ``), and optionally
a `securityLabel` — on the importer, and Place mints under it.
Everything else is `PickedFile`'s, read under those constants:

| What you need                           | How to get it                                         |
| --------------------------------------- | ----------------------------------------------------- |
| the `system\|code` search token         | `PickedFile.categoryToken(sourceFileFormat)`          |
| the disjoint predicate for a server row | `PickedFile.isSourceFile(sourceFileFormat)(resource)` |
| the name-and-bytes reader               | `Schema.decode(PickedFile.FromDocumentReference)`     |

That schema requires the `PickedFile.Format` service. Place
provides it internally from your importer's `sourceFileFormat`, so nothing
your binding exports carries the requirement; a reader above the binding — the
shell's server source-file list, or your binding's own test — provides it from
the importer's own constants:

```ts
Schema.decode(PickedFile.FromDocumentReference)(resource).pipe(
  Effect.provideService(PickedFile.Format, myImporter.sourceFileFormat)
)
```

Encoding a pick **mints**: the id is the bytes' SHA-256 and the file name
through `fhir-r4/identity`'s `localResourceId`, namespaced by the coding system,
so re-importing the same file under the same name upserts rather than piling up
duplicates — and a file re-picked off the server mints exactly the source file it
came from, which the import plan finds stored under its own id and suggests
merging into, the same as existing. The source file carries **no instant**: what it states is
what the file _is_, and when it reached the server is the server's own
`meta.lastUpdated`. The encode ignores the value's own `id`, and reading an
source file back yields the stored one, so decode-then-encode is the identity on it.

State **`linkSourceFile`** on the importer when the format's source files should
point at what was read out of them. Place calls it once for each
picked file, with that file's source-file `DocumentReference` as built and
the resource of every record of the set, under the id it is written under,
in the set's sections (a `SectionedList.Type<FhirResourceWithId>`), and
stores the `DocumentReference` it returns. It reads the links off the
records already produced rather than parsing the files a second time:

```ts
const linkToPatientAndStudy = (
  sourceFile: PickedFile.SourceFile,
  studyResources: SectionedList.Type<FhirResourceWithId>
): PickedFile.SourceFile => ({
  ...sourceFile,
  subject: patientReferenceOf(studyResources),
  context: { ...(sourceFile.context ?? emptyContext), related: relatedOf(studyResources) },
})
```

**Do not change the `id`.** It is a hash of the file's bytes and name, which is
what makes importing the same file again update the one server record instead of
adding a second; the plan and every record's `meta.source` use whatever
id you return. The default is the source file as built — no `subject`, no `related` —
which keeps an engineering artifact out of `Patient/$everything`; DICOM opts in
because its header names the patient, and its `related` is what tells a reader
of the server list which study a source file was read into. The source file
is a record of the import plan like any other. The reviewer can choose not to
add it, in which case it is simply not written — and the extracted resources
keep their `meta.source`, because the import stamped them and nothing
downstream rewrites them.

State **`linkToSourceFiles`** on the importer when a record should name the
file it was read from. Place calls it once for each record of a
set, after `linkSourceFile` has run, with the record and each picked file of
the set beside its source file (`FileImporter.PickedSourceFile`), and stores
the record its effect returns. It finds a record's file by the source file's
`masterIdentifier` (§1), reading only FHIR. DICOM's `addGridfsFileIds` sets
each `ImagingStudy` instance's `gridfsFileId` to the id of the source file
whose `masterIdentifier` is the instance's SOP Instance UID, so the OHIF viewer
can fetch the instance's image. A record that names a file no source file of
the set identifies as fails with `FileImporter.SourceFileNotFound`, which
reads that set as unreadable. Left out, every record is stored as it is.

## 5. Assemble the importer

```ts
const display = { title: '…', pluralTitle: '…', description: '…' }

const sourceFileFormat = {
  coding: { system: MY_SYSTEM, code: MY_SOURCE_FILE_CODE },
  contentType: 'application/x-my-format',
  descriptionPrefix: `${display.title}: `,
  // optional:
  securityLabel: [{ system: MY_REDACTION_SYSTEM, code: 'raw' }],
}

const format = 'my-format'

const myImporter: FileImporter.Type<MySettings, typeof format> = {
  format,
  display,
  detect: (bytes, fileName) => fileName.toLowerCase().endsWith('.myfmt') || myMagic(bytes),
  defaultSettings: defaultMySettings,
  sourceFileFormat,
  // only when your source files link to what was read out of them:
  linkSourceFile: linkMySourceFile,
  // only when a record names the file it was read from:
  linkToSourceFiles: linkMyRecordToSourceFiles,
  decode: DecodeFunction.make({
    format,
    decodeFileSet: decodeMyFormat,
    // only when your files are read together:
    groupBy: myGroupKey,
  }),
}
```

The importer is a **literal**, not a constructor call: every field is either a
constant you state or a function you already have. `sourceFileFormat` is spelled
once, on the importer, where both Place's mint and a reader of the
server list read it, so the two cannot disagree.

**A format whose files are read together states a `groupBy`.** It is called per
picked file and returns the key that file shares with its set-mates, or a `Left`
when the file states none — which reports it as its own `unreadableFiles` row,
in the order the files were picked, in no file set. Sets come out in
the order the picked files that opened them arrived. Nothing else changes — the
failure folding is the constructor's, and the key namespacing, the mint, the
source file section and the `meta.source` stamp Place's, either way.

`dicom-importer-core` is the worked example. What decodes together there is a
**study**: the files of one `StudyInstanceUID` (and patient) make up one
`ImagingStudy` whose counts, modality set and earliest `started` no single file
states. Its `studyGroupKey` parses the header and returns `studyKey(header)`.
Parsing there and again in `decodeStudy` is deliberate: there is no parsed-value
passthrough, and the second parse buys a constructor with one less concept in
it. Nothing about the set depends on the order it was picked in — the
representative whose source file stamps `meta.source` is the picked file with the
smallest source file id, and a source file id is a content hash. `meta.source` holds
one reference, so a set spanning files keeps per-file provenance some other way:
DICOM's `linkToSourceFiles` sets on each `ImagingStudy.instance` its own
source file's id (`gridfsFileId`).

Do not smuggle cross-file state through `settings`: `groupBy` is where "these
files belong together" is said, and it takes no settings, so a file set read
again under other settings groups as it did.

**A note about several file sets is not your decode's.** A decode sees one
file set; a note that only the batch's file sets together can earn (DICOM's,
that two file sets state one study) is the optional `notesAcrossFileSets`:
given one file set's records' resources and those of the batch's other read
file sets of the format, it gives the notes that file set earns.
`importer-core`'s `notesOf` asks it each time a file set's notes are read, so
a file set read again cannot leave another's stale.

The result is a plain record, not a class instance — which is what lets
`importer-react`'s registry extend it with a `SettingsPicker` by spreading it,
with nothing on a prototype to lose.

`detect` is the routing decision at the picker: the shell tries every registered
format's `detect` on the picked bytes, and the first match wins
(`FormatDetector.claiming` in `importer-fundamentals`, `claimPicks` in
`importer-core`). Keep it syntactic — an extension or a magic-bytes sniff — so
the full parse still runs only in `decodeFileSet`. Your `format` and `detect`
together are all `FormatDetector.Type` asks for, which is how the picker sniffs
a file without naming your settings type.

## 6. Register

**The importer half, in `importer-core`.** Add the binding package as a
dependency of `importer-core`, run `vp install`, and extend two constructs —
both mapped or exhaustive types over `FormatKind`, so a format missed in
either **fails to compile**:

1. **`FormatSettings`** (`registry.ts`) — the type-level map from format to
   settings type.
2. **`formatRegistry`** (`registry.ts`) — the literal registry of importers.

`RequestedSettings.empty` (`domain/batch/requested-settings.ts`) is spelled per
format too, and fails to compile until the new format has its entry.

`formatKinds` does **not** need an entry — it is derived from `formatRegistry`.

```ts
type FormatSettings = {
  har: null
  'lifelabs-pdf': LifeLabsPdfSettings
  dicom: DicomSettings
  'my-format': MySettings
}

const formatRegistry = {
  har: harImporter,
  'lifelabs-pdf': lifeLabsPdfImporter,
  dicom: dicomImporter,
  'my-format': myImporter,
} satisfies { readonly [K in FormatKind]: FileImporter.Type<FormatSettings[K], K, unknown> }
```

**The UI half, in `importer-react/src/registry.ts`.** For a format with
settings, add the `*-importer-react` package as a dependency of
`importer-react`, run `vp install`, and add its settings picker and the
line that says what its settings are, worded in `plan/wording/plan-text.ts`, which
the import plan page shows beside a file set's Settings:

```ts
const formatRegistry: { readonly [K in FormatKind]: FormatWithComponents<K> } = {
  …,
  'my-format': withComponents(coreRegistry['my-format'], {
        SettingsPicker: MySettingsPicker,
    settingsLineOf: mySettingsLine,
  }),
}
```

A format with no settings takes its core importer as it is
(`har: coreRegistry.har`). The settings slot is conditional on the format's
`FormatSettings` entry: forbidden where it is `null`, required and typed
against it everywhere else, so a format with settings that is missing its
settings picker or its line **fails to compile** rather than at runtime. The read and write
halves need no new branch: `importer-core` dispatches generically
(`<K extends FormatKind>` keeps `registry[format]` and a file set's settings correlated),
and the confirm is format-blind.

## 7. Tests per layer

Changes must include tests (see [AGENTS.md](../../../AGENTS.md) and the
`/javascript-testing-expert` command). Cover each layer where it lives:

- **Decode** — a fixture file decodes to the expected sections and notes; for
  a format with settings, file-set-scoped keys are stable across a settings change. Pin the
  source file contract too: a pick's source file leads its set's file-set records,
  `meta.source` on every extracted resource, the minted id is the same for the
  same bytes and name, and malformed bytes yield an `unreadableFileSets` entry
  (an `unreadableFiles` entry for a `groupBy` `Left`) rather than a failed Effect. A format with a `groupBy` also pins the grouping
  itself: which picks share a key, which are `Left`, and that the resources are
  identical whatever order the files were picked in.
- **Settings picker** (a format with settings) — a change reports the next
  settings value verbatim.
- **Shell** — the end-to-end flow: zero writes to reach the import plan, the
  Import (the source file and the resources in one bundle, `meta.source` on
  every write), and a partial result. The existing `importer-screen.test.tsx` is the
  pattern.
- **Import golden pin** — `synthetic-data-core-js`'s
  `src/import-golden/import-golden.test.ts` imports a fixed file of every source
  kind, and one batch of several, headless through `importer-core`'s
  `importWithSuggestions` onto an empty server, every suggestion taken, and
  compares the result byte for byte with its golden under
  `src/import-golden/__golden__/`: every resource the transaction writes, as
  JSON, the plan's resolved records, one per entry, with their
  batch-scoped keys, suggestion reasons and labels, the decode notes,
  and the id each written source file mints when it is picked again. Add a case
  for a new format. A golden that changes is a change to what an import
  writes, so a refactor's diff carries none; when a change is meant to alter
  the output, regenerate with `vp test -u` in that package and review the
  golden diff with the rest.

## 8. Verify

```bash
vp run ready   # fmt + lint + lint:deps + lint:comments + lint:docs + pack + test:all
```

`vp run ready` is the pre-PR gate. No Rust is touched, so `./scripts/checks/rust.sh`
is a no-op here.

## See also

- [slices/importer AGENTS.md](../AGENTS.md) — package roles, guardrails, and the
  pick-plan-import pipeline.
- [importer-fundamentals AGENTS.md](../importer-fundamentals/AGENTS.md) — the
  `FileImporter` contract and the source-file seam.
- [importer-core AGENTS.md](../../../slices/importer/importer-core/AGENTS.md) — the closed registry and
  the batch machinery the two registry edits feed.
- [har-importer-core AGENTS.md](../har-importer-core/AGENTS.md) — the worked HAR
  binding this recipe generalizes.
- [lifelabs-pdf-importer-core AGENTS.md](../lifelabs-pdf-importer-core/AGENTS.md)
  — the worked document-format binding.
- [dicom-importer-core AGENTS.md](../dicom-importer-core/AGENTS.md) — the worked
  binding that states a `groupBy`, links its source files, and reads each source file's
  id in the decode.
- [Documentation Reference](../../../docs/Documentation/Reference.md) — the
  four-kinds naming this doc follows.
