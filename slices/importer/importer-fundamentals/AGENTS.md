# AGENTS.md — slices/importer/importer-fundamentals

The **format-agnostic upstream** of the importer slice: the
contract every file-format binding implements, a file set's records under
local keys and their placing into rows under per-set review keys, the import
plan that matches each record's copies against the device's records and
suggests and resolves a choice for each, and the structural failure record the
sinks report against. It is the
layer a concrete binding (`har-importer-core`, `lifelabs-pdf-importer-core`)
sits on top of.

No DOM, no `fs`, no React: pure data and transitions the shell drives.

## Shape

- `src/file-importer.ts` — **`FileImporter.Type<TSettings, TFormat>`**, "a
  file-format importer" as one first-class value a closed registry lists:
  `format`, `display`, `detect`, `defaultSettings`, the format's `decode`,
  `sourceFileFormat` (the format's `PickedFile.FormatValue` — its `coding` /
  `contentType` / `securityLabel` / `descriptionPrefix`, the last spelled by
  the binding, conventionally `` `${display.title}: ` ``), and the optional
  `linkSourceFile` and `linkToSourceFiles` hooks. **An interface and nothing
  else**: a binding writes the value as a **literal**, because every
  field is either a constant it states or a function it already has, and
  `decode` comes from `DecodeFunction.make`. A `FileImporter` is a **plain
  record, not a class instance**: an adapter layer extends one by spreading it
  (which is how `importer-react`'s registry attaches a format's
  `SettingsPicker`), and a spread is only total when there is no prototype to
  lose. The **write direction is not a field**: minting the source file a
  picked file is stored as is something only `importer-core`'s import stage does, through
  `PickedFile`'s own codec, under the importer's `sourceFileFormat`. What a
  reader of the server's source-file list needs — `PickedFile.categoryToken`,
  `PickedFile.isSourceFile`, `PickedFile.FromDocumentReference` — it gets by
  applying those to the same `sourceFileFormat`, which is why that value is
  spelled **once** per binding. Two optional hooks sit beside it, both run by
  the import stage, one each way between a set's source files and its
  records. **`linkSourceFile(sourceFile, adopted)`** makes a source file name
  the records read out of it: it runs once per picked file of a set, with that
  file's source file, as minted, and the set's records, adopted, and returns
  the source file to list and stamp with (its `id` must not change; left out,
  the source file is stored exactly as minted). **`linkToSourceFiles(resource,
  sourceFiles)`** makes a record name the source files it was read from: an
  effect run over every adopted record of the set once its source files are
  linked, with each **`PickedSourceFile`** (`{ pickedFile, sourceFile }`) of
  the set, and returning the record to write (left out, every record is kept
  as it is). A record matches a source file by the source file's
  `masterIdentifier`, what its picked file identified itself as
  (`DecodedFileSet.PickedFileIdentity`), since the decode that built the
  record never saw a source file; DICOM sets each `ImagingStudy` instance's
  `gridfsFileId` there. A record naming a file no source file of the set
  identifies as fails with **`SourceFileNotFound`**, which the import stage
  reports as an unreadable row per picked file of the set. An
  `UnreadableFile`'s `error` is that or a decode's `ParseError`.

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
  apart, and its **`UnreadableFile`** rows), **`makeUnreadableFile`** (the
  row one pick is reported as), **`titleOf`** (the title a format's picks are
  reported under), and the identity derivations every id and review key is
  built from.
  They all read a picked file's **`id`** — minted once, over the whole batch in
  pick order, by `importer-core`'s `claimPicks`, so two picks of the same name
  (two `report.pdf`s out of two folders) stay distinct and a settings re-decode
  yields the same ids. **`makeId`** names one format's picks, **`makeFileId`**
  one pick among them, and **`keyPrefix`** is the namespace every review key of
  one file set carries: the import stage builds each row's review key as the
  prefix of the set's first picked file before the record's local key, which
  is what keeps a fixed local key like DICOM's `patient`, or HAR's per-archive
  `har-entry-<index>`, from colliding across the file sets one format claimed.
  **`sourceFileKey`** is the review key of a picked file's source file
  (`ImportedCopy.fromSourceFile`), its own prefix before `source-file/<name>`.
