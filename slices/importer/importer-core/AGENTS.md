# AGENTS.md — slices/importer/importer-core

The **pure core** of the importer slice: the closed format registry and the
batch machinery a shell drives. It sits between the format bindings
(`har-importer-core`, `lifelabs-pdf-importer-core`, `dicom-importer-core`) and
the React shell (`importer-react`), which adds each format's `SettingsPicker`
(for a format that has settings) to the registry here and runs these functions
from its hooks.

No DOM, no `fs`, no React. Every export is a value or an Effect whose only
requirement is **`DecodeRequirements`**, what the registered formats' decodes
need to read their bytes (LifeLabs' `PositionedTextExtractor`), but for
`findStoredMatch`, which asks the store and so also requires the FHIR
client, `FhirR4ResourcesHttpApiClient`, and for `planImport`,
`importWithSuggestions` and `importCopiesWithSuggestions`, which also require what the `FindStoredMatch` they
are handed requires (nothing for `noStore`). A headless host can run a
whole import with this package alone and a layer that provides those
(`importWithSuggestions`, or `importCopiesWithSuggestions` over copies it
read itself): it gets back the resources of one transaction
and persists them itself.

## Shape

- `src/registry.ts` — the closed, compile-time **`formatRegistry`**:
  `{ har, 'lifelabs-pdf', dicom }`, each entry the format's `FileImporter`,
  checked with `satisfies` so per-format concrete types survive without casts
  and a format missing a field fails to compile here. **`FormatRequirements`**
  (internal) reads what each entry's decode requires back off it (`never` for HAR and
  DICOM, `PositionedTextExtractor` for LifeLabs), **`DecodeRequirements`** is
  their union, and **`BoundFormat<K>`** is one format's importer with its own
  settings, tag and requirement. **`isSourceFileOf(kind, resource)`** says
  whether a resource is a format's own source file, the `DocumentReference`
  the import stage minted for a picked file (`PickedFile.isSourceFile` under
  the format's constants).
  **`FormatSettings`** is the per-format settings record and the source of
  truth, `null` for a format with no settings (HAR) — **`FormatKind`** is its
  key union, **`defaultFormatSettings`** the seed a fresh import starts from,
  and **`formatKinds`** the typed registry-order walk, _derived_ from
  `formatRegistry` rather than listed, because a hand-written
  `readonly FormatKind[]` was the one slot a missing format could slip through silently.
  `defaultFormatSettings`, by contrast, is written out per format on purpose:
  `Object.fromEntries` erases the key-to-value correlation the record's type
  states, so a derived version needs an `as FormatSettings` and checks nothing,
  while the literal makes a missing format a compile error. Adding a format is
  one `FormatSettings` entry, one registry entry, one default. All three are
  mapped or exhaustive types over `FormatKind`, so missing any of them is a
  compile error.
- `src/import-decoded.ts` — **the import stage**'s steps, which the import
  plan's copies (`fileCopiesOf`) run over each file set of a format's
  decode, reading the **`ImportingFormat`** off the format's importer
  (`sourceFileFormat`, `linkSourceFile`, `linkToSourceFiles`).
  **`mintSourceFiles`** mints a source file for **every** picked file
  (`Schema.encode(PickedFile.FromDocumentReference)`, its
  `masterIdentifier` what the picked file identified itself as).
  **`linkAndStamp`** runs `linkSourceFile` over each source file with the
  set's records, then `linkToSourceFiles` over every record with each picked
  file and its linked source file, then stamps every record's `meta.source`
  with the set's **representative**, the picked file whose source file id
  is lexicographically smallest (a source file id is a content hash, so the
  stamp is independent of the order the files were picked in,
  `MetaSource.stampAdopted`). The copies keep each set's records as they
  are; the copies of one record across sets and files are grouped into one
  record by the plan (`planImport`). Every set goes through
  **`finishEachFileSet(importer, decoded, finishFileSet)`**, which runs one
  set's step over each set concurrently: a set whose source file cannot be
  minted, or whose `linkToSourceFiles` fails with
  `FileImporter.SourceFileNotFound`, becomes one `unreadableFiles` row per
  picked file, after the decode's own, while the rest are kept. It provides
  `PickedFile.Format` from the importer's `sourceFileFormat`, so what it
  returns requires nothing.
- `src/read-batch.ts` — the read half as pure functions over a
  **`ReadRegistry<R>`** (`format`, `detect` and `decode` of each format's
  `FileImporter`, its decodes requiring `R`, and the `sourceFileFormat`,
  `linkSourceFile` and `linkToSourceFiles` the import stage reads — deliberately not the whole
  `BoundFormat`, so a test can stand up a fake registry with just those
  fields). A decode requires the `R` of the registry it is handed:
  `DecodeRequirements` for `formatRegistry`, `never` for a fake whose
  decodes read their bytes themselves. **`claimPicks`** splits the picker's
  `PickedFile.NamedBytes` by the format that claims each, a
  **`ClaimedPicks`**: the picks each format `claimed`, keyed by format, and
  the `unrecognized` ones; **`claimedEntries`** walks the claimed formats in
  registry order, and **`unrecognizedFileOf`** reports a pick no `detect`
  claimed as an **`UnrecognizedFile`**, plain data.
  **`claimPicks` is the one place a pick's id is minted** — its position in
  the whole batch and its file name, so two `report.pdf`s out of two folders
  stay distinct and a settings re-decode, which hands the same files back,
  yields the same ids. Nothing above or below it mints one: a picker source
  produces `NamedBytes`.
  Its three internal steps — `identifyPick` (the first claiming detector, via
  `FormatDetector.claiming`), `claimPicks`, and `decodeFormat` (generic in
  `K` so `registry[kind]` and `settings[kind]` stay correlated with no
  per-format `Match` branch, then the import step it is handed: `fileCopiesOf`
  in `readBatchCopies` and `rereadFormatCopies`) — are module-level exports
  for this package's own steps and tests and are **not** re-exported from
  `index.ts`: the shell drives the whole read, never a leg of it.
- `src/file-copies-of.ts` — **`fileCopiesOf(importer, decoded)`** reads one
  format's decode as `ImportedCopy`s, file set by file set, through the
  import stage's steps: each set's source files minted
  (`mintSourceFiles`), its records placed (`DecodedFileSet.placedRecordsOf`:
  implied records added, dispenses filed) and put in their rows under the
  ids placing decided with their references as decoded
  (`DecodedFileSet.placedRowsOf`), then linked and stamped
  (`linkAndStamp`), so a format's hooks see the ids
  they read and `meta.source` is the set's representative. No reference
  between a set's records is resolved: where it lands is the reviewer's
  choice of the record it names. The copies are each set's source files
  (`ImportedCopy.fromSourceFile`), then its records
  (`ImportedCopy.fromPlacedRow`). It never fails: its result,
  **`FormatCopies<TFormat>`** `{ format, files, copies, notes,
  unreadableFiles }`, its decode's format beside what it read, holds the
  picked files the format claimed (`files`, as its decode's
  `FormatDecode.Decoded` has them, every one whether it was read or not),
  which reading the format again decodes, and its notes file set by file
  set (**`FileSetNotes`** `{ origin, notes }`, one per set whose decode
  noted something), so the page shows each set's notes in its own
  section. It reports a set the stage cannot
  finish (`finishEachFileSet`: a source file that
  cannot be minted, an implied record its schema rejects,
  `FileImporter.SourceFileNotFound` from a hook) as an unreadable row per
  picked file of the set, after the decode's own, and keeps the other sets'
  copies and notes.
- `src/find-stored-match.ts` — **`findStoredMatch(records, externalReferences)`** is
  a `StoredMatch`: one `ResourceMatch.findCandidates` over every record, by
  its resource (`ImportedRecord.resourceOf`), and every external reference,
  one that points outside the import (`RecordReferences.Type`'s
  `external`, each by `MatchQuery.fromLogicalReference`), every grade;
  then one `readInBatch` of the derived stage id of every record that
  has one (`ImportedRecord.literalReferenceIfDerived`), whatever was found
  by identifier. It knows only the order it asked in and builds the match
  with `StoredMatch.make`. A failed search or read fails it
  (**`StoredMatchFailure`**). **`noStore`** is the match of an import with no
  store: nothing stored matches, and nothing is sent. Both are a
  **`FindStoredMatch`**, how an import finds what the store holds.
- `src/plan-import.ts` — **`planImport(copies, findMatch)`** groups the
  copies into records once (`ImportedRecord.fromCopies`, by `RecordKey`: so
  two file sets bringing one record by its key identifier, or one `Binary`
  at one source URL, plan it once), finds the references between them
  (`locateReferences`), finds their stored match with `findMatch`
  (`findStoredMatch` or `noStore`), and suggests the plan (`suggestPlan`).
  Its tests pin that a re-import is the same as existing: replaying what a
  first import through the plan wrote (`resolvePlan`, then
  `ImportWrite.of`), every record's reason is `OneIdentifierMatch` and
  `differencesInPlan` finds no difference from the stored record it merges
  into.
  `import-write-links.test.ts` runs two imports through `fileCopiesOf`,
  `planImport`, `resolvePlan` and `ImportWrite.of`, the second against the
  store the first wrote: a stored record's reference the first left
  unlinked (a stub for a record not added, or a reference to a record in no
  file) is linked when the second brings its target, and the referrer reads
  `Update`.
- `src/read-batch-copies.ts` — **`readBatchCopies(registry, settings,
  picks)`** reads a picked batch as copies of records for the import plan,
  planning nothing: it claims the picks (`claimPicks`) and decodes each
  claimed format concurrently, reading it as copies (`decodeFormat` with
  `fileCopiesOf`). A **`BatchCopies`** holds each claimed format's
  `FormatCopies<FormatKind>` (its format, copies, the decode's notes and
  the files it could not read) in registry order, and the picks no format
  claimed (`unrecognizedFileOf`).
  **`copiesOf(batchCopies)`** is every format's copies, format by format in
  registry order: the plan's order. **`rereadFormatCopies(registry,
  settings, format, batchCopies)`** reads one format of a read batch again
  under new settings: the picked files its entry holds (`files`) decoded
  again and read as copies (`decodeFormat` with `fileCopiesOf`), that
  entry replaced in its place and every other format's passed back as it
  was, since decoding a PDF's text or a study's headers is the cost; the
  batch as it was for a format that claimed nothing. The picks keep the ids
  `claimPicks` gave them, so every review key, and every record key built
  on one, comes out as before. The files live on the entry because it is the one value that says what the format read:
  a caller re-claiming them from the original picks would hold the picks
  beside the batch and claim them a second time.
- `src/import-with-suggestions.ts` — an import with no reviewer.
  **`importCopiesWithSuggestions(copies, findMatch)`** imports copies
  already read: it plans them with `planImport` against the store
  `findMatch` names, takes every suggestion, resolves the plan
  (`resolvePlan`) and writes it (`ImportWrite.of`), giving a
  **`SuggestedWrite`**, the resolution and the transaction's resources in
  plan order. **`importWithSuggestions(registry, settings, picks,
  findMatch)`** reads the batch first (`readBatchCopies`) and imports its
  copies (`copiesOf`) through it. Neither sends anything: a
  **`SuggestedImport`** is the `BatchCopies` it read beside the
  `SuggestedWrite`, so its `formats[].copies` are the copies the plan
  was built from, the same resources the resolution's records hold; the
  caller persists the resources. A plan with records only a reviewer can
  decide fails either with **`UndecidedRecords`**, naming each
  **`UndecidedRecord`** by its key and title. A second run against a store holding the first run's writes
  has nothing to import, but for a `Binary`, which has no key identifier
  and is new on every import; its tests pin that the second run's every
  record is `OneIdentifierMatch` with no difference (`differencesInPlan`)
  from the stored record it merges into. The import golden pin in
  `synthetic-data-core-js` runs `importWithSuggestions` with `noStore`; the
  synthetic-data generators and their round-trip tests read one format's
  decode with `fileCopiesOf` and run `importCopiesWithSuggestions` over it
  with `noStore`.

## Layering

Depends on `importer-fundamentals` (the contract, `PickedFile`, the import
plan), the three `*-importer-core` bindings (the importers the
registry lists), `fhir-r4` (the `FhirResource` type), and `effect`. Depended on by
`importer-react` and by `apps/synthetic-data`, which imports what it generates
through `importWithSuggestions` (the import golden) and
`importCopiesWithSuggestions` (the DICOM generator and the round-trip tests). Imports no `*-importer-react` and no `web-trace-core`.

## Guardrails

- **Source files are minted here, and decided by each format.** What a source
  file is, which resources point at it, and what happens to those links when
  the reviewer excludes it are each format's decisions, stated on its importer
  (`sourceFileFormat`, `linkSourceFile`, `linkToSourceFiles`); the import stage only runs
  them. The import plan treats a source file as any other record. Do not
  reintroduce a shell-side mint, a side map of source files, or a "primary
  file".
- **Ids are deterministic via `FormatDecode.makeId`.** An id is derived from
  the format tag and the picked files' own ids — which `claimPicks` mints
  from each file's position in the batch and its name, so two picks of the same
  name stay distinct — and a re-read reads the same picks back off the
  format's entry (`files`), so the same ids come out and every review key,
  and every record key built on one, comes out as before.
- **`decode` never fails.** A malformed file is an `unreadableFiles` entry,
  folded by `DecodeFunction.make`; there is no `catchAll` in the read half, and a
  format that raised would be a contract bug, not a case to handle here.
- **Dispatch generically, not by `Match`.** Indexing the registry by a
  `FormatKind` union loses the per-format correlation; a generic
  `<K extends FormatKind>(kind: K)` helper keeps it. Add formats to the
  registry, never a branch to this package.

## References

- [slices/importer AGENTS.md](../../../slices/importer/AGENTS.md) — package roles and layering.
- [importer-fundamentals AGENTS.md](../../../slices/importer/importer-fundamentals/AGENTS.md) — the
  `FileImporter` contract, the source file seam, and the import plan.
- [importer-react AGENTS.md](../importer-react/AGENTS.md) — the shell that
  runs these functions from its hooks.
- [Adding a File-Format Importer How-To](../../../slices/importer/docs/Adding%20a%20File-Format%20Importer%20How-To.md)
  — the registry edit a new format makes here.
