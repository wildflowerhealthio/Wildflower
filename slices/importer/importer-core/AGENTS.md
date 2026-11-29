# AGENTS.md — slices/importer/importer-core

The **pure core** of the importer slice: the closed format registry, the
batch machinery a shell drives, and the **import plan**: one choice per
record of an import, over every file that brought it, suggested from what
the server holds and changed by the reviewer. It sits between the format bindings
(`har-importer-core`, `lifelabs-pdf-importer-core`, `dicom-importer-core`) and
the React shell (`importer-react`), which adds each format's `SettingsPicker`
(for a format that has settings) to the registry here and runs these functions
from its hooks.

No DOM, no `fs`, no React. Every export is a value or an Effect whose only
requirement is **`DecodeRequirements`**, what the registered formats' decodes
need to read their bytes (LifeLabs' `PositionedTextExtractor`), but for
`matchAgainstServer`, which asks the server and so also requires the FHIR
client, `FhirR4ResourcesHttpApiClient`, and for `planImport`, `runWork`,
`importWithSuggestions` and
`importCopiesWithSuggestions`, which also require what the `Matcher` they
are handed requires (nothing for `noServer`), and, for `runWork`'s write,
the FHIR client. A headless host can run a
whole import with this package alone and a layer that provides those
(`importWithSuggestions`, or `importCopiesWithSuggestions` over copies it
read itself): it gets back the resources of one transaction
and persists them itself. The page holds an import's state
(`ImportState`) and runs the work it asks for with `runWork`.

## Shape

The package reads as the import pipeline: `src/pipeline/` holds one folder
per step, numbered in pipeline order, with `merging` and `plan` beside
them; `read` and `state` sit above it in `src/`. The folders depend on
each other in this order:

`1-batch` → `2-decode` → `3-place` → `read` → `4-group` → `5-match` →
`merging` → `plan` → `6-suggest` → `7-resolve` → `8-write` → `state`

**Batch** (`pipeline/1-batch/`), **Decode** (`pipeline/2-decode/`) and **Place** (`pipeline/3-place/`),
which `read/` composes into the read of a batch: Decode hands the step it
is given the format's registry entry and what it decoded, and knows
nothing of Place, whose `PlacingFormat` is what it requires of that entry,
so the two meet at the call in `read/`. Then **Group** (`pipeline/4-group/`) and
**Match** (`pipeline/5-match/`). `pipeline/merging/` is not a step: it is how one incoming
record merges into a kept one, knowing nothing of plans. `pipeline/plan/` is the
import plan as a value, and the machinery over it: its records'
suggestions, the kept records its merges make, the one fold over it in
merge order, the differences a merge would make and the choices carried
onto a plan read again. Then **Suggest** (`pipeline/6-suggest/`), the rules that
suggest a plan and `planImport`, which groups, matches and suggests an
import's copies into their plan; **Resolve** (`pipeline/7-resolve/`) and **Write**
(`pipeline/8-write/`). `state/` is the state of an import as the page holds it: the
one value the person's events and the reports of its work change, beside
the imports with no reviewer, which fold it or compose the steps its
review is built from.

Four rules hold the files apart, for every production file under `src/`
(tests and test helpers may import any file of any folder, so a test of
an early step can build its values with a later folder's helper):

- **A folder imports only folders before it**, beside `registry.ts`,
  `memo.ts` and other packages; never the package's own `index.ts`, by
  path or by the package's name, nor its own folder's index.
- **A file outside a folder imports from it only through its `index.ts`**,
  `src/index.ts` included. So a folder's index is its face to the folders
  after it, and every other file in it is internal: each index exports
  what the folders after it and `src/index.ts` read of it, and nothing
  only its own folder uses. Inside a folder a file imports its siblings
  directly.
- **`registry.ts` and `memo.ts` import no folder**, since every folder may
  import them.
- **No production file imports a test or a test helper.**

`src/folder-order.test.ts` checks them: the order is written there once, as
a list it also holds to name every folder of `src/`; every import is read
as TypeScript reads it (`ts.preProcessFile`: static, type-only,
side-effect and dynamic imports and re-exports, a specifier with no
extension, the package's own name); and an import that breaks a rule
fails the test with a line naming the file, the import and the rule.
With the folders ordered, no import cycle crosses a folder.

`src/index.ts` names the package's own names, folder by folder: a step one
folder hands the folders after it (`claimPicks`, `decodeFormat`,
`differencesOf`, `mergedOf`, `foldInMergeOrder`) is in that folder's index
but not the package's. Each folder below says what its index exports; the
package exports all of it but where the folder says otherwise.

A **resource** is a FHIR value in hand and a **record** the identity several
resources are copies of, so the plan is about records.

The import plan's files, in every folder, follow one rule. An **entity** owns its representation and
invariants: its type, constructors, accessors, predicates and its own
transitions, and it is exported as a namespace. An **operation** owns one
rule that could change without the entities changing: one verb, its argument
struct and private helpers beside it, exported flat. Entities never import
operations. Outside its own file nobody builds an entity with an object
literal or re-derives a decision it owns, so every decision is written in one
file. Tests sit beside the file whose behaviour they pin; the shared builders
are in `pipeline/plan/import-plan.test-helpers.ts`, built from entities alone but
for a plan's record references (`groupPlacedResources`), with
`pipeline/7-resolve/resolve-plan.test-helpers.ts` (a resolved plan),
`pipeline/7-resolve/generated-import.test-helpers.ts` (a generated import, its server
and a reviewer's steps over its plan) and
`pipeline/5-match/in-memory-server.test-helpers.ts` (an in-memory server, which can
refuse a kind of request or hold an answer, the test format and decoded
file sets), each in a folder no earlier than what it builds, so the tests
of earlier folders import them across the order.
`pipeline/7-resolve/reference-table.test-helpers.ts` is an oracle: it resolves a
resource by a reference table as four whole passes, one after another.

- `src/memo.ts` — **`Memo`**, the results of a pure function, each kept
  under the values it was worked out from (**`Key`**: an object first, then
  objects compared by identity and strings by value), so the same values
  give back the same object: **`make`**, **`getOrWorkOut`**. A memo is
  among the only mutable values of the module that holds it, private to
  it. Every object of a key is held weakly and only its strings strongly,
  so a result lives as long as every object in its key does. Not exported
  from the package.
- `src/registry.ts` — the closed, compile-time **`formatRegistry`**:
  `{ har, 'lifelabs-pdf', dicom }`, each entry the format's `FileImporter`,
  checked with `satisfies` so per-format concrete types survive without casts
  and a format missing a field fails to compile here. **`FormatRequirements`**
  (internal) reads what each entry's decode requires back off it (`never` for HAR and
  DICOM, `PositionedTextExtractor` for LifeLabs), **`DecodeRequirements`** is
  their union, and **`BoundFormat<K>`** is one format's importer with its own
  settings, tag and requirement. **`isSourceFileOf(kind, resource)`** says
  whether a resource is a format's own source file, the `DocumentReference`
  Place minted for a picked file (`PickedFile.isSourceFile` under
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

### `src/batch/` — Batch

Takes the picker's `PickedFile.NamedBytes`; gives a `ClaimedPicks`, the
picks each format claimed, each with its id. Its index exports
`claimPicks`, `claimedEntries`, `unrecognizedFileOf`, `ReadRegistry` and
`UnrecognizedFile`; the package exports `UnrecognizedFile` and
`ReadRegistry`, the type `readBatchCopies`, `rereadFormatCopies` and
`importWithSuggestions` take, so a caller can name the registry it hands
them.

- `claim-picks.ts` — the read half's claiming, as pure functions over a
  **`ReadRegistry<R>`** (`format`, `detect` and `decode` of each format's
  `FileImporter`, its decodes requiring `R`, and the `sourceFileFormat`,
  `linkSourceFile` and `linkToSourceFiles` Place reads — deliberately not the whole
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
  `identifyPick` (the first claiming detector, via
  `FormatDetector.claiming`) is exported from its module alone, not from
  the index; `claimPicks` and the rest are in the index, for
  `read/`, `pipeline/2-decode/` and `state/`, and **not** in the package's: the shell
  drives the whole read, never a leg of it.

### `src/decode/` — Decode

Takes the picks one format claimed and every format's settings; gives what
the import step it is handed makes of that format's decode. Its index
exports `decodeFormat`, for `read/`; the package exports nothing of it.

- `decode-format.ts` — **`decodeFormat`** runs one format's `decode` on the
  picks it claimed under its own settings (generic in `K` so `registry[kind]`
  and `settings[kind]` stay correlated with no per-format `Match` branch),
  then the import step it is handed, which gets the format's registry entry
  (`ReadRegistry<R>[K]`) beside what it decoded: `fileCopiesOf` in
  `readBatchCopies` and `rereadFormatCopies`, which reads of the entry the
  `PlacingFormat` it requires. **Not** in
  the package's index: the shell drives the whole read, never a leg of it.

### `src/place/` — Place

Takes one format's decode; gives its copies of records, file set by file
set (`FormatCopies`). Exports `FileSetOrigin`, `PlacedResource`,
`PlacingFormat`, `fileCopiesOf`, `FileSetNotes` and `FormatCopies`.

- `place-decoded.ts` — **Place**'s steps, which the import
  plan's copies (`fileCopiesOf`) run over each file set of a format's
  decode, reading the **`PlacingFormat`** off the format's importer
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
- `file-copies-of.ts` — **`fileCopiesOf(importer, decoded)`** reads one
  format's decode as `PlacedResource`s, file set by file set, through Place's
  steps: each set's source files minted (`mintSourceFiles`), its records placed
  (`DecodedFileSet.placedRecordsOf`: placeholders added, dispenses filed) and
  put in their rows under the ids placing decided with their references as
  decoded (`DecodedFileSet.placedRowsOf`), then linked and stamped
  (`linkAndStamp`), so a format's hooks see the ids they read and `meta.source`
  is the set's representative. No reference between a set's records is resolved:
  where it lands is the reviewer's choice of the record it names. The copies are
  each set's source files (`PlacedResource.fromSourceFile`), then its records
  (`PlacedResource.fromPlacedRow`). It never fails: its result,
  **`FormatCopies<TFormat>`** `{ format, files, copies, notes,
  unreadableFiles }`, its decode's format beside what it read, holds the
  picked files the format claimed (`files`, as its decode's
  `FormatDecode.Decoded` has them, every one whether it was read or not),
  which reading the format again decodes, and its notes file set by file
  set (**`FileSetNotes`** `{ origin, notes }`, one per set whose decode
  noted something), so the page shows each set's notes in its own
  section. It reports a set Place cannot
  finish (`finishEachFileSet`: a source file that
  cannot be minted, a placeholder its schema rejects,
  `FileImporter.SourceFileNotFound` from a hook) as an unreadable row per
  picked file of the set, after the decode's own, and keeps the other sets'
  copies and notes.
- **`FileSetOrigin`** (`file-set-origin.ts`) — `{ format, pickedFiles }`, the file set a copy came
  from. **`fromFileSet(format, fileSet)`** and
  **`fromPickedFiles(format, pickedFiles)`** (the origin of the set of
  those picked files, which the import plan page gives a file its format
  could not read); **`equivalence`**, two origins
  being one set when `FormatDecode.makeId` gives their format and picked
  files one id; **`keyPrefixOf`**, the prefix every importer-assigned key of the set
  starts with (`FormatDecode.keyPrefix` of its first picked file).
- **`PlacedResource`** (`placed-resource.ts`) — one copy of a record from one
  file set, as Place finished it: its `origin`, importer-assigned key, title,
  `isPlaceholder`, the resource detached, `sourceUrl` and its **`ProvisionalId`**, the
  id Place gave it: **`Derived`**, the same on every import,
  from the key of a record keyed by identifier or from a source file's content,
  or **`Minted`** for a decoded record with no key identifier. Not
  `importer-fundamentals`' `ProvisionalId.Type` (imported as
  `DecodedRecordProvisionalId`), a decoded record's provisional id with its
  key, because a source file's id has no key
  identifier yet is as stable as the id of a record keyed by identifier; a
  decoded record's `PlacedResource.ProvisionalId` is its fundamentals
  `ProvisionalId` without the key.
  **`fromPlacedRow(origin, row)`** (a `DecodedFileSet.PlacedRow`, linked
  and stamped) and **`fromSourceFile(origin, pickedSourceFile)`** build
  one, composing its importer-assigned key, which is unique within the batch;
  **`hasDerivedProvisionalId`**; **`provisionalLiteralOf`**, `<Type>/<id>` under its
  provisional id. The key of the record it is a copy of is Group's
  (`IncomingRecord.recordKeyOf`).

### `src/read/` — the read: Batch, Decode and Place

Takes the registry, every format's settings and a picked batch; gives a
`BatchCopies`, through `pipeline/1-batch/`, `pipeline/2-decode/` and `pipeline/3-place/`. Exports
`BatchCopies`, `copiesOf`, `readBatchCopies` and `rereadFormatCopies`.

- `read-batch-copies.ts` — **`readBatchCopies(registry, settings,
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
  `claimPicks` gave them, so every importer-assigned key, and every record key built
  on one, comes out as before. The files live on the entry because it is the one value that says what the format read:
  a caller re-claiming them from the original picks would hold the picks
  beside the batch and claim them a second time.

### `src/group/` — Group

Takes the batch's placed resources; gives its records (`IncomingRecord`)
and the references between them (`RecordReferences`). Exports `RecordKey`,
`IncomingRecord`, `RecordReferences` and `groupPlacedResources`.

- **`groupPlacedResources(placedResources)`** (`group-placed-resources.ts`)
  — the step: `{ records, recordReferences }`. Placed resources under one
  `RecordKey` are one record, the records in the order of their first
  placed resources (`kitchen-sink`'s `groupInOrder`). It is the only place
  a record is made, and the only one that sees which placed resources a
  record was made of.

- **`RecordKey`** (`record-key.ts`) — what the plan addresses a record by, so one key covers
  every file's copy and survives a settings re-decode. Two kinds are
  values the source supplies: keyed by identifier, **`ByIdentifier`**
  `{ logicalReferenceKey }`, the `LogicalReference.Key` of a record with a
  key identifier (its `identifier[0]` under its type), and keyed by source
  URL, **`BySourceUrl`** `{ sourceUrl }`, for a record with no key
  identifier that a source served at a URL, so each file set's copy of one
  `Binary` is one record. Any other record is keyed by an importer-assigned
  key, **`ByImporterAssignedKey`** `{ importerAssignedKey }`: its copy's
  `importerAssignedKey`, which the importer assigns to this copy in this batch (the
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
- **`IncomingRecord`** (`incoming-record.ts`) — what the import says of
  one record, however many file sets brought it. It is flat:
  `{ key, resource, isPlaceholder, provisionalId, title, sourceUrl,
  listedUnder, broughtBy, provisionalLiterals, importerAssignedKeys }`.
  Nothing after Group reads a placed resource of the record.
  **`fromPlacedResources(key, placedResources)`** settles a record from
  the placed resources that are it, and owns which one the record is taken
  from, the one that prevails (`lastDecodedElseLast`): the last decoded
  one in plan order (one a file brought), else the last when every one is
  a placeholder. It gives
  `isPlaceholder`, `provisionalId`, `title`, `sourceUrl`, `listedUnder`
  (the `FileSetOrigin` the plan lists the record under) and `resource`,
  which carries as well every qualified identifier of every decoded
  placed resource (`fhir-r4`'s `IdentifierUnion.union`). Three
  fields hold what they all say: `broughtBy`, every file set that brought
  the record, each once (the per-set totals); `provisionalLiterals`,
  `<Type>/<id>` under each one's provisional id, how each file set's
  resources and a format's hooks name the record (a record keyed by its
  source URL has an id minted in each set); and `importerAssignedKeys`.
  **`mergeOrder`** (an `Order`) is the order the records merging into one
  kept record merge in: decoded records before placeholders,
  each group in plan order (a stable sort), since a placeholder is written
  only when something written names it and no other record's merge may
  wait on it. Plan order itself does not change.
  **`inMergeOrder(values, recordOf)`** sorts values by it, each group
  keeping the order the values came in, so plan order within it; it is the
  one way `suggestPlan` and `differencesInPlan` walk a plan in merge
  order. **`provisionalLiteralOf`** is `<Type>/<id>` under the record's
  own provisional id; **`literalReferenceIfDerived`** is that literal when
  the provisional id is `Derived`, where a server copy from an earlier
  import sits, so a record keyed by its source URL, its ids minted, has
  none. Readers of single fields: **`resourceOf`**, **`provisionalIdOf`**,
  **`titleOf`**, **`sourceUrlOf`**, **`isPlaceholder`**,
  **`resourceTypeOf`** and **`keyIdentifierOf`**
  (`DetachedResource.keyIdentifierOf` of its resource); and
  **`literalReferenceUnder(record, id)`**, `<Type>/<id>`.
- **`RecordReferences`** (`record-references.ts`) — **`Type`** `{ referrers, named, external }`:
  `referrers`, each record another record references by a logical
  reference beside the records holding one that names it, in plan order,
  each once, never the record itself; `named`,
  each logical reference by a qualified identifier a record carries that
  names a record of the import, beside its key (**`NamedRecord`**), one per
  identifier in the order the identifiers are first carried; and
  `external`, the distinct external references in record order: the
  unlinked references that point outside the import, since no record of it
  carries their identifier, which the server is asked about.
  **`make`**; **`isReferenced`** (it has a referrer) and **`referrersOf`**
  (none when nothing references it). `locateReferences` computes it.
- **`locateReferences(groupedRecords)`** (`locate-references.ts`) —
  the `RecordReferences` of an import, in one pass, from each record
  beside the placed resources that are it (`GroupedRecord`); only
  `groupPlacedResources` calls it. It decides once per
  identifier which record carrying it the identifier names (a decoded
  record beats a placeholder; among those
  left, the record keyed by that identifier wins; else the only one left;
  else none), which gives `named`; groups the logical references the
  records hold so each distinct one appears once (its first-seen value,
  as `kitchen-sink`'s `groupInOrder` groups); and gives each an outcome:
  **in the import** (one record named),
  **ambiguous in the import** (several carry its identifier and none is
  named: linked to none, the server not asked; see Known gaps) or **not in
  the import** (no record carries its identifier: the server is asked). A
  record's referrers are the records holding a reference that names it,
  other than itself, in plan order, each once, however many of its
  references name it, so one that only names itself is not referenced.

### `src/match/` — Match

Takes the records and the references that point outside the import; gives
the matched records (`MatchedRecords`): each record and each external
reference beside what the server holds of it. Exports `ExistingRecord`,
`MatchedRecord`, `MatchedExternalReference`, `MatchedRecords`,
`matchAgainstServer`, `noServer`, `Matcher`, `MatchFailure` and
`thatThrowsIfAnswersDifferFromInput`. Match is three parts, and only the
second sends anything:

- **`buildMatchQueries(records, externalReferences)`**
  (`build-match-queries.ts`) — takes the records and the external
  references (`RecordReferences.Type`'s `external`); gives their
  **`MatchQueries`** (`match-queries.ts`): for each record a
  **`RecordQuery`**, its search by its resource
  (`MatchQuery.fromResource(IncomingRecord.resourceOf(record))`) and the
  read of its derived provisional id (`derivedIdRead`,
  `IncomingRecord.literalReferenceIfDerived`; `None` when its id is
  minted), and for each external reference an
  **`ExternalReferenceQuery`**, the search for its target
  (`MatchQuery.fromLogicalReference`). Pure. **`searchesOf`** lists every
  search, the records' first; **`derivedIdReadsOf`** every read, in record
  order.
- **`askServer(queries)`** (`ask-server.ts`) — takes the queries; gives the
  server's **`ServerAnswers`** `{ candidates, serverRecordsUnderDerivedIds }`, each in
  the order asked: one `ResourceMatch.findCandidates` over every search,
  every grade, and one `readInBatch` of every derived id, sent at once
  (`Effect.all`, unbounded), since neither needs the other's answer. The
  grading, certain, probable or possible, is `fhir-r4`'s
  `findCandidates`' own: by identifier, then by name for a Patient or a
  Practitioner nothing was found for by identifier. Any failed search or
  read fails it (**`MatchFailure`**): a failed search is not "no match".
  The only Effect of the step.
- **`attributeAnswers(queries, answers)`** (`attribute-answers.ts`) — takes
  the queries and the answers; gives the `MatchedRecords`: the searches'
  answers split at the number of records, each record beside its
  candidates and, when it has a derived id, the next read's answer, each
  external reference beside its candidates. The answers are one per search
  and one per read by `fhir-r4`'s contract: `findCandidates` answers every
  query, and `readInBatch` every read, failing with `BatchReadRejected`
  for a read the batch-response holds no entry for. Pure.

- **`matchAgainstServer(records, externalReferences)`** (`matcher.ts`)
  composes the three. **`noServer`** is Match with no server: every record
  `MatchedRecord.unmatched` and every external reference
  `MatchedExternalReference.unmatched`, and nothing is sent. Both are a
  **`Matcher`**, how an import finds what the server holds of its records;
  `planImport` and the
  imports with no reviewer take one.
- **`thatThrowsIfAnswersDifferFromInput(matcher)`**
  (`that-throws-if-answers-differ-from-input.ts`) — takes any `Matcher`;
  gives a `Matcher` that answers as it does, and throws (dies,
  `Effect.dieMessage`), naming the first that differs, when its matched
  records or matched external references are not the ones asked, in
  order, by key. Verifying an answer is this function's alone: only a
  matcher with a mistake in it answers about other records, so it is a
  defect, not a `MatchFailure`.
- **`MatchedRecord`** (`matched-record.ts`) — **`Type`** `{ record,
  candidates, serverRecordUnderDerivedId }`: the incoming record, the
  server records `findCandidates` found for it in its order, best grade first,
  and the server record under its derived id, read for every record whose
  provisional id is derived. **`make`**; **`unmatched(record)`**, nothing
  found. **`serverCopiesOf`** is the one answer to which server records
  are the record: those found by identifier and the one under its derived
  id, each once by literal reference. **`probableLookAlikesOf`** is the
  look-alikes `suggestRecord` counts: the server records found by name
  graded `MatchGrade.mayNotNeedAdditionalReview`; a `possible` match is not
  one.
- **`MatchedExternalReference`** (`matched-external-reference.ts`) —
  **`Type`** `{ externalReference, candidates }`; **`make`**,
  **`unmatched`**; **`serverCopiesOf`**, its candidates found by
  identifier.
- **`MatchedRecords`** (`matched-records.ts`) — **`Type`** `{ records,
  externalReferences }`: one `MatchedRecord` per incoming record, in plan
  order, and one `MatchedExternalReference` per external reference, in its
  order, so no record's match is looked up by key. **`make`**;
  **`unmatched(records, externalReferences)`**.
- **`ExistingRecord`** (`existing-record.ts`) — an existing record an incoming record could merge
  into: **`Type`** `{ resource, knownBy }`, its server resource and how the
  plan knows of it, a **`KnownBy`**: **`MatchedBySearch`**
  `{ grade, evidence }` (the search's grade and what it was found by),
  **`FoundUnderDerivedId`** (the server holds it under the id Place derived
  for the record; no search found it) or **`ChosenByReviewer`** (nothing
  the plan read from the server offered it).

### `src/merging/` — how a record merges into a kept one

Not a step: the mechanics of one merge, knowing nothing of plans or
reference tables, which the plan, Suggest and Resolve use. Exports
`ComparableReferences`, `Difference`, `KeptRecord`, `differencesOf`,
`mergedOf` and `Merged`; the package exports all but `differencesOf`, a
step of `suggestRecord` and of the plan's differences
(`differencesFromKept`), and `mergedOf` and `Merged`, which what is
written for a kept record reads (`KeptRecordWrites.writtenOf`).

Merge vocabulary:

- A **merge** is an incoming record going into a record that is kept.
  Identity always merges: the kept record keeps its id, the incoming
  record's identifiers are added to it, and references to the incoming
  record land on it. Content merges only when fields are taken
  (`fieldsTaken`). So what the page labels `LinkToExisting` and `Update`
  are both merges.
- The **kept** record is the one that survives a merge, and the
  **incoming** record the one merged in. "Kept" is the merge role only:
  a record on the server is a **server** record, and the server record a
  merge goes into is the kept one.
- Copies of one record under one key are not a merge: which copy is the
  record is `IncomingRecord`'s decision.

- **`Difference`** (`difference.ts`) — one top-level field where an incoming record says
  something other than the kept record: **`FillsGap`** `{ field }` (the
  kept record has no value) or **`Overwrites`** `{ field }`, with **`is`**.
  It carries no value: callers read values from the two records by field
  name. `differencesOf` computes them.
- **`KeptRecord`** (`kept-record.ts`) — one server record beside the merges into it, in the
  order they are made, each a **`Merge`** `{ resourceMergedIn, fieldsTaken,
  isEdit }`, the resource merged in (the incoming record as reviewed, or
  that resource with its references resolved). **`make(kept, merges)`**;
  **`withMerge`**. **`asMerged`** is
  the record once its merges are made: the last edit's fields, else its
  own, with each later merge's taken fields laid over them, later ones
  winning, and its identifiers joined with every merged resource's, under
  its own id; the kept record itself, the same object, when no merge is
  an edit, takes a field or adds an identifier; and the same object each
  time for the same kept resource with merges of the same resources, each
  taking the same fields and an edit or not alike.
- **`mergedOf(keptRecord)`** (`kept-record-as-merged.ts`) — a kept record
  as merged, a **`Merged`** `{ resource, isChanged }`: the record once
  its merges are made, beside whether they change it (an edit, a taken
  field or an identifier it lacks), its identifiers worked out once for
  both, and the whole worked out once per kept resource and merges in the
  module's one memo. `KeptRecord.asMerged` is its `resource`.
- **`differencesOf(incoming, kept, comparable)`**
  (`differences-of/`) — the gap rule over two plain resources,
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
  `IdentifierUnion.missingFrom`. The same three arguments always give the
  same list. Beside it,
  **`ComparableReferences`** (its **`Type`** the map from each literal
  naming a record of the import to the literal it compares by) makes
  references compare by what they name:
  one with a type and a qualified identifier drops its literal, and a
  literal naming a record of the import (any of its copies' provisional literals,
  or a server copy's literal from `MatchedRecord.serverCopiesOf`) becomes the
  record's provisional literal; a literal several records claim names none. A
  reference that names its target by a literal or by a type and a
  qualified identifier compares without its `display`, FHIR's text
  alternative, so a stub written with a display reads the same as the
  import's reference without one; a reference that is only a display
  compares by it.

### `src/plan/` — the import plan

The plan the steps build and the reviewer changes, as a value, and the
machinery over it: the kept records its merges make, the one fold over it
in merge order, the differences a merge would make, and its choices carried
onto a plan read again. Exports `RecordChoice`, `Suggestion`,
`PlannedRecord`, `ImportPlan`, `KeptRecords`, `differencesInPlan`,
`DifferencesInPlan`, `possibleMergesOf`, `PossibleMerge`, `PossibleMerges`,
`carryChoices`, `CarriedChoices` and `foldInMergeOrder`; the package
exports all but `foldInMergeOrder`, which `suggestPlan` is a step over.

- **`RecordChoice`** (`record-choice.ts`) — **`MergeIntoExistingRecord`** `{ existing,
  fieldsTaken }` (the top-level fields taken from the import; none taken
  links), **`SaveAsNewRecord`** or **`DontAdd`**; **`takesNoField`** (a
  merge taking no field; an edit can still replace the content) and an
  **`equivalence`** (one server record by `fhir-r4`'s `sameStoredResource`,
  the same fields). Undecided is the absence of a choice. The three merges
  a reviewer moves between, from a record's `Difference`s with `existing`:
  **`mergeFillingGaps(existing, differences)`** (the fields that fill a
  gap, as `suggestRecord` suggests), **`mergeTakingEveryField(existing,
  differences)`** (every differing field) and
  **`mergeTakingNoField(existing)`** (a link).
- **`Suggestion`** (`suggestion.ts`) — **`Type`** `{ choice, reason }`, the choice `None`
  when the record is left undecided; **`Reason`**, a closed tagged enum
  with one reason per rule of `suggestRecord`, in rule order
  (`SeveralIdentifierMatches`, `OneIdentifierMatch`, `NoMatch`,
  `NameMatchReferenced`, `NameMatchNotReferenced`), none with a payload,
  with its constructors. A server record under the id Place
  derived for the record counts for the identifier reasons too, until
  #1467. Whether fields differ is no part of a reason: it is read from
  `differencesOf`. **`make(choice, reason)`**; **`needsDecision(reason)`**
  (`NameMatchReferenced` and `SeveralIdentifierMatches`).
- **`PlannedRecord`** (`planned-record.ts`) — **`Type`** extends `MatchedRecord.Type` with
  `{ suggestion, chosen, edit }`: the `IncomingRecord` whole, its candidates
  and the server record under its derived id, as Match gave them.
  **`make(matchedRecord, suggestion)`** (nothing chosen or edited), **`effectiveChoice`** (the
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
  first kept): its candidates in the search's order, best grade first,
  `possible` ones included though no suggestion counts them; then the
  record under its derived id when no candidate is it; then the existing
  record the reviewer's own choice (`chosen`) merges into when none of
  those is it, `ChosenByReviewer`.
- **`ImportPlan`** (`import-plan.ts`) — **`Type`** `{ records,
  recordReferences, comparableReferences, matchedExternalReferences,
  freshIds }`, the records in plan order beside the references between them
  (the `RecordReferences` they were suggested with, which depend on the
  records alone, so `landReferences` and the page read them off the plan),
  how their references compare (the `ComparableReferences` they were
  suggested with, which depend on what Match gave alone, so every
  difference in the plan is measured by them), each external reference
  beside the server records found for its target, one per
  `recordReferences`' external reference, as Match gave them, and the
  **fresh ids**: by its key, one id for each record a server record sits
  under its derived provisional id, the id it is saved as new under.
  **`make({ records, recordReferences, comparableReferences,
  matchedExternalReferences })`** takes the comparable references of the
  records (`ComparableReferences.of` them), the ones their suggestions were
  measured with, and draws no fresh id; **`drawFreshIds(plan, mintId)`**
  gives the plan its fresh ids, drawn once each in plan order, as
  `planImport` and the test builders do; **`freshIdOf`** reads one, and
  throws for a record that needs one when the plan holds none.
  **`withRecords(plan, records)`** puts its records, maybe with other
  choices, in place, keeping the rest (`carryChoices`). **`get`**,
  **`choose(plan, keys, choice)`**, **`reset(plan, keys)`** and
  **`setEdit`** each make a planned record's own transition on the records
  it names.
- **`KeptRecords`** (`kept-records.ts`) — every server record the import's records merge
  into, each a `KeptRecord`, in a `HashMap` by its stored literal. A
  **`MergingRecord`** `{ planned, resourceMergedIn }` is a planned record
  beside the resource it merges in by its choice: **`asReviewed(planned)`**
  merges its reviewed resource, as the fold does, and `resolvePlan` its
  resolved one. **`fromRecordChoices(mergingRecords)`**
  builds the collection whole: the records put in merge order
  (`IncomingRecord.inMergeOrder`), each effective choice that merges into
  a server record kept, grouped by that record; `resolvePlan` calls it.
  **`withRecordChoice(keptRecords, mergingRecord)`**, from **`empty`**,
  adds one record's merge after those already made, for `foldInMergeOrder`
  alone. **`asMergedIn(keptRecords, existing)`** reads one server record
  as merged, itself when nothing merges into it.
- **`foldInMergeOrder(values, step)`** (`fold-in-merge-order.ts`)
  — the one walk of a plan in merge order (`IncomingRecord.inMergeOrder`)
  over values that each hold their `record`: each record's `step` is
  handed the kept records as the merges of the records ahead of it leave
  them, and gives its result beside the record as planned, whose merge by
  its effective choice, its resource as reviewed (`KeptRecords.asReviewed`),
  the records after it see made (`KeptRecords.withRecordChoice`); the
  results come back in plan order.
  `suggestPlan`, the plan's differences (`possibleMergesOf`,
  `differencesInPlan`) and `carryChoices` are steps over it.
- `differences-in-plan.ts` — what merging a record of a plan into an
  existing record would change given the choices made so far: the record
  as reviewed (`PlannedRecord.reviewedResourceOf`) against the existing
  record as the records ahead of it in merge order leave it, each merging
  by its effective choice with its reviewed resource; the record itself
  and the records after it never contribute. References compare by the
  plan's comparable references, as `suggestPlan` compares them. Each is a
  **`DifferencesInPlan`** `{ incoming, kept, differences }`, the two
  records as they are, so the page reads field values, and the identifiers
  the merge would add (`IdentifierUnion.missingFrom`), from them.
  **`possibleMergesOf(plan)`** works them out for every record that has an
  existing record (`PlannedRecord.existingRecordsOf`), in one fold over the
  plan (`foldInMergeOrder`): **`PossibleMerges`**, by record key, each a
  **`PossibleMerge`** `{ existing, knownBy, inPlan }`, in the order of the
  record's existing records; a record with none has no entry. A possible
  merge is the same object for the same existing record, the same way the
  plan knows of it, and the same incoming resource, kept resource and
  differences, and a record's list the same array for the same possible
  merges in the same order; the map is a new one per plan. So after one
  record's choice, a record whose resource as reviewed, existing records
  and kept records as the records ahead of it leave them are as they were
  keeps its list. The page holds them. **`differencesInPlan(plan, key, existing)`** is the
  single-pair form on the same fold, for a server record that need not be
  among the record's existing records (one the reviewer picked), `None`
  when the plan holds no record under `key`: the page's `chooseExisting`
  then changes nothing and the picker previews nothing. **`differencesFromKept`** is the step both,
  and `carryChoices`, take. Their tests pin, as a property over reviewed
  plans with edits, that `possibleMergesOf` gives every pair what working it
  out with no fold gives (the records ahead taken from the plan sorted
  whole, their kept records built whole), that the single-pair form gives
  `None` for a record not in the plan, and that after one record's choice a
  record whose kept records it leaves as they were gets the same objects
  back, its list of possible merges the same array, while one whose kept
  record a record ahead of it changed gets a new list.
- **`carryChoices(previous, next)`** (`carry-choices.ts`) — the
  reviewer's choices on `previous` carried onto `next`, a plan of the same
  batch read again under other settings, as **`CarriedChoices`** `{ plan,
  notCarried }`. Only a reviewer's choice (`PlannedRecord.chosen`)
  carries, by record key: a record `previous` has no choice for, or only
  `next` has, keeps its suggestion, and a choice for a record only
  `previous` has is not carried, its key in `notCarried` (a setting that
  changes a record's key, a health card province changing a Patient's
  identifier, makes it another record). Save as new and don't add carry as
  they are; a merge carries its server record as `next` found it, when
  `next` lists the same server record for the record
  (`sameStoredResource` over `PlannedRecord.existingRecordsOf`: its
  candidates and the record under its derived id), else the reviewer's own,
  which stays a `ChosenByReviewer` existing record, and, of its fields
  taken, only those still differences from that server record in the
  carried plan (`differencesFromKept`), so a field that no longer differs
  never turns a link into an update. A record's differences depend on the
  records ahead of it in merge order, so the choices carry in merge order,
  a step, `carryNext`, over the plan's one fold (`foldInMergeOrder`): each
  record's differences are then those of the plan returned, whose fresh
  ids and comparable references are `next`'s. A reviewer's
  edit does not carry. Its tests pin, as properties, that a plan whose
  merges take only their differences carried onto itself is unchanged,
  that every carried merge takes only fields that differ, that only choices carry and gone records' choices are named in
  `notCarried`, and that a record stays
  changed or unchanged when its suggestion and choice carry as they were;
  and, as examples, a key that changes, a merge rebound to the server
  record as read again, and a hand-picked server record kept.

### `src/suggest/` — Suggest

The rules: takes the matched records and the record references; gives the
plan, each record planned with its `Suggestion`; and the plan of an
import's copies, through Group, Match and the rules. Exports `suggestPlan`
and `planImport`; `suggestRecord` is a step of `suggestPlan`.

- **`suggestRecord(facts)`** (`suggest-record.ts`, its
  **`SuggestionFacts`**: the matched record, whether it is referenced, the kept records merged into so far and the
  comparable references) reads as the rule list: several server copies
  leave it undecided (`SeveralIdentifierMatches`); one is merged into
  (`OneIdentifierMatch`), taking the fields whose difference fills a gap
  (`RecordChoice.mergeFillingGaps`); no look-alike
  (`MatchedRecord.probableLookAlikesOf`, so a `possible` match never counts) saves
  it as new; look-alikes of a record another incoming record references
  pre-select the one look-alike, or leave several undecided; look-alikes of
  one nothing references save it as new.
- **`suggestPlan(matchedRecords, recordReferences)`**
  (`suggest-plan.ts`) suggests every record in merge order, its references
  compared by `ComparableReferences.of` the matched records, and returns
  the plan (`ImportPlan.make`), its records in plan order beside the record
  references, those comparable references, the ones every suggestion was
  measured with, and the matched external references, no fresh id drawn
  yet.
  It is a step, `suggestNext`, over the plan's one fold in merge order
  (`foldInMergeOrder`), each suggestion reading the merges suggested before
  it, so a record merging into a server record one ahead of it merges into
  is compared with it as merged so far: a gap two records could fill is
  suggested to the decoded one, never to a placeholder the write may drop.
- `plan-import.ts` — **`planImport(copies, matcher, mintId?)`** groups the
  copies into records and finds the references between them once
  (`groupPlacedResources`, by `RecordKey`: so two file sets bringing one
  record by its key identifier, or one `Binary` at one source URL, plan it
  once), matches them with `matcher`
  (`matchAgainstServer` or `noServer`), suggests the plan (`suggestPlan`)
  and draws a fresh id from `mintId` (`randomResourceId` outside tests) for
  each record a server record sits under its derived id
  (`ImportPlan.drawFreshIds`).
  The plan is of the records it was asked about: it runs the matcher
  through `thatThrowsIfAnswersDifferFromInput`, so a matcher that answers
  about other records is a defect. Its tests pin that
  a re-import is the same as existing: replaying what a first import
  through the plan wrote (`resolvePlan`, then
  `ImportWrite.of`), every record's reason is `OneIdentifierMatch` and
  `differencesInPlan` finds no difference from the server record it merges
  into.

### `src/resolve/` — Resolve

Takes an `ImportPlan`; gives its `PlanResolution`, the `ImportWrite` the
shell sends and the `PlanTotals`. Exports `PlanTotals`, `ReferenceTable`,
`PlanResolution`, `ImportWrite`, `resolvePlan` and `countTotals`;
`landReferences` is a step of `resolvePlan`.

- **`ReferenceTable`** (`reference-table.ts`) — where a reference to each record lands, by every
  spelling the plan's copies name a record by. A **`Target`** is
  **`Literal`** `{ literalReference }` or a name-only **`Stub`**
  `{ resourceType, keyIdentifier, display }` (its `type`, `identifier`
  and `display`, no literal; `keyIdentifier` is `None` for a record with
  no key identifier, and `display` is `None` when there is nothing to
  show). **`make({ logicalReferences, provisionalLiterals,
  sourceUrls })`** builds the table from each spelling beside its target,
  as labelled entries (`{ logicalReference, target }`,
  `{ provisionalLiteral, target }`, `{ sourceUrl, target }`), the literal ones
  of logical references and source URLs as a `fhir-r4-adoption`
  `LiteralReferenceMap`. **`literalReferenceFor(table, logicalReference)`** is
  the literal a logical reference lands on, `None` for a stub or no
  target. **`resolve(table, resource)`**, a plain function: a
  reference by a record's provisional literal lands on the target's literal, or
  becomes a stub by the record's type and key identifier (by its type
  and display alone when it has none, so no literal to a record not
  written survives); a logical reference to a stub gets the stub's display, when
  there is one, if it has none of its own; a logical reference, an
  `Attachment.url` or a literal spelling a source URL with a literal target
  is made literal (as `resolveReferences` makes it); `meta.source`, read and stamped
  through `MetaSource` (`sourceOf`, `stamp`), follows its source file to a
  literal; every other reference stays. Each kind of place has one rule
  for what it lands on (a reference's, applied by provisional literal, then
  stub display, then literal; an `Attachment.url`'s; `meta.source`'s), and
  the resource is walked once over its references, the ones inside an
  identifier a stub fills in included, and once over its attachments. Each
  resource's last resolution, one per resource, is remembered beside the
  places its walk met: the same resource whose places all land on what
  they landed on when it was last resolved, by any table, gives the same
  resolved object. The four passes it is the
  composition of are the test oracle.
- `collected-references.ts` and `logical-reference-of.ts` (not exported)
  — `collectedReferencesOf(resource)`, `ResourceReferences.collect`'s
  answer, the same array each time for the same resource; and
  `logicalReferenceOf(heldReference)`, `LogicalReference.tryFromReference`'s,
  the same value each time for the same reference. The reference table,
  the kept records' links, the written literals and the resolved records
  read through them.
- **`KeptRecordWrites`** (`kept-record-writes.ts`, not exported) — what is
  written for the kept records once a reference table lands their links.
  **`writtenOf(table, keptRecord)`** is what is written for one: its record
  as merged (`mergedOf`) with each of its unlinked references (a type
  and a qualified identifier, no literal) given the literal the plan's
  `ReferenceTable` lands it on (`ReferenceTable.literalReferenceFor`),
  keeping the reference's `type`, `identifier` and `display`. Links are
  always added, as identifiers are, whatever fields are taken, and nothing
  the kept record says is replaced. It is `None` when no merge takes a
  field, edits it or adds an identifier it lacks and no reference gains
  its link; a display alone writes nothing. The links are decided first,
  one per unlinked reference the table lands on a literal, by its path,
  then laid on; the same record as merged with the same links gives the
  same write, the same object.
  **`writesOf(table, keptRecords)`** is what is written for each of a
  plan's kept records (`KeptRecords`) that is written (**`Writes`**),
  worked out once per kept record, and **`writeFor(writes, existing)`**
  reads one.
  **`writesWithMergesAfter(table, earlier, earlierWrites, later)`** is
  what is written once `later`'s merges are made after `earlier`'s,
  reusing `earlierWrites` for every kept record `later` makes no merge
  into; `resolvePlan` calls it with its decoded records, then its
  placeholders.
- **`PlanResolution`** (`plan-resolution.ts`) — **`Type`**, the resolved records, one
  **`ResolvedRecord`** per planned record, in plan order: its `planned`
  record, its `label`, the `id` it is written under or links to (`None`
  when not added or undecided), its `resolvedReferences` (every reference
  of the record as reviewed, once resolved) and what is `written` for it
  (records merging into one server record share its one write). Totals and the
  write map over that list; nothing joins it by key. The same planned
  record, label, id, resolved resource and write give the same
  `ResolvedRecord`, the same object. Its **`Label`**
  (**`LabelSchema`**, whose literals are **`labels`**) is
  `PlannedRecord.Label` plus **`Unneeded`**: a placeholder that
  nothing written names, whose choice would otherwise have
  written something (saved it as new, or added a field, an edit, an
  identifier or a link to the server record it merges into), so nothing is
  written for it. **`makeRecord(landed, written)`** labels a
  record by what happens to it: one that merges into a server record is `Update`
  when something is written for that server record (a taken field, an
  edit, an identifier or a link it gains) and `LinkToExisting` when
  nothing is, any other by its choice; **`makeUnneededRecord(landed)`** labels it
  `Unneeded` and writes nothing, each from a **`LandedRecord`**
  `{ planned, id, resolved }`, a record of the plan once its references
  have landed.
- **`ImportWrite`** (`import-write.ts`) — **`Ready`** `{ resources }`, one transaction, each
  resource once in plan order (the first written under its literal
  reference), or **`Blocked`** `{ undecided }`, the keys
  of the records with no choice, in plan order. **`of(resolution)`** is
  the one way to build one; **`isNothingToImport`**, a ready write of
  nothing; **`match`**.
- **`PlanTotals`** (`plan-totals.ts`) — **`Counts`** `{ byLabel, needsDecision }`: the
  resolved records under each `PlanResolution.Label`, every label present,
  and those listed under Needs a decision; how many records there are is
  **`recordsOf`** (their sum) and how many are open the count under `Open`.
  A record nothing is written for though its choice would write something
  counts under `Unneeded`, never `Create` or `Update`. **`makeCounts`** fills a
  label no record has with zero. **`FileSetCounts`** `{ origin, counts }`,
  built by **`makeFileSetCounts`**; **`Type`** `{ overall, fileSets }`,
  built by **`make`**.
- **`landReferences(now, plan, ids)`** (`land-references.ts`) —
  where a reference lands for each choice, as a `ReferenceTable`; a plain
  function of the instant it is given. A record saved as new or merged
  into a server record lands on a literal to it under its id (`ids`); one
  not added on a stub, shown by the reference's own display, else, for a
  Patient or a Practitioner, the name the person goes by at `now`
  (`HumanName.displayName`; which records have a name to show is this
  operation's rule, `stubDisplayOf`), else, for a record with no key
  identifier, its title, else with no display (never the title of a
  record keyed by identifier, which is the literal it would be written
  under); one with no choice nowhere, so its references stay logical. A
  stub names the record by `IncomingRecord.resourceTypeOf` and
  `IncomingRecord.keyIdentifierOf`. Each record's
  target is reached by a logical reference that names it
  (the plan's record references' `named`; an ambiguous one
  lands nowhere), by the provisional literal of each of its copies, and by the
  URL a source served it at, so a `Binary` not added goes back to its
  source URL. An external reference lands on the one
  server record found for it by identifier, read off the plan's matched
  external references (`MatchedExternalReference.serverCopiesOf`).
- **`resolvePlan(plan, now)`** (`resolve-plan.ts`) — the
  plan resolved at `now`, the instant a stub's name is read at: a plain
  function, so one plan at one instant always gives the same resolution,
  every step under it a plain function too, its parameters
  running from what changes least to what changes most. In order: each
  record that is written or linked gets its id (a server record's for
  merge into existing, the provisional id for save as new, or the fresh id
  the plan holds for it, `ImportPlan.freshIdOf`, when a server record sits
  under the provisional id); `landReferences` says where a reference to each lands;
  each record as reviewed (`PlannedRecord.reviewedResourceOf`), its edit
  or its resource, is resolved by that table (a
  `PlanResolution.LandedRecord`), the records split once into decoded
  records and placeholders; the decoded records' writes are worked out and
  a placeholder is left out unless one of them names it by literal
  reference; each server record the remaining records merge into is
  written once, the decoded records' write reused unless a placeholder
  not left out merges into it, when its merges are made after theirs
  (`KeptRecordWrites.writesWithMergesAfter`); and each record is resolved in
  plan order. What each choice writes: save as new,
  the resolved resource under its id; merge into existing, its kept
  record's write, shared by every record merging into it, with their
  merges made in merge order, as the suggestions assumed, an edit
  replacing its content whole, the incoming records' identifiers always
  added and its unlinked references linked where the table lands them on
  a literal, nothing when no merge writes anything; don't add, and no
  choice, nothing. A record that is left out has nothing written and its
  merge is not made; it is `Unneeded` when its choice, made alone, would
  have written something, else labelled by its choice (a placeholder
  that merges into a server record and has nothing to add stays
  `LinkToExisting`). What a caller may rely on coming back as the same
  object: a record's resource as reviewed whose places all land as they
  did when that resource was last resolved is the same resolved resource
  it was then; a record saved as new with the same resolved resource and
  id, the same written resource; a server record with the same merges,
  the same record as merged, and with the same links too, the same write;
  and a record with the same planned record, label, id, resolved resource
  and write, the same `ResolvedRecord`. So once one record's choice
  changes, a record that neither names it nor shares a server record with
  it is the same object it was, but for a placeholder it names, whose
  label and write follow whether a written record still names it (one
  saved as new whose namer is no longer added is `Unneeded`, a new
  object). Only a resource's last resolution is kept: after a choice
  changes and changes back, a record naming that record is a new object,
  equal to the one before. `resolve-plan.resolved-again.test.ts` holds the
  resolution after a generated reviewer's steps over a generated import to
  the one a fresh instance of the module gives, every memo empty, and pins
  those objects.
- **`countTotals(resolution)`** (`count-totals.ts`) — the counts
  overall and per file set, grouping the resolved records by label; a
  record two sets bring counts in each set's line, once however many
  copies it brings, the sets (one per `FileSetOrigin.idOf`) in the order
  they first bring a record.
- `import-write-links.test.ts` runs two imports through `fileCopiesOf`,
  `planImport`, `resolvePlan` and `ImportWrite.of`, the second against the
  server the first wrote: a server record's reference the first left
  unlinked (a stub for a record not added, or a reference to a record in no
  file) is linked when the second brings its target, and the referrer reads
  `Update`.

### `src/write/` — Write

The write is sent by the import's work (`state/`'s `runWork`) as one FHIR
`transaction`, `fhir-r4`'s `persistTransactionBundle`, every entry landing
or none; it never fails, a round trip with no readable answer being an
outcome of `NO_RESPONSE_STATUS`. This folder reads the answer: it takes
every entry's `BatchEntryOutcome` and gives why a write that was sent did
not end in an import. Exports `WriteFailure`.

- **`WriteFailure`** (`write-failure.ts`) — **`Type`**, `Refused
  { outcomes }` when the server answered and refused the transaction, so
  nothing was written, or `Unanswered` when no readable answer came back,
  so it may have been written. **`fromOutcomes(outcomes)`** reads a sent
  write's outcomes: `None` when every one is ok, `Unanswered` when any is
  `NO_RESPONSE_STATUS`, else `Refused`; **`match`** and **`Unanswered`**.

### `src/state/` — an import's state

The state of an import as the page holds it, the one value the person's
events and the reports of its work change. Exports `ImportState`,
`ImportEvent`, `Work`, `runWork`, `RunWork`, `WorkEnvironment`, `Review`
and `SettingsStatus`, and `importCopiesWithSuggestions`,
`importWithSuggestions`, `SuggestedImport`, `SuggestedWrite`,
`UndecidedRecord` and `UndecidedRecords`. The imports with no reviewer fold
the state's events or compose the steps its review is built from, so they
sit here, after every step they run. What the state holds is private to
the folder:
`inside.ts` (the representation: every format's settings as last set, the
generation of the last work started, and the phase, a `HeldPhase`, each
phase that awaits work holding the `Work` as it was started, and the one
empty list of choices not kept), the phase's reducer (`apply-to-phase.ts`), `review.ts`'s builder
and `performWork` are not exported from its `index.ts`, so the
representation and the caches the queries keep can change without a
caller changing.

- **`ImportState`** (`import-state.ts`) — **`Type`** is opaque: an
  interface whose one field sits under a symbol `state/` does not export.
  **`initial(settings)`** is a fresh import choosing files;
  **`apply(state, event)`**, the one reducer, sets the settings a
  `SettingsChanged` sets, moves the phase on (`applyToPhase`) and keeps the
  highest generation yet (after starting over no phase awaits work, and the
  next must still run under a generation no earlier report carries); it
  gives `state` itself when nothing changes. Every query answers the same
  object for the same state, so a component or an effect can depend on what
  it answers: `phaseOf` and `reviewOf` work theirs out once per state (a
  private `WeakMap` each); `filesReadOf` and
  `settingsAsSetOf` answer the same object for as long as what they answer
  is the same, a choice made meanwhile included (private `WeakMap`s keyed
  by what they answer from), so a page can offer them to components a
  choice should not render again; and the others answer values the state
  holds. The queries: **`phaseOf`** (a **`Phase`**: `ChoosingFiles`,
  `Reading`, `ReadFailed`, `Reviewing`, `Importing` or `Imported`, the last
  three with the `review`), **`reviewOf`** (`None`
  before a plan; the same `Review` while the plan is, a settings change or
  a read again under way included), **`filesReadOf`** (a **`FilesRead`**,
  the review's `batchCopies` and `readAt`; `None` before a plan; a new one
  once a read again lands), **`settingsAsSetOf`** (a **`SettingsAsSet`**:
  every format's `settings` as set and whether the plan under review was
  read under them, its `status`; `None` before a plan; the settings a read
  runs under are its work's), **`writeFailureOf`** (while reviewing after
  a write was sent), **`choicesNotKeptOf`** (one empty list whenever no
  choice is unkept, outside reviewing included) and
  **`pendingWorkOf`**, the work the state asks for: the same object for as
  long as the state awaits the same work, a choice during a read again
  included, so the effect that runs it depends on it alone.
  What each event does: picking no files nothing; picking files reads them
  under the settings as set (`Reading`), the read landing reviewing with
  nothing read again, no write failure and no choice not kept, or failing
  `ReadFailed`. A choice, a reset or an existing record picked is taken only
  while reviewing, a read again under way or not, and clears the choices not
  kept; an existing record picked merges the record into it taking the
  fields that fill a gap (`RecordChoice.mergeFillingGaps` over
  `differencesInPlan`), and changes nothing when the plan no longer holds
  the record. The last write's failure stays through later choices,
  resets and reads again. A settings change always sets the settings, and
  while reviewing reads again every format whose settings differ from
  those the review was read under, the plan under review staying; a read
  again asked for does the same. When it lands, the choices are carried
  from the plan under review as it is then (`carryChoices`) and the keys
  not carried kept as the choices not kept; when it fails the plan and the
  settings stay, so the status reads not applied. Import is taken only
  while reviewing with nothing read again and a ready write that writes
  something (`Importing`): every entry accepted ends `Imported`; a refusal,
  or no answer (`Unanswered`), goes back to reviewing with that failure.
  Starting over keeps only the settings. Work an event starts runs under
  the generation after the last, and a report is taken only while the
  phase awaits that work under the report's generation, so a report a
  later event overtook changes nothing.
- **`ImportEvent`** (`import-event.ts`) — **`Type`**, a `Data.TaggedEnum`
  of what happened: the person's `FilesPicked { picks }`,
  `SettingsChanged { format, settings }` (built by its generic constructor
  alone, so a format's settings have its own type), `ReadAgainAsked`,
  `ChoiceMade { keys, choice }`, `ChoicesReset { keys }`,
  `ExistingRecordPicked { key, existing }`, `ImportAsked` and
  `StartedOver`; and the reports of work, each with its `generation`:
  `ReadLanded { batchCopies, plan, readAt }`, `ReadFailed`,
  `ReadAgainLanded { batchCopies, plan }`, `ReadAgainFailed`,
  `WriteAnswered { outcomes }` and `WriteUnanswered`.
- **`Work`** (`work.ts`) — **`Type`**: `ReadPicks { picks, settings }`,
  `ReadFormatsAgain { batchCopies, formats, settings }` or
  `SendWrite { resources }`, each with the `generation` it is started
  under; **`Read`** is the two reads. **`failureMessageOf`** is what the
  log says when a piece did not finish, **`failureReportOf(work)`**
  the event that reports it.
- **`runWork(environment)`** (`run-work.ts`) — the effectful step: a
  **`WorkEnvironment`** `{ registry, matcher }`, what differs between the
  page and a run with no reviewer, gives a **`RunWork`** that runs a piece
  and gives the event reporting it under its generation. It runs
  `performWork` (internal: the work done, failing with what the matcher
  fails with and logging nothing, which `importWithSuggestions` does its
  read with): a read (`readBatchCopies`, at the clock's instant) or a read
  again (`rereadFormatCopies` of each format asked) planned with
  `planImport`, or the write sent (`persistTransactionBundle`). `runWork`
  never fails: a failure, a defect included, is logged with
  `Effect.logError` and reported as the work's failure. Read work requires
  what the environment requires; a write the FHIR client besides (the
  overloads say so, so a run with no server needs no client).
- **`Review`** (`review.ts`) — the plan under review: the batch as read
  and the settings it was read under, the `plan`, its `resolution` at
  `readAt` (the instant the files were first read), its `totals`, `write`
  and `possibleMerges` (`possibleMergesOf`), built once per plan under
  review.
- **`SettingsStatus`** (`settings-status.ts`) — `Applied`, `Rereading` or
  `NotApplied { formats }`, derived (by `settingsStatusOf(review,
  isRereading, settings)`, private to `state/`) for `settingsAsSetOf`.

- `import-with-suggestions.ts` — an import with no reviewer.
  **`importWithSuggestions(registry, settings, picks, matcher)`** is the
  page's import with no reviewer: an import's state (`ImportState`)
  started under `settings`, the picks picked, its read run by `runWork`
  with `registry` and `matcher` and reported, and the write of the plan it
  then reviews read: every suggestion taken, the plan resolved at the
  instant the picks were read. No picks import nothing; a read that failed,
  a failed match included, dies with its cause, which `runWork` logged.
  **`importCopiesWithSuggestions(copies, matcher)`**, for copies placed
  already (one format's `fileCopiesOf`), is a direct composition of the
  steps the state's review is built from: it plans them with `planImport`,
  matched by `matcher`, takes every suggestion, resolves the plan
  (`resolvePlan`) at the clock's instant, read once, and writes it
  (`ImportWrite.of`), giving a
  **`SuggestedWrite`**, the resolution and the transaction's resources in
  plan order; it fails with what `matcher` fails with. Neither sends
  anything: a **`SuggestedImport`** is the `BatchCopies` read beside the
  `SuggestedWrite`, so its `formats[].copies` are the copies the plan
  was built from, the same resources the resolution's records hold; the
  caller persists the resources. A plan with records only a reviewer can
  decide fails either with **`UndecidedRecords`**, naming each
  **`UndecidedRecord`** by its key and title. A second run against a server holding the first run's writes
  has nothing to import, but for a `Binary`, which has no key identifier
  and is new on every import; its tests pin that the second run's every
  record is `OneIdentifierMatch` with no difference (`differencesInPlan`)
  from the server record it merges into. The import golden pin in
  `synthetic-data-core-js` runs `importWithSuggestions` with `noServer`; the
  synthetic-data generators and their round-trip tests read one format's
  decode with `fileCopiesOf` and run `importCopiesWithSuggestions` over it
  with `noServer`.

Its tests fold events over the sample plan, each report built by hand
under the generation the state asks for (`import-state.test-helpers.ts`);
among them, that the files read and the settings as set are the same
objects across a choice and new ones once the settings change and the read
again lands, and that no choice not kept is one empty list across a choice
and a settings change. `import-state.reads-again.test.ts` pins, as a property over choices,
resets, existing records picked and reads again landed in any order, that
every query on the state they leave answers what it answers on a state
rebuilt from the last plan read with the choices in force made, the
choices followed by a model that carries them over each read again as
`carryChoices` does, and that the choices not kept are the model's.
`run-work.test.ts` runs each kind of work over a fake registry.

## Layering

Depends on `importer-fundamentals` (the contract, `PickedFile`, a file set's
decode and its placing), the three `*-importer-core` bindings (the importers the
registry lists), `fhir-r4` (the `FhirResource` types, and from `fhir-r4/resources`
`LogicalReference`, `ResourceReferences`, `ResourceAttachments` and
`literalReferenceOf`, which the import plan keys, walks and names records by), `fhir-r4-adoption`
(`DetachedResource` and `LiteralReferenceMap` for the
import plan's `ReferenceTable`, whose test oracle resolves by
`resolveReferences`, and `randomResourceId` for Place's minted
ids and `planImport`'s fresh ids),
`kitchen-sink` (`onlyElement`, `groupInOrder`, `dedupeInOrderBy`, and its test helpers), and
`effect`. The import plan reads `fhir-r4/clients` for its match and diff
vocabulary (`ResourceMatch`, `MatchGrade`, `MatchQuery`, `IdentifierUnion`,
`diffJson`) and `fhir-r4/data-types`' `HumanName` for the name its stubs show
a person by; of the whole package, only `matchAgainstServer` (its
`askServer`) and `runWork`'s write (`fhir-r4/clients`'
`persistTransactionBundle`) send a request. Depended on by
`importer-react` and by `apps/synthetic-data`, which imports what it generates
through `importWithSuggestions` (the import golden) and
`importCopiesWithSuggestions` (the DICOM generator and the round-trip tests). Imports no `*-importer-react` and no `web-trace-core`.

## Guardrails

- **Source files are minted here, and decided by each format.** What a source
  file is, which resources point at it, and what happens to those links when
  the reviewer excludes it are each format's decisions, stated on its importer
  (`sourceFileFormat`, `linkSourceFile`, `linkToSourceFiles`); Place only runs
  them. The import plan treats a source file as any other record. Do not
  reintroduce a shell-side mint, a side map of source files, or a "primary
  file".
- **Ids are deterministic via `FormatDecode.makeId`.** An id is derived from
  the format tag and the picked files' own ids — which `claimPicks` mints
  from each file's position in the batch and its name, so two picks of the same
  name stay distinct — and a re-read reads the same picks back off the
  format's entry (`files`), so the same ids come out and every importer-assigned key,
  and every record key built on one, comes out as before.
- **`decode` never fails.** A malformed file is an `unreadableFiles` entry,
  folded by `DecodeFunction.make`; there is no `catchAll` in the read half, and a
  format that raised would be a contract bug, not a case to handle here.
- **Nothing here is re-exported twice.** A symbol has one route: each
  folder's `index.ts` exposes each entity as its namespace, and a flat
  re-export beside it would give the same symbol a second spelling.
  Everything else (an operation, a type beside it, the registry) exports
  flat, once; `src/index.ts` names what it re-exports of each folder's
  index, beside the registry's own names.
- **The folders keep their order.** A production file imports another
  folder only through its `index.ts`, and only a folder before its own
  (`src/folder-order.test.ts`). Something a folder needs from a later one
  belongs in the earlier folder, or the folder needing it belongs later: move
  the function, never the rule. A new folder goes into the order there.
- **Dispatch generically, not by `Match`.** Indexing the registry by a
  `FormatKind` union loses the per-format correlation; a generic
  `<K extends FormatKind>(kind: K)` helper keeps it. Add formats to the
  registry, never a branch to this package.

## Known gaps

- **A logical reference several incoming records match and none is named
  by stays logical.** When the records left by `locateReferences`' rule are
  several decoded records carrying the identifier, none keyed by it, the
  reference names none of them, links to nothing and asks the server for
  nothing, until two incoming records can be merged (#1470).
- **Server-record matching across imports has three gaps.** A
  DICOM source file's `gridfsFileId` extension does not follow the source
  file to another id; a `Binary`, which has no key identifier, is minted new
  on every import, so its referrer reads as differing on a re-import; and a
  reference to a source file that is not added dangles, as does a
  `meta.source` naming it.

## References

- [slices/importer AGENTS.md](../../../slices/importer/AGENTS.md) — package roles and layering.
- [importer-fundamentals AGENTS.md](../../../slices/importer/importer-fundamentals/AGENTS.md) — the
  `FileImporter` contract and the source file seam.
- [importer-react AGENTS.md](../importer-react/AGENTS.md) — the shell that
  runs these functions from its hooks.
- [Adding a File-Format Importer How-To](../../../slices/importer/docs/Adding%20a%20File-Format%20Importer%20How-To.md)
  — the registry edit a new format makes here.