- `src/sectioned-list.ts` — the **`SectionedList`** namespace: the
  container a binding's decode carries a file set's records in, through the
  import stage's placing, linking and stamping. **`Type<E>`** is
  `{ sections }`, each a `Section.Type<E>`. **`map`** and
  **`forEach`** (the `Effect` traversal) work row by row;
  **`rows`** flattens; **`groupBy`** sections rows by title in the order each
  first appears; **`make`**, **`empty`** and **`append`** build. Section order
  is meaning (a set's records in section order, its implied records last), so
  every function keeps the order of sections and of the rows in each.
- `src/section.ts` — the **`Section`** namespace: **`Type<E>`**, one titled
  group of rows `{ title, rows }`, and **`make(title, rows)`**.
- `src/file-set-record.ts` — the **`FileSetRecord`** namespace: **`Type`**,
  one record of a file set `{ localKey, resource, sourceUrl }`, read from the
  set or implied by it, not yet given an id. `resource` is the record **detached**
  (`fhir-r4-adoption`'s `DetachedResource`: no id, keyed by its first
  identifier, naming every other record of the set by a logical reference).
  `localKey` is the decoder's stable name for the record within its set: it
  only has to be unique within the set and stable across a settings
  re-decode, and its one job is to become the record's review key, which the
  import stage builds from it (`DecodedFileSet.placedRowsOf`; `adopt` too,
  for a set read on its own). `sourceUrl` is the
  URL a source served the record at, for a record nothing else names: a
  FHIR server's `Binary`, at the server's URL for it, which a reference or an
  `Attachment.url` naming it is detached to; `None` for every other record.
- `src/review-row.ts` — the **`ReviewRow`** namespace: **`Type`**, one record
  of a file set as the import stage addresses, titles and places it,
  `{ reviewKey, title, isImplied, resource }`: the `reviewKey` its copy is
  keyed by in the import plan (`ImportedCopy`), the `title` the plan shows it
  under, `isImplied` (the import built the record from a reference to a
  record no file of its set holds; a set's source file is not implied), and
  the record, with an id to be written under.
- `src/adopted-file-set.ts` — the **`AdoptedFileSet`** namespace, type-only:
  **`Type`**, one file set's records under the ids they are written under,
  what `DecodedFileSet.adopt` returns and what the import stage
  (`importer-core`'s `linkAndStamp`) hands a format's `linkSourceFile`: its
  **`sectionedList`**, a `SectionedList.Type` of `ReviewRow` (or of any row
  that is one, such as a `DecodedFileSet.PlacedRow`, the type parameter
  defaulting to `ReviewRow`), beside its `notes`.
- `src/decoded-file-set.ts` — the **`DecodedFileSet`** namespace: one file
  set as its format decoded it. **`Type`** is exactly what a format's
  `decodeFileSet` returns: its `pickedFiles` (read together, in the order
  they were picked, never empty), its **`sectionedList`**, a
  `SectionedList.Type` of `FileSetRecord`, and its `notes`.
  Each picked file is a **`PickedFileIdentity`**: the file beside
  `identifiedAs`, the FHIR `Identifier` its own content names it by (DICOM's
  SOP Instance UID as `urn:oid:`), or `None` for a format whose files do not
  name themselves; the import stage writes it onto the file's source file as
  `masterIdentifier`. **`unidentified(pickedFile)`** is a picked file
  identifying as nothing, which HAR and LifeLabs give for each of theirs. A
  decoder builds one section per report, study or response URL and writes or
  detaches its own records, so a section carries no source base URL or
  system. A set's source files are minted by the import stage, never
  decoded. **`writtenReferenceTitle(plan, reviewKey)`** is every decoded
  record's review title, read off its `ResourcePlan`: for a `Derived` plan
  the literal reference the import stage writes it under, `<Type>/<id>`, or
  `<Type> (<reviewKey>)` for a `Minted` one, whose id changes on every
  re-decode; `adopt` titles each row with it, so no decoder titles its
  records.
  **`adopt(decoded, keyPrefix, mintId?)`** makes a file set's records the
  device's own: given the set's `sectionedList` and
  `notes` and the prefix every review key of the set starts with, an Effect
  of an `AdoptedFileSet` failing with the `ParseError` an implied record's
  schema rejects it with. It first places the set's records
  (**`placedRecordsOf(sectionedList, mintId)`**, each a **`PlacedRecord`**
  `{ record, plan, isImplied }`, the step the import plan reads a set's
  records through too). Placing plans every record (`planRecords`:
  `ResourcePlan.make`, none implied). It implies
  the records the set's references name and no record of the set is
  (`impliedSectionOf`, a pipeline over the placed records' references,
  `ResourceReferences.collect`: each logical reference,
  `LogicalReference.tryFromReference`, that has a `display` and whose target
  no record of the set holds by any identifier, `ReferencePlan.holds`,
  implies one record per distinct logical reference, built by
  `ImpliedRecord.tryFromLogicalReference` from the first reference to name
  it, under the local key `ImpliedRecord.localKeyOf` gives, planned by
  `ResourcePlan.derived` from the reference's own identifier, and implied),
  in a section of their own titled `Implied records`, the last of the set's
  sections, added only when the set implies a record. It builds the set's
  `fhir-r4-adoption` `ReferencePlan` from the `Derived` plans
  (`referencePlanOf`; one entry for each qualified identifier of a keyed
  record, its key and every other, each resolving to its plan's literal
  reference: the one place that decides which identifiers resolve; a keyless
  record's identifiers stay out) and from the `Minted` plans of records with a
  `sourceUrl` (`sourceUrlEntryOf`; one source URL entry each, resolving to
  its plan's literal reference; a keyed record is named by its identifiers
  alone), and puts it in force
  (`Effect.provideService` of `ReferencePlan.InForce`, so every adoption step
  reads it from the environment and none takes it as a parameter), then runs
  `fhir-r4-adoption`'s `adopt` over each record with its plan's `id`
  (`adoptRecords`, over `SectionedList.forEach`), each in its `ReviewRow`
  (`rowOf`: keyed by `keyPrefix` before the record's local key, titled by
  `writtenReferenceTitle`, keeping whether it is implied). So a keyed record lands on the id its key derives, a keyless one
  on an id `mintId` mints (a random UUID unless a test injects one), in
  record order, and a logical reference resolves when
  the set holds a keyed record it names by any of that record's identifiers,
  whichever section holds it, as a FHIR server resolves a conditional
  reference against a transaction bundle; one naming a record the set does
  not hold, a keyless one, or an identifier two records of the set share
  (`ReferencePlan`'s ambiguous case; a record listing one identifier twice
  is no clash), stays logical. A literal reference or
  an `Attachment.url` that spells a keyless record's source URL resolves to
  that record, as a FHIR server resolves a transaction bundle's reference to
  an entry by its `fullUrl`; one spelling none keeps its literal, the
  source's absolute URL for its target. Since the set holds every record it
  implies, a provider a source names only by a printed name, or a Rexall prescriber carebook names as
  `Practitioner/<id>` and never serves, is a row of its own, and every
  reference to it resolves to it. The last step of placing, with the
  reference plan over every record in force (`fileDispenses`), files each
  `MedicationDispense` with no `subject` (`takeSubjectFromPrescription`): it
  takes its authorizing prescriptions' `subject`, as they spell it, when
  they agree: every
  `authorizingPrescription` resolving (`ReferencePlan.literalReferenceIfResolved`)
  to a keyed `MedicationRequest` of the set has a copy whose `subject` names a
  Patient of the set (copies naming none are skipped), and every copy that
  names one names the same Patient; otherwise it is left with no `subject`.
  A dispense that has a `subject` keeps it, whatever it names: it is the
  source's own statement of who received the fill. It is how a source that
  knows who a prescription is for, but not who a fill was for, files the
  fill. The LifeLabs synthetic-data generator (`synthetic-data-lifelabs`)
  and the format decode tests adopt through it.
  **`placedRowsOf(placed, keyPrefix)`** is each placed record in the same
  row, a **`PlacedRow`** (the `ReviewRow` beside its `PlacedRecord`), under
  the id its plan decided with its references as decoded: no reference is
  resolved. It is what the import plan's copies are linked and stamped
  through, since there the reviewer's choices decide where each reference
  lands.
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
  decoded detached (`DetachedResource.decodeUnknownEither`), so it gives the
  record or the `ParseError` its schema rejects it with; every other type
  has none, its row stating the R4-required elements a reference cannot
  carry (a `MedicationRequest`'s `subject` among them, so a Shoppers
  history-only fill's `authorizingPrescription` stays logical). A type the
  table does not list (one `fhir-r4` does not model) implies none too.
  **`localKeyOf(referencingLocalKey, logicalReference)`** is
  `<referencingLocalKey>#implied:<Type>|<system>|<value>`, only a key: stable
  across a settings re-decode, and unique within the set since the
  referencing record's local key is. Nothing reads it back; a row says it is
  implied by its `isImplied`.
- `src/resource-plan.ts` — the **`ResourcePlan`** namespace: where one
  decoded record is written, decided before any record of its set is
  adopted, as a FHIR server decides each transaction entry's id before
  rewriting the references between them. **`Type`** is **`Derived`**
  (`{ resourceType, id, identifier }`: a keyed record, the same location on
  every import, its `id` `localResourceId(key.system, Type, key.value)` and
  its `identifier` its key alone, `[identifier[0]]` as a
  `QualifiedIdentifier`, so a `Derived` plan is the `LogicalReference` to its
  record)
  or **`Minted`** (`{ resourceType, id }`: a keyless record, a new location
  every import), matched with `ResourcePlan.match`.
  **`derived(resourceType, identifier)`** is the plan of a record keyed by
  `identifier`, its id derived there, once; **`make(resource, mintId)`** plans
  one record, `derived` from its key or minting a keyless one's id; an implied
  record's plan is `derived` from the identifier of the reference that
  implies it. **`literalReference(plan)`** is `<Type>/<id>`.
- `src/decode-function.ts` — the **`DecodeFunction`** namespace: a format's
  decode's signature **and the one constructor that builds it**. **`Type`** is
  the signature a `FileImporter` exposes (files and settings in, one
  `FormatDecode.Decoded` out, never failing, requiring `R`: `never` for a
  format that reads its bytes itself, a platform service such as
  `positioned-text`'s `PositionedTextExtractor` for one that cannot).
  `FileImporter.Type` carries the same `R`, and `make` takes it from the
  `Config`'s `decodeFileSet`.
  **`make(config)`** takes one **`Config`**: the `format`, a `decodeFileSet`
  (the picked files of one set in, a `DecodedFileSet.Type` out, as the import
  stage receives it: its `pickedFiles`, each paired with what it identifies
  as, `DecodedFileSet.unidentified` for a format whose files do not name
  themselves; its records in sections under their local keys; and its
  notes), and — optionally — a `groupBy`. **`groupBy`** is called per
  file and returns the key it shares with its set-mates, or a `Left` that
  reports it as its own `unreadableFiles` row (in the order the files were
  picked, ahead of any failing set); left out, every file is its own set, keyed
  by its own id. A format that needs a parse to state that key **parses
  twice** — once here, once in `decodeFileSet` — which is the
  deliberate price of a constructor with no parsed-value passthrough in it.
  Per set, concurrently across sets, `make` runs `decodeFileSet` and folds a
  `ParseError` into one `unreadableFiles` row per picked file of the failing
  set. It returns each set apart, with its picked files and its records under
  their local keys, because `importer-core`'s import stage builds each set's
  source files and review keys and sets its records' `meta.source`.

- `src/import-plan/` — the **import plan**: one choice per record of an
  import, over every file that brought it, suggested from what the store
  holds and changed by the reviewer. Pure; `importer-core`'s `planImport`
  builds one. A **resource** is a FHIR value in hand and a **record** the
  identity several resources are copies of, so the plan is about records.
  The folder's `index.ts` holds its exports, which the package index
  re-exports.

  Merge vocabulary:
  - A **merge** is an imported record going into a record that is kept.
    Identity always merges: the kept record keeps its id, the incoming
    record's identifiers are added to it, and references to the incoming
    record land on it. Content merges only when fields are taken
    (`fieldsTaken`). So what the page labels `LinkToExisting` and `Update`
    are both merges.
  - The **kept** record is the one that survives a merge, and the
    **incoming** record the one merged in. "Kept" is the merge role only:
    a record on the server is a **stored** record, and the stored record a
    merge goes into is the kept one.
  - Copies of one record under one key are not a merge: which copy is the
    record is `ImportedRecord`'s decision.

  The folder is split by one rule. An **entity** (`entities/`) owns its
  representation and invariants: its type, constructors, accessors,
  predicates and its own transitions, and it is exported as a namespace. An
  **operation** (`operations/`) owns one rule that could change without the
  entities changing: one verb, its argument struct and private helpers beside
  it, exported flat. Entities never import operations. Outside its own file
  nobody builds an entity with an object literal or re-derives a decision it
  owns, so every decision is written in one file. Tests sit beside the file
  whose behaviour they pin; the shared builders are in
  `import-plan.test-helpers.ts` at the folder's root, built from entities
  alone.

  Entities:
  - **`RecordKey`** — what the plan addresses a record by, so one key covers
    every file's copy and survives a settings re-decode. Two kinds are
    values the source supplies: keyed by identifier, **`ByIdentifier`**
    `{ logicalReferenceKey }`, the `LogicalReference.Key` of a record with a
    key identifier (its `identifier[0]` under its type), and keyed by source
    URL, **`BySourceUrl`** `{ sourceUrl }`, for a record with no key
    identifier that a source served at a URL, so each file set's copy of one
    `Binary` is one record. Any other record is keyed by an importer-assigned
    key, **`ByImporterAssignedKey`** `{ importerAssignedKey }`: its copy's
    `reviewKey`, which the importer assigns to this copy in this batch (the
    batch reader numbers the picks, the format's decoder names the record
    within its file), unique within the batch, meaningless outside it, and
    shared by no other copy. A `Data` tagged enum, so it keys a `HashMap`.
    The constructors are not exported: **`make({ resource, sourceUrl,
    importerAssignedKey })`** and **`fromLogicalReference`**, the key of the
    record keyed by a logical reference's type and identifier, are the two
    ways to build one; **`isKeyedByIdentifier`** (`ByIdentifier`: the record
    has a key identifier); **`logicalReferenceIfKeyedByIdentifier(resource)`**,
    the logical reference a record keyed by identifier is keyed by, `None`
    for one with no key identifier.
  - **`Difference`** — one top-level field where an incoming record says
    something other than the kept record: **`FillsGap`** `{ field }` (the
    kept record has no value) or **`Overwrites`** `{ field }`, with **`is`**.
    It carries no value: callers read values from the two records by field
    name. `differencesOf` computes them.
  - **`RecordChoice`** — **`MergeIntoExistingRecord`** `{ existing,
    fieldsTaken }` (the top-level fields taken from the import; none taken
    links), **`SaveAsNewRecord`** or **`DontAdd`**; **`takesNoField`** (a
    merge taking no field; an edit can still replace the content) and an
    **`equivalence`** (one stored record by `fhir-r4`'s `sameStoredResource`,
    the same fields). Undecided is the absence of a choice. The three merges
    a reviewer moves between, from a record's `Difference`s with `existing`:
    **`mergeFillingGaps(existing, differences)`** (the fields that fill a
    gap, as `suggestRecord` suggests), **`mergeTakingEveryField(existing,
    differences)`** (every differing field) and
    **`mergeTakingNoField(existing)`** (a link).
  - **`FileSetOrigin`** — `{ format, pickedFiles }`, the file set a copy came
    from. **`fromFileSet(format, fileSet)`** and
    **`fromPickedFiles(format, pickedFiles)`** (the origin of the set of
    those picked files, which the import plan page gives a file its format
    could not read); **`equivalence`**, two origins
    being one set when `FormatDecode.makeId` gives their format and picked
    files one id; **`keyPrefixOf`**, the prefix every review key of the set
    starts with (`FormatDecode.keyPrefix` of its first picked file).
  - **`ImportedCopy`** — one copy of a record from one file set, as the
    import stage finished it: its `origin`, review key, title, `isImplied`,
    the resource detached, `sourceUrl` and its **`StageId`**, the id the
    stage gave it: **`Derived`**, the same on every import, from the key of
    a record keyed by identifier or from a source file's content, or
    **`Minted`** for a decoded record with no key identifier. Not
    `ResourcePlan.Type`, because a source file's id has no key identifier yet
    is as stable as the id of a record keyed by identifier.
    **`fromPlacedRow(origin, row)`** (a `DecodedFileSet.PlacedRow`, linked
    and stamped) and **`fromSourceFile(origin, pickedSourceFile)`** build
    one, composing its review key, which is unique within the batch;
    **`hasDerivedStageId`**; **`stageLiteralOf`**, `<Type>/<id>` under its
    stage id; **`recordKeyOf`**, from its resource, `sourceUrl` and review
    key.
  - **`ImportedRecord`** — `{ key, copies }`, one record beside every copy
    of it in plan order. **`fromCopies`** groups copies by record, the records in the order
    of their first copies (`kitchen-sink`'s `groupInOrder`, by `RecordKey`).
    It owns which copy is the record: the last decoded copy in plan order,
    else the last copy when every copy is implied. **`isImplied`** is
    whether every copy is implied. **`mergeOrder`** (an `Order`) is the
    order the records merging into one kept record merge in: decoded
    records before implied ones, each group in plan order (a stable sort),
    since an implied record is written only when something written names it
    and no decoded record's merge may wait on it. Plan order itself does not
    change. **`inMergeOrder(values, recordOf)`** sorts values by it, each
    group keeping the order the values came in, so plan order within it; it
    is the one way `suggestPlan` and `differencesInPlan` walk a plan in merge
    order. **`resourceOf`** is that
    copy's resource carrying every qualified identifier of every decoded
    copy (`fhir-r4`'s `IdentifierUnion.union`); **`stageLiteralOf`** is
    `<Type>/<id>` under the record copy's stage id, how a format's hooks name
    it (a record keyed by its source URL has a copy under each file set's
    minted id, and is under its record copy's);
    **`literalReferenceIfDerived`** is that literal when the stage id is
    `Derived`, where a stored copy from an earlier import sits, so a record
    keyed by its source URL, its ids minted, has none. What the record copy
    says of the record: **`stageIdOf`**, **`titleOf`**, **`sourceUrlOf`**,
    **`isImplied`** (every copy implied), **`originOf`** (the
    `FileSetOrigin` the record is listed under), **`resourceTypeOf`** and
    **`keyIdentifierOf`** (`DetachedResource.keyIdentifierOf` of its
    resource); and **`literalReferenceUnder(record, id)`**, `<Type>/<id>`.
  - **`RecordReferences`** — **`Type`** `{ referrers, named, external }`:
    `referrers`, each record another record references by a logical
    reference beside the records holding one that names it, in plan order,
    each once, never the record itself; `named`,
    each logical reference by a qualified identifier a record carries that
    names a record of the import, beside its key (**`NamedRecord`**), one per
    identifier in the order the identifiers are first carried; and
    `external`, the distinct external references in record order: the
    unlinked references that point outside the import, since no record of it
    carries their identifier, which the store is asked about.
    **`make`**; **`isReferenced`** (it has a referrer) and **`referrersOf`**
    (none when nothing references it). `locateReferences` computes it.
  - **`StoredMatch`** — what the store holds of an import. An **`Entry`** per
    record: its `candidates`, best grade first, and the stored record
    `storedUnderDerivedId`, read for every record whose stage id is derived.
    **`make({ records, externalReferences })`** builds the match from
    labelled entries, `{ key, entry }` for each record (**`makeEntry`**) and
    `{ externalReference, candidates }` for each external reference;
    **`ofRecord`** and **`ofReference`** read it, nothing found when there
    is no entry; **`empty`**.
    **`storedCopiesOf(entry)`** is the one answer to which stored records are
    the record: those found by identifier and the one under its derived id,
    each once (`sameStoredResource`); **`storedCopiesOfReference`** is the
    same answer for an external reference, its candidates found by
    identifier. **`nameMatchesOf(entry)`** is the name matches
    `suggestRecord` counts: the stored records found by name graded
    `MatchGrade.mayNotNeedAdditionalReview`; a `possible` match is not one.
  - **`ExistingRecord`** — an existing record an imported record could merge
    into: **`Type`** `{ resource, knownBy }`, its stored resource and how the
    plan knows of it, a **`KnownBy`**: **`MatchedBySearch`**
    `{ grade, evidence }` (the matcher's grade and what it was found by),
    **`StoredUnderDerivedId`** (stored under the id the import stage derived
    for the record; no search found it) or **`ChosenByReviewer`** (nothing
    the plan read from the store offered it).
  - **`Suggestion`** — **`Type`** `{ choice, reason }`, the choice `None`
    when the record is left undecided; **`Reason`**, a closed tagged enum
    with one reason per rule of `suggestRecord`, in rule order
    (`SeveralIdentifierMatches`, `OneIdentifierMatch`, `NoMatch`,
    `NameMatchReferenced`, `NameMatchNotReferenced`), none with a payload,
    with its constructors. A stored record under the id the import stage
    derived for the record counts for the identifier reasons too, until
    #1467. Whether fields differ is no part of a reason: it is read from
    `differencesOf`. **`make(choice, reason)`**; **`needsDecision(reason)`**
    (`NameMatchReferenced` and `SeveralIdentifierMatches`).
  - **`KeptRecord`** — one stored record beside the merges into it, in the
    order they are made, each a **`Merge`** `{ incoming, fieldsTaken,
    isEdit }`. **`make(kept, merges)`**; **`withMerge`**. **`asMerged`** is
    the record once its merges are made: the last edit's fields, else its
    own, with each later merge's taken fields laid over them, later ones
    winning, and its identifiers joined with every incoming record's, under
    its own id. **`writtenOf(table, keptRecord)`** is what is written for
    it: the record as merged with each of its unlinked references (a type
    and a qualified identifier, no literal) given the literal the plan's
    `ReferenceTable` lands it on (`ReferenceTable.literalReferenceFor`),
    keeping the reference's `type`, `identifier` and `display`. Links are
    always added, as identifiers are, whatever fields are taken, and nothing
    the kept record says is replaced. It is `None` when no merge takes a
    field, edits it or adds an identifier it lacks and no reference gains
    its link; a display alone writes nothing.
  - **`KeptRecords`** — every stored record the import's records merge
    into, each a `KeptRecord`, by its literal reference. An
    **`IncomingRecord`** `{ planned, incoming }` is a planned record beside
    the resource it brings into a merge; **`asReviewed(planned)`** brings
    its reviewed resource. **`fromRecordChoices(incomingRecords)`** builds
    the collection whole: the records put in merge order
    (`ImportedRecord.inMergeOrder`), each effective choice that merges into
    a stored record kept, grouped by that record. It is the one place "the
    records that merge into one kept record do so in merge order" is kept;
    `resolvePlan` and `differencesInPlan` call it.
    **`withRecordChoice(keptRecords, incomingRecord)`**, from **`empty`**,
    adds one record's merge after those already made, for `suggestPlan`
    alone, which reads the kept records between one suggestion and the
    next. **`asMergedIn(keptRecords, existing)`** reads one stored record
    as merged, itself when nothing merges into it.
    **`writesOf(table, keptRecords)`** is what is written for each kept
    record that is written (**`Writes`**), worked out once per kept record,
    and **`writeFor(writes, existing)`** reads one.
  - **`PlannedRecord`** — **`Type`** `{ record, storedMatch, suggestion,
    chosen, edit }`: the `ImportedRecord` whole and its `StoredMatch.Entry`.
    **`make`** (nothing chosen or edited), **`effectiveChoice`** (the
    reviewer's, else the suggestion's), **`labelOf`** (a **`Label`**, the
    label the choice alone gives: `Create`, `Update` (a field taken or an
    edit), `LinkToExisting`, `DontAdd` or `Open`, defined once as
    **`LabelSchema`**, a `Schema.Literal`; `Update` and `LinkToExisting` are
    both merges, the label saying whether content is taken),
    **`needsDecision`**, **`isChanged`** (a choice that differs from the
    suggestion's), **`reviewedResourceOf`** (the reviewer's edit, else the
    record's resource), **`existingRecordsOf`** and its transitions
    **`withChoice`**, **`withChoiceCleared`** and **`withEdit`**.
    **`existingRecordsOf(planned)`** is every `ExistingRecord` the record
    could merge into, each stored resource once (`sameStoredResource`, the
    first kept): the entry's candidates in its order, best grade first,
    `possible` ones included though no suggestion counts them; then the
    record under its derived id when no candidate is it; then the existing
    record the reviewer's own choice (`chosen`) merges into when none of
    those is it, `ChosenByReviewer`.
  - **`ImportPlan`** — **`Type`** `{ records, storedMatch }`, the records in
    plan order beside the import's whole stored match, which a reference's
    candidates are read off (`StoredMatch.ofReference`). **`make`**,
    **`get`**, **`choose(plan, keys, choice)`**, **`reset(plan, keys)`** and
    **`setEdit`**, each making a planned record's own transition on the
    records it names.
  - **`ReferenceTable`** — where a reference to each record lands, by every
    spelling the plan's copies name a record by. A **`Target`** is
    **`Literal`** `{ literalReference }` or a name-only **`Stub`**
    `{ resourceType, keyIdentifier, display }` (its `type`, `identifier`
    and `display`, no literal; `keyIdentifier` is `None` for a record with
    no key identifier, and `display` is `None` when there is nothing to
    show). **`make({ logicalReferences, stageLiterals,
    sourceUrls })`** builds the table from each spelling beside its target,
    as labelled entries (`{ logicalReference, target }`,
    `{ stageLiteral, target }`, `{ sourceUrl, target }`), the literal ones
    of logical references and source URLs as a `fhir-r4-adoption`
    `ReferencePlan`. **`literalReferenceFor(table, logicalReference)`** is
    the literal a logical reference lands on, `None` for a stub or no
    target. **`resolve(table, resource)`**, a plain function: a
    reference by a record's stage literal lands on the target's literal, or
    becomes a stub by the record's type and key identifier (by its type
    and display alone when it has none, so no literal to a record not
    written survives); a logical reference to a stub gets the stub's display, when
    there is one, if it has none of its own; a logical reference, an
    `Attachment.url` or a literal spelling a source URL with a literal target
    is made literal (`resolveReferences`); `meta.source`, read and stamped
    through `MetaSource` (`sourceOf`, `stamp`), follows its source file to a
    literal; every other reference stays.
  - **`PlanResolution`** — **`Type`** `{ records }`, one
    **`ResolvedRecord`** per planned record, in plan order: its `planned`
    record, its `label`, the `id` it is written under or links to (`None`
    when not added or undecided), its `resolvedReferences` (every reference
    of the record as reviewed, once resolved) and what is `written` for it
    (records merging into one stored record share its one write). Totals and the
    write map over that list; nothing joins it by key. Its **`Label`**
    (**`LabelSchema`**, whose literals are **`labels`**) is
    `PlannedRecord.Label` plus **`Unneeded`**: a record a reference only
    implied that nothing written names, whose choice would otherwise have
    written something (saved it as new, or added a field, an edit, an
    identifier or a link to the stored record it merges into), so nothing is
    written for it. **`makeRecord(landed, written)`** labels a
    record by what happens to it: one that merges into a stored record is `Update`
    when something is written for that stored record (a taken field, an
    edit, an identifier or a link it gains) and `LinkToExisting` when
    nothing is, any other by its choice; **`makeUnneededRecord(landed)`** labels it
    `Unneeded` and writes nothing, each from a **`LandedRecord`**
    `{ planned, id, resolved }`, a record of the plan once its references
    have landed; **`make`**.
  - **`ImportWrite`** — **`Ready`** `{ resources }`, one transaction, each
    resource once in plan order, or **`Blocked`** `{ undecided }`, the keys
    of the records with no choice, in plan order. **`of(resolution)`** is
    the one way to build one; **`isNothingToImport`**, a ready write of
    nothing; **`match`**.
  - **`PlanTotals`** — **`Counts`** `{ byLabel, needsDecision }`: the
    resolved records under each `PlanResolution.Label`, every label present,
    and those listed under Needs a decision; how many records there are is
    **`recordsOf`** (their sum) and how many are open the count under `Open`.
    A record nothing is written for though its choice would write something
    counts under `Unneeded`, never `Create` or `Update`. **`makeCounts`** fills a
    label no record has with zero. **`FileSetCounts`** `{ origin, counts }`,
    built by **`makeFileSetCounts`**; **`Type`** `{ overall, fileSets }`,
    built by **`make`**.

  Operations (the folder's index exports the verbs a caller outside it uses,
  `locateReferences`, `suggestPlan`, `differencesInPlan`, `carryChoices`,
  `resolvePlan` and `countTotals`;
  `differencesOf`, `suggestRecord` and `landReferences` are steps of those):
  - **`locateReferences(records)`** (`operations/locate-references.ts`) —
    the `RecordReferences` of an import, in one pass. It decides once per
    identifier which record carrying it the identifier names (a record
    with a decoded copy beats one whose every copy is implied; among those
    left, the record keyed by that identifier wins; else the only one left;
    else none), which gives `named`; groups the logical references the
    records hold so each distinct one appears once (its first-seen value,
    as `kitchen-sink`'s `groupInOrder` groups); and gives each an outcome:
    **in the import** (one record named),
    **ambiguous in the import** (several carry its identifier and none is
    named: linked to none, the store not asked; see Known gaps) or **not in
    the import** (no record carries its identifier: the store is asked). A
    record's referrers are the records holding a reference that names it,
    other than itself, in plan order, each once, so one that only names
    itself is not referenced.
  - **`differencesOf(incoming, kept, comparable)`**
    (`operations/differences-of/`) — the gap rule over two plain resources,
    the incoming record's and the kept record as it stands; it knows
    nothing of plan order. Each `Difference` fills a gap when the kept
    record has no value for its field and overwrites one otherwise. The
    differences are one list, in the incoming record's field order as
    `normalizedFieldsOf` writes it, of the top-level names in `diffJson`'s
    paths over both sides' normalized fields that the incoming record has a
    value for (an empty list is none).
    `resourceType`, `id`, `meta`, `identifier` and `text` are never a
    difference: a narrative describes the resource it was written for, so a
    merge never takes one as a field. The identifiers a merge adds are
    `IdentifierUnion.missingFrom`. Beside it,
    **`ComparableReferences`** makes references compare by what they name:
    one with a type and a qualified identifier drops its literal, and a
    literal naming a record of the import (any of its copies' stage literals,
    or a stored copy's literal from `StoredMatch.storedCopiesOf`) becomes the
    record's stage literal; a literal several records claim names none. A
    reference that names its target by a literal or by a type and a
    qualified identifier compares without its `display`, FHIR's text
    alternative, so a stub written with a display reads the same as the
    import's reference without one; a reference that is only a display
    compares by it.
  - **`suggestRecord(facts)`** (`operations/suggest-record.ts`, its
    **`SuggestionFacts`**: the record's resource, its `StoredMatch.Entry`,
    whether it is referenced, the kept records merged into so far and the
    comparable references) reads as the rule list: several stored copies
    leave it undecided (`SeveralIdentifierMatches`); one is merged into
    (`OneIdentifierMatch`), taking the fields whose difference fills a gap
    (`RecordChoice.mergeFillingGaps`); no name match
    (`StoredMatch.nameMatchesOf`, so a `possible` match never counts) saves
    it as new; name matches on a record another imported record references
    pre-select the one match, or leave several undecided; name matches on
    one nothing references save it as new.
  - **`suggestPlan(records, recordReferences, storedMatch)`**
    (`operations/suggest-plan.ts`) suggests every record in merge order
    (`ImportedRecord.inMergeOrder`: `mergeOrder`, then plan order) and returns the planned
    records in plan order. It is a real fold, each suggestion reading the
    merges suggested before it: `Arr.mapAccum` over a named step,
    `suggestNext`, which adds each suggestion's merge with
    `KeptRecords.withRecordChoice`, so a record merging into a stored record
    one ahead of it merges into is compared with it as merged so far: a gap
    two records could fill is suggested to the decoded one, never to an
    implied one the write may drop.
  - **`differencesInPlan(plan, planned, existing)`**
    (`operations/differences-in-plan.ts`) — for one planned record and one
    existing record it could merge into (a candidate, which need not be its
    current choice), the differences given the choices made so far: the
    record as reviewed (`PlannedRecord.reviewedResourceOf`) against
    `existing` as the records ahead of it in merge order
    (`ImportedRecord.inMergeOrder`) leave it, each merging by its effective
    choice with its reviewed resource (`KeptRecords.fromRecordChoices` of
    them as reviewed);
    the record itself and the records after it never contribute. References
    compare through `ComparableReferences.of(the plan's records,
    plan.storedMatch)`, as `suggestPlan` compares them. Pure; it returns
    **`DifferencesInPlan`** `{ incoming, kept, differences }`, the two
    records as they are, so the page reads field values, and the identifiers
    the merge would add (`IdentifierUnion.missingFrom`), from them. It
    rebuilds the comparable references on each call, so a caller showing
    many rows caches.
  - **`carryChoices(previous, next)`** (`operations/carry-choices.ts`) — the
    reviewer's choices on `previous` carried onto `next`, a plan of the same
    batch read again under other settings, as **`CarriedChoices`** `{ plan,
    notCarried }`. Only a reviewer's choice (`PlannedRecord.chosen`)
    carries, by record key: a record `previous` has no choice for, or only
    `next` has, keeps its suggestion, and a choice for a record only
    `previous` has is not carried, its key in `notCarried` (a setting that
    changes a record's key, a health card province changing a Patient's
    identifier, makes it another record). Save as new and don't add carry as
    they are; a merge carries its stored record as `next` found it, when
    `next` lists the same stored record for the record
    (`sameStoredResource` over `PlannedRecord.existingRecordsOf`: its
    candidates and the record under its derived id), else the reviewer's own,
    which stays a `ChosenByReviewer` existing record, and, of its fields
    taken, only those still differences from that stored record in the
    carried plan (`differencesInPlan`), so a field that no longer differs
    never turns a link into an update. A record's differences depend on the
    records ahead of it in merge order, so the choices carry in merge order
    (`ImportedRecord.inMergeOrder`, a fold over a named step): each
    record's differences are then those of the plan returned. A reviewer's
    edit does not carry. Its tests pin, as properties, that a plan whose
    merges take only their differences carried onto itself is unchanged,
    that every carried merge takes only fields that differ, that only choices carry and gone records' choices are named in
    `notCarried`, and that a record stays
    changed or unchanged when its suggestion and choice carry as they were;
    and, as examples, a key that changes, a merge rebound to the stored
    record as read again, and a hand-picked stored record kept.
  - **`landReferences(now, plan, ids)`** (`operations/land-references.ts`) —
    where a reference lands for each choice, as a `ReferenceTable`; a plain
    function of the instant it is given. A record saved as new or merged
    into a stored record lands on a literal to it under its id (`ids`); one
    not added on a stub, shown by the reference's own display, else, for a
    Patient or a Practitioner, the name the person goes by at `now`
    (`HumanName.displayName`; which records have a name to show is this
    operation's rule, `stubDisplayOf`), else, for a record with no key
    identifier, its title, else with no display (never the title of a
    record keyed by identifier, which is the literal it would be written
    under); one with no choice nowhere, so its references stay logical. A
    stub names the record by `ImportedRecord.resourceTypeOf` and
    `ImportedRecord.keyIdentifierOf`. Each record's
    target is reached by a logical reference that names it
    (`RecordReferences`' `named`, from `locateReferences`; an ambiguous one
    lands nowhere), by the stage literal of each of its copies, and by the
    URL a source served it at, so a `Binary` not added goes back to its
    source URL. An external reference lands on the one
    stored record found for it by identifier
    (`StoredMatch.storedCopiesOfReference`).
  - **`resolvePlan(plan, mintId?)`** (`operations/resolve-plan.ts`) — the
    plan resolved. It is an Effect only to read the clock, once, for a
    stub's name; every step under it is a plain function, its parameters
    running from what changes least to what changes most. In order: each
    record that is written or linked gets its id (a stored record's for
    merge into existing, the stage's for save as new, minted,
    `randomResourceId` outside tests, when a stored record sits under the
    stage's id); `landReferences` says where a reference to each lands;
    each record as reviewed (`PlannedRecord.reviewedResourceOf`), its edit
    or its resource, is resolved by that table (a
    `PlanResolution.LandedRecord`); a record a reference only implied is
    left out unless a decoded record's write names it by literal reference;
    each stored record the remaining records merge into is written once
    (`KeptRecords.writesOf` of `KeptRecords.fromRecordChoices`); and each
    record is resolved in plan order. What each choice writes: save as new,
    the resolved resource under its id; merge into existing, its kept
    record's write, shared by every record merging into it, with their
    merges made in merge order, as the suggestions assumed, an edit
    replacing its content whole, the incoming records' identifiers always
    added and its unlinked references linked where the table lands them on
    a literal, nothing when no merge writes anything; don't add, and no
    choice, nothing. A record that is left out has nothing written and its
    merge is not made; it is `Unneeded` when its choice, made alone, would
    have written something, else labelled by its choice (an implied record
    that merges into a stored record and has nothing to add stays
    `LinkToExisting`). "What do these records write" is one function,
    `writesOf(table, records)`, asked of the decoded records, of one record
    alone and of the records not left out.
  - **`countTotals(resolution)`** (`operations/count-totals.ts`) — the counts
    overall and per file set, grouping the resolved records by label; a
    record two sets bring counts in each set's line.

  Known gaps, each belonging to stored-record matching across imports: a
  DICOM source file's `gridfsFileId` extension does not follow the source
  file to another id; a `Binary`, which has no key identifier, is minted new
  on every import, so its referrer reads as differing on a re-import; and a
  reference to a source file that is not added dangles, as does a
  `meta.source` naming it.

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

Depends on `effect`, `kitchen-sink` (`onlyElement`, `groupInOrder`, and its test helpers), `fhir-r4-adoption` for
`DetachedResource`, `ReferencePlan`, `adopt`, `resolveReferences` and
`randomResourceId` alone (a
`FileSetRecord`'s record, `ResourcePlan`'s keys,
`DecodedFileSet.adopt`, the records `ImpliedRecord` builds, and the import plan's `ReferenceTable` and `resolvePlan`; it depends on no importer package), plus `fhir-r4` for the
`DocumentReference` schema and the `Identifier` a picked file identifies itself
as, `fhir-r4/resources` for
`FhirResourceWithId` (`review-row.ts` is concrete over
it, not generic — every format binds it, so there is no `TParsed` left to
abstract over; a reviewed resource always has the id it is written under), for the `Patient` and `Practitioner` schemas an implied record decodes through, and for
`ResourceReferences`, its one reference walk,
`fhir-r4/data-types` for `Meta` (the slot `MetaSource.stamp` writes into),
`IdentifierAndReference`, and `HumanName`, the parts an
implied Practitioner's name reads as and the name the import plan's stubs
show a person by, `fhir-r4/identity` for the shared id
derivation, and `fhir`'s wire types. Hosting the source file codec is what widened
`fhir-r4` from a type-only import to the `DocumentReference` runtime schema
(it builds and decodes the resource). The import plan reads `fhir-r4/clients`
for its match and diff vocabulary (`ResourceMatch`, `MatchGrade`, `MatchQuery`,
`IdentifierUnion`, `diffJson`) and sends no request. No `persistResources`: the write sink stays at the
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
  (`resolvePlan`, `ImportWrite`) — the same objects, each record's choice
  applied and the edits substituted — with no re-parse. This split is the whole point; do
  not collapse it.
- **Sections and notes are the whole review surface.** A format's per-import
  knobs (the LifeLabs and DICOM time zones) are _settings_, and its decode
  folds everything that yielded no resources into notes — there is no
  per-format review state and no format review UI. Don't add either.
- **`importer-core`'s import stage provides `PickedFile.Format`; the shell
  provides it at its one read; no other production code does.** The codec is
  parameterized by that tag, the import stage discharges it once per format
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
- **`decode` never fails.** Malformed input is an `unreadableFiles` entry, not
  an error channel: a decode constructor folds the `ParseError` into the file
  it belongs to (one row per pick of the failing set), so one bad file in a
  batch leaves the rest reviewable and nothing above this
  package needs a `catchAll`.
- **Nothing here is re-exported twice.** A symbol has one route: `index.ts`
  exposes each module as its namespace, and a flat re-export beside it would
  give the same symbol a second spelling. Only modules that are _not_
  namespaces (`sha256.ts`, `settings-picker-props.ts`, and the import plan's
  operations, each one verb) export flat; the import plan's exports are
  collected in `src/import-plan/index.ts`, which the package index
  re-exports whole.
- **The source file is the format's, minted by the import stage.** What a
  source file is, which resources point at it, and what happens to those links
  are each format's decisions, expressed through its importer's
  `sourceFileFormat`, `linkSourceFile` and `linkToSourceFiles` over the `picked-file.ts`
  vocabulary and codec; `importer-core`'s import stage runs them. The shell has
  no source file knowledge at all — it reviews the minted source file like any
  other record. Do not put the mint in the shell or in a decode.
- **Review keys are namespaced per file set, in the import stage and nowhere
  else.** A `decodeFileSet` gives local keys unique within _one_ set, because
  that is all it can see, while the import plan reads the copies of every
  file set of the batch together, and a copy's review key is the
  importer-assigned key a keyless record's `RecordKey` and the reviewer's
  choices fall back to. The import stage builds each review key as the prefix
  of the set's first picked file (`FormatDecode.keyPrefix`) before the local
  key (`DecodedFileSet.placedRowsOf`, and `adopt`), which is what makes a
  fixed local key safe. Do not push that obligation down into a
  `decodeFileSet` — one that tries to be unique across its format's file sets
  cannot be, since it is given one set.

## Known gaps

- **A logical reference several imported records match and none is named
  by stays logical.** When the records left by `locateReferences`' rule are
  several decoded records carrying the identifier, none keyed by it, the
  reference names none of them, links to nothing and asks the store for
  nothing, until two imported records can be merged (#1470).

## References

- [slices/importer AGENTS.md](../AGENTS.md) — the slice's package roles and
  layering.
- [har-importer-core AGENTS.md](../har-importer-core/AGENTS.md) — the HAR binding
  that builds on this contract.
- [importer-core AGENTS.md](../../../slices/importer/importer-core/AGENTS.md) — the closed registry
  and the batch machinery built on this contract.
- [importer-react AGENTS.md](../../../slices/importer/importer-react/AGENTS.md) — the shell whose
  import plan page reviews each import.
- [Doc Comments Reference](../../../docs/Documentation/Doc%20Comments%20Reference.md)
  — TSDoc conventions the modules here follow.
