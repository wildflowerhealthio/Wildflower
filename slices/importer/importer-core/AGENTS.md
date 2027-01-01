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
`FindCandidates.findCandidatesOnServer` and
`FindExternalReferenceTargets.findExternalReferenceTargetsOnServer`, which ask
the server and so also require the FHIR client, `FhirR4ResourcesHttpApiClient`,
and for `planImport`, the Planning machine's handlers
(`PlanningMachine.handleSideEffect`, and `ImportMachine.handleSideEffect` over
it), `importWithSuggestions` and `importFileSetRecordsWithSuggestions`, which also
require what the two finders they are handed require (nothing for the
`nothingFound`s), and for the Writing machine's
handler (`WritingMachine.handleWriteResourcesSideEffect`, and
`ImportMachine.handleSideEffect` over it), which requires the FHIR client.
A read over a registry other than `formatRegistry` (`readPickedFiles`, the
Planning machine's read handlers) requires what that registry's decodes
require. The Planning machine's read handlers and
`ImportMachine.handleSideEffect` also require `DateTime.CurrentTimeZone`, the
zone a batch is read in. A headless host can run a
whole import with this package alone and a layer that provides those
(`importWithSuggestions`, or `importFileSetRecordsWithSuggestions` over file-set records it
read itself): it gets back the resources of one transaction
and persists them itself. The page runs the import's machine
(`ImportMachine`) in a kitchen-sink `Machine`. It hands each side effect
to `ImportMachine.handleSideEffect`, and answers one its runner did not
run with `ImportMachine.failedAnswerTo`. It reads the review of the
planned batch off the phase: the Review machine makes it (`reviewOf`).

## Shape

The package is grouped by the machine that runs each file. An import is run
by three machines, Planning, Review and Writing, and by the import's own
machine, their parent. A folder holds one machine and everything only that
machine runs. The values two or more machines know are in `domain/`.

| Folder                         | Holds                                                               | Imported as                             |
| ------------------------------ | ------------------------------------------------------------------- | --------------------------------------- |
| `src/formats/`                 | which formats exist, and each format's settings type                | `importer-core/formats`                 |
| `src/domain/`                  | the values two or more machines know                                | `importer-core/domain`                  |
| `src/merging/`                 | the walk in merge order: what accumulates into each existing record | not exported                            |
| `src/planning/`                | the Planning machine and the pipeline steps it runs                 | `importer-core/planning`                |
| `src/review/`                  | the Review machine, `reviewOf`, the possible merges and Resolve     | `importer-core/review`                  |
| `src/writing/`                 | the Writing machine and `WriteFailure`                              | `importer-core/writing`                 |
| `src/import-machine/`          | the import's machine (`ImportMachine`) and the settings status      | `importer-core/import-machine`          |
| `src/import-with-suggestions/` | an import run with no reviewer                                      | `importer-core/import-with-suggestions` |
| `src/testing/`                 | the test helpers several folders' tests share                       | `importer-core/testing`, for tests      |

**The package has no root entry.** A consumer imports from one of the seven
sub-paths (`@wildflowerhealthio/importer-core/domain` and so on), so an
import line says what the file is about, and a test may import from an
eighth, `importer-core/testing`. `domain` is the vocabulary for
talking about an import, whichever machine a file deals with. A machine's
sub-path is that machine and what only it takes in and gives out.
`package.json` lists the eight under `exports` by hand, each with a `source`
condition. `vite.config.ts` packs them together, one entry each, so the code
two sub-paths share is emitted once.

**A folder's `index.ts` is its one surface.** It is both the sub-path and
what the other folders import. So an index also exports the few names only
another folder of the package uses; each folder's section says which.
`src/folder-order.test.ts` holds every production file to these rules:

- The folders are in an order: `formats`, then `domain`, then `merging`,
  then `planning`, `review` and `writing`, then `import-machine` and
  `import-with-suggestions`. A file imports only folders before its own.
  Folders at the same place in the order never import each other, so no
  machine imports another.
- A file imports another top-level folder only through its `index.ts`.
  Inside a folder, files import each other directly, never through their own
  folder's index. A sub-folder has no index.
- A folder's sub-folders are in an order too, and a sub-folder imports, of
  its own folder, only the sub-folders before it and none of the folder's
  own files. In `domain/`: `records`, `batch`, `candidates`, `differences`,
  `plan`. In `planning/`, as the pipeline runs: `read-files`, then
  `plan-batch/find-on-server`, then `plan-batch`. In `review/`: `resolve`.
- `import-with-suggestions/` names no machine, and imports no machine's
  folder whole.
- No production file imports a test, a test helper, `testing/` or the
  package's own name.

Tests, test helpers and `testing/` may reach any file of any folder.

An **entity** is the real thing: a person, a prescription, a result. A
**record** is one system's account of an entity: a file set's, the import's,
the server's. A **resource** is the FHIR data a record holds. The plan is
about the import's records.

The import plan's files, in every folder, follow one rule. A **model** owns its representation and
invariants: its type, constructors, accessors, predicates and its own
transitions, and it is exported as a namespace. An **operation** owns one
rule that could change without the models changing: one verb, its argument
struct and private helpers beside it, exported flat. Models never import
operations. Outside its own file nobody builds a model with an object
literal or re-derives a decision it owns, so every decision is written in one
file. A model two or more machines know is in `domain/`. A model one
machine owns (`PlanResolution`, `PlanTotals`,
`ImportWrite`, `WriteFailure`) stays in that machine's folder. Tests sit
beside the file whose behaviour they pin; the builders several folders'
tests share are in `testing/` (see below).

### Steps, phases and machines

The [Pipeline Explanation](../docs/Pipeline%20Explanation.md) draws what
follows.

A **pipeline step** transforms: Batch, Decode, Place, Group, Find on server,
Suggest, Resolve and Write each take a value and give another. A
**phase** is where the import is: each of the six (`ImportMachine.State`,
see `src/import-machine/`) exists because the import waits on something outside
it. A **machine** waits too: it has its own state, events, side effects
and apply. The import runs a machine at a phase. A machine runs pipeline
steps inside it. Those steps are its own business. The page sees the
phases and the machines, not the steps inside them.

| Machine           | File                           | Run at                               | Waits on                         | Pipeline steps inside it                                    | Hands on                                                                            |
| ----------------- | ------------------------------ | ------------------------------------ | -------------------------------- | ----------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `PlanningMachine` | `planning/planning-machine.ts` | Planning; Reviewing, as a read again | the files, the server's searches | Batch, Decode, Place; Group, Find on server, Grade, Suggest | a `PlannedBatch`, or fails with the side effect that failed and a `PlanningFailure` |
| `ReviewMachine`   | `review/review-machine.ts`     | Reviewing                            | a person                         | Resolve (`reviewOf`)                                        | its ready write                                                                     |
| `WritingMachine`  | `writing/writing-machine.ts`   | Writing                              | the server's write               | Write                                                       | nothing, or fails with a `WriteFailure`                                             |

At Picking, Failed and Done the import runs no machine: it waits on a
person to pick files or start over.

A step's operations are in the folder of the machine that runs them. The
values it hands on are in `domain/` when another machine knows them:

| Step           | Its operations                                                                                                    | The values it hands on                                                              |
| -------------- | ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Batch          | `planning/read-files/claim-picks.ts`                                                                              | none of its own                                                                     |
| Decode         | `planning/read-files/read-picked-files.ts`                                                                        | none of its own                                                                     |
| Place          | `planning/read-files/place-decoded.ts`, `file-sets-of.ts`                                                         | `FileSetRecord` (`domain/records/`), `FileSet` (`domain/batch/`)                    |
| Group          | `planning/plan-batch/group-file-set-records.ts`, `settle-medication-dispense-subjects.ts`, `locate-references.ts` | `RecordKey`, `IncomingRecord`, `RecordReferences` (`domain/records/`)               |
| Find on server | `planning/plan-batch/find-on-server/`                                                                             | `RecordWithCandidates`, `LogicalReferenceMap` (`domain/candidates/`)                |
| Grade          | `planning/plan-batch/grade-candidates.ts`                                                                         | `RecordWithMatches`, `LogicalReferenceMap`, `ExistingRecord` (`domain/candidates/`) |
| Suggest        | `planning/plan-batch/suggest-plan.ts`, `suggest-record.ts`                                                        | `Suggestion`, `PlanEntry`, `ImportPlan` (`domain/plan/`)                            |
| Resolve        | `review/resolve/`                                                                                                 | `PlanResolution`, `ImportWrite`, `PlanTotals` (`review/resolve/`)                   |
| Write          | the Writing machine's handler (`writing/writing-machine.ts`)                                                      | `WriteFailure` (`writing/`)                                                         |

`planning/read-files/read-picked-files.ts` composes Batch, Decode and Place
into the read of a batch (`BatchAsRead`, `domain/plan/`), and
`planning/plan-batch/plan-import.ts` composes Group, Find on server, Grade and Suggest into
its plan.

**`Machine`** (kitchen-sink's `machine.ts`) runs a state machine.
Events go in. Side effects come out. Applying an event gives a
**`Machine.Transition`** `{ destination, sideEffects }`: the state it
leads to and the side effects to run. A handler runs a side effect and
answers with an event, which goes in like any other.
**`Machine.make({ initial, apply, handle })`** makes one; its `apply`
takes `{ state, event }`. One side effect is the `Machine`'s own,
**`Machine.AbortRunning`**: it interrupts every handler still running,
and no handler sees it. Only the import gives it. Each machine here is a child machine: its apply
gives its parent, the import, a **`Machine.Outcome`**. `Unchanged` says
it does not take the event. `Continues` holds its transition. `Finished`
holds what it hands on. `Failed` holds why it could not do its job. The
parent decides what follows.

Every machine's module exports:

- its **`State`**, its **`Event`** and, when it has any, its
  **`SideEffect`**;
- its starts, each a `Machine.Transition` or a `State`, and each named
  `start` plus what the machine starts doing;
- **`apply({ state, event })`**, which gives a `Machine.Outcome`, and
  `Unchanged` for an event it does not take. It only routes: a `$match`
  on the state (when it has more than one), then on the event, hands
  each pair it takes to an `apply<Event>({ state, event })` with both
  narrowed. Every pair is listed, so a new event or state does not
  compile until each pair is decided;
- for each side effect, **`handle<Name>SideEffect`**, which runs it and
  answers with an event. It never fails. It logs a failure, a defect or an
  interruption raised inside the run with `Effect.logError` and answers
  with **`failedAnswerTo(sideEffect)`**, the event that answers a side
  effect that failed or never ran, or, where the machine says why a run
  failed, with the failed answer carrying why, read from the run's cause.
  Each run has a time limit, a
  `Duration` constant beside the machine named for the run
  (`<NAME>_TIME_LIMIT`): a run that outlasts it is interrupted
  (`Effect.timeout`) and answered as failed; the Planning machine says it
  timed out. A run interrupted from
  outside, as when the `Machine` aborts it, answers nothing. A handler names its parameter for the side effect it runs
  (`readFiles`, `planBatch`, `writeResources`).

**An answer is taken only while it answers the side effect the machine
waits on**, compared by reference. Each answer names the side effect it
answers in `answers`. So the answer to a side effect a later event
overtook changes nothing, though it equals the one waited on. So the
`Machine` filters no answer when it aborts: an answer that comes in once
its work was aborted is no longer waited on, and changes nothing.

A machine imports the shared values (`formats/`, `domain/`, `merging/`)
and the files of its own folder. It never imports another machine or
`import-machine/`. The Review machine's helpers (`review.ts`,
`choose-existing.ts`, `carry-choices-over.ts`, `possible-merges.ts`) sit beside
it and import no machine.

### `src/formats/` — the formats

Which formats exist, and each format's settings type. It imports no other
folder of the package. Exports `formatRegistry`, `formatKinds`,
`isSourceFile`, `isSourceFileOf`, `BoundFormat`, `DecodeRequirements`, `FormatKind` and
`FormatSettings`.

- `registry.ts` — the closed, compile-time **`formatRegistry`**:
  `{ har, 'lifelabs-pdf', dicom }`, each entry the format's `FileImporter`,
  checked with `satisfies` so per-format concrete types survive without casts
  and a format missing a field fails to compile here. **`FormatRequirements`**
  (internal) reads what each entry's decode requires back off it (`never` for HAR and
  DICOM, `PositionedTextExtractor` for LifeLabs), **`DecodeRequirements`** is
  their union, and **`BoundFormat<K>`** is one format's importer with its own
  settings, tag and requirement. **`isSourceFileOf(kind, resource)`** says
  whether a resource is a format's own source file, the `DocumentReference`
  Place minted for a picked file (`PickedFile.isSourceFile` under
  the format's constants), and **`isSourceFile(resource)`** whether it is any
  format's.
  **`FormatSettings`** is each format's settings type by tag, `null` for a
  format with no settings (HAR) — **`FormatKind`** is its key union, and
  **`formatKinds`** the typed registry-order walk, _derived_ from
  `formatRegistry` rather than listed, so a format missing from the
  registry cannot be missing from the walk. A file set is first read under its format's
  `defaultSettings`, read off its registry entry; a caller that needs
  another default passes a registry whose entry says so. Adding a format is
  one `FormatSettings` entry and one registry entry, both mapped or
  exhaustive types over `FormatKind`, so missing either is a compile error.

### `src/domain/` — the values two or more machines know

What the machines hand each other, and what a page reads whichever machine
it deals with: the file-set records a batch is read as, the records they
make, what the server holds of them, the differences between an incoming
record and an existing one, the import plan, and what a record merging
into an existing one contributes to it. No file here runs a
pipeline step: the step that makes a value is in the folder of the machine
that runs it. It imports `formats/` alone.

Exports every model below as its namespace, and the batch's types flat.
The plain `differencesOf` stays inside `differences/`: other folders read
differences through `DifferencesMemo`, which makes the import's
`EquivalentLiteralReferences`.
`fieldsRemovedBy` is exported for the page.
`fileSetRecordsOf`, `BatchAsRead`, `DifferencesMemo`, `Contribution` and
`MergeSequence` are exported for the other folders of the package; of
them the page names `BatchAsRead`, and synthetic-data `fileSetRecordsOf`.
`fileSetWithId` is exported for the page.

#### `records/` — a file-set record, and the record file-set records make

- **`FileSetRecord`** (`file-set-record.ts`) — one file set's record of an entity,
  as Place finished it: its file set's id (`fileSetId`, an
  `importer-fundamentals` `FileSetId.Type`) and the time that set is as of
  (`fileSetAsOf`, `DecodedFileSet.asOf`), batch-scoped key, designation,
  `isImplied`, the resource detached, `sourceUrl` and its provisional id
  (`importer-fundamentals`' `ProvisionalId.Type`), the id Place gave it:
  **`Derived`**, the same on every import, from the key of a record keyed by
  identifier or from a source file's content, or **`Minted`** for a decoded
  record with no key identifier.
  **`fromRecordWithProvisionalId(fileSetId, fileSetAsOf, keyPrefix, placed, finishedResource)`**
  builds a record's from its `DecodedFileSet.RecordWithProvisionalId` and its resource
  as the format's hooks linked it and Place stamped it: its batch-scoped
  key is `keyPrefix` before the record's file-set-scoped key
  (`FormatDecode.batchScopedKey`), and its designation, the one every
  record is reviewed under, is read off its provisional id
  (`designationUnder`: `<Type>/<id>` for a `Derived` one, or
  `<Type> (<batchScopedKey>)` for a `Minted` one, whose id changes on
  every re-decode), so no decoder designates its records.
  **`fromSourceFile(fileSetId, fileSetAsOf, pickedSourceFile)`** builds a source file's.
  Each composes its batch-scoped key, which is unique within the batch;
  **`provisionalLiteralOf`**, `<Type>/<id>` under its
  provisional id. It is a class that holds an incoming resource
  (`IncomingResource`, its own resource), is record keyed
  (`RecordKeyed`, the key `RecordKey.make` gives its resource, `sourceUrl`
  and batch-scoped key) and holds a designation (`RecordDesignation`,
  its `designation`). **`fromParts(parts)`** builds one from
  exactly the **`Parts`** given, for a test that needs a file-set record of its own
  making.
- **`RecordKey`** (`record-key.ts`) — what file-set records are grouped by and the plan addresses a record by: file-set records with equal keys are taken to be about one entity, and become one incoming record. So one key covers
  every file's file-set record and survives a settings re-decode. Two kinds are
  values the source supplies: keyed by identifier, **`ByIdentifier`**
  `{ logicalReferenceKey }`, the `LogicalReference.Key` of a record with a
  key identifier (its `identifier[0]` under its type), and keyed by source
  URL, **`BySourceUrl`** `{ sourceUrl }`, for a record with no key
  identifier that a source served at a URL, so the file-set records several file sets bring of one
  `Binary` share a key. Any other record is keyed by a batch-scoped
  key, **`ByBatchScopedKey`** `{ batchScopedKey }`: its file-set record's
  `batchScopedKey`, which the importer assigns to this file-set record in this batch (the
  batch reader numbers the picks, the format's decoder names the record
  within its file), unique within the batch, meaningless outside it, and
  shared by no other file-set record. Each kind is a `Data` tagged class, so it keys a
  `HashMap`, and is record keyed (`RecordKeyed`), answering with itself.
  The constructors are not exported: **`make({ resource, sourceUrl,
  batchScopedKey })`** is the one way to build one;
  **`logicalReferenceIfKeyedByIdentifier(resource)`**,
  the logical reference a record keyed by identifier is keyed by, `None`
  for one with no key identifier.
- **`RecordKeyed`** (`record-keyed.ts`) — the trait of a value of exactly
  one record of the import: a method under **`symbol`** that answers with
  the record's key. A `RecordKey` answers with itself, an `IncomingRecord`
  with its `key`, and a `PlanEntry` and a `PlanResolution.ResolvedRecord`
  by asking what they hold, so the key has one home. A `FileSetRecord`
  answers with the key it is grouped by. Each of these is a
  class whose constructor is not exported; an object spread of one does
  not type-check. **`keyOf(keyed)`** is
  the key, for a map or set of keys or a caller that takes one;
  **`sameKey(left, right)`** is whether two record-keyed values are of the
  same record; **`isKeyedByIdentifier(keyed)`** is whether the record has
  a key identifier (`ByIdentifier`).
- **`OnePerRecord`** (`one-per-record.ts`) — **`Type<Value>`**: a value
  for each of some records, in the records' order, each found by its
  record's key. It holds the values as a list (`values`) beside where each
  record's value is in it, by the record's key (`positionsByKey`, a
  `HashMap`: a record key is structurally equal). Which records it is of,
  and in which order, is said once: **`fromValues(values)`** makes one of
  record-keyed values, each the value of its own record, and throws when
  two are of one record, a defect: every list of an import's records comes
  from Group, which makes one record per key. **`map(onePerRecord,
  mappedOf)`** is what `mappedOf` makes of each value, each the value of
  the same record in the same order; it shares `positionsByKey`, so a map
  asks no key and cannot gain, lose or reorder a record.
  **`inOrder(onePerRecord)`** is every value in the records' order, and
  **`get(onePerRecord, key)`** the value of the record under `key`, `None`
  when it is of no such record. Resolve makes one of the plan's entries
  and maps it: the reference table's targets, the landed records and the
  plan's resolution (`PlanResolution.Type`) are each one.
- **`IncomingResource`** (`incoming-resource.ts`) — the trait of a value
  that holds one incoming resource: the resource the import brought,
  detached, as Place finished it and before the reviewer or the resolver
  changes anything. A method under **`symbol`** answers with it. A
  `FileSetRecord` answers with its own resource, an `IncomingRecord` with
  the one Group settled for the record, and a `PlanEntry` and a
  `PlanResolution.ResolvedRecord` by asking what they hold. It is never
  the resource as reviewed (`RecordReviewed.reviewedResourceOf`), resolved or
  written. **`resourceOf(holder)`** is the resource;
  **`resourceTypeOf(holder)`** its FHIR type; **`keyIdentifierOf(holder)`**
  its key identifier (`DecodedResource.keyIdentifierOf`), `None` when it
  has none; **`literalReferenceUnder(holder, id)`** is `<Type>/<id>`.
- **`RecordDesignation`** (`record-designation.ts`) — the trait of a value
  that holds the designation of one record: the stable handle the record
  is called by when its content gives no name, `<Type>/<id>` under a
  derived id, `<Type> (<batch-scoped key>)` under a minted one, and
  the file name for a source file. A method under **`symbol`** answers
  with it. A `FileSetRecord` answers with its own `designation`, an
  `IncomingRecord` with that of the file-set record that prevails, and a
  `PlanEntry` and a `PlanResolution.ResolvedRecord` by asking what they
  hold. **`designationOf(holder)`** is the designation. It is never the
  name a person knows the record by, which `importer-react` reads off a
  resource at a moment (`RowText.rowTitleOf`) and which falls back to the
  designation.
- **`FileSetMember`** (`file-set-member.ts`) — the trait of a value
  of a record that is a member of file sets. A record is a member of a
  file set in one of two ways: the file set **holds** the record (one of
  its files contains the record itself) or it **names** it (one of its
  resources references the record and none of its files contains it, so
  Place built an implied record).
  A method under **`symbol`** answers with the record's **`Membership`**
  `{ appearances, takenFrom }`: one **`Appearance`** `{ fileSetId, holds }`
  per file-set record of the record, in plan order, and the id of the file set its
  resource was taken from. A `FileSetRecord` answers with its one
  appearance, an `IncomingRecord` with every file-set record's and the file set Group
  took its resource from, and a `RecordWithMatches`, a `PlanEntry`, a
  `PlanResolution.LandedRecord` and `ResolvedRecord`, a `RecordReview` and
  a row by asking what they hold. **`heldBy(holder)`** are the
  ids of the file sets that hold it, each once; **`memberOf(holder)`** is
  those and the ones that name it (the per-set totals); **`takenFrom(holder)`** is the file set the plan lists the
  record under; **`isImplied(holder)`** is whether no file set holds
  it. **`membershipOf(holder)`** is the answer whole, for a value that holds
  `holder` to answer with.
- **`IncomingRecord`** (`incoming-record.ts`) — what the import says of
  one record, however many file sets it is in. It is flat, record
  keyed (`RecordKeyed`), holds an incoming resource (`IncomingResource`)
  and is a member of file sets (`FileSetMember`):
  `{ key, resource, provisionalId, designation, sourceUrl,
  membership, provisionalLiterals, batchScopedKeys }`.
  Nothing after Group reads a file-set record of the record.
  **`incomingRecordsOf(fileSetRecords)`** gives the import's records from
  its file-set records, in plan order: those with equal keys are one record
  (`RecordKey`, `kitchen-sink`'s `groupInOrder`), each record where its
  first file-set record is. It is the only place a record is made of
  file-set records. It
  settles each record from the file-set records under its key, and owns which one the record is taken
  from, the one that prevails: the last in **`leastToMostPrevailing`**, which
  puts implied ones before decoded ones (those whose file set holds the
  record), then those with no `fileSetAsOf` first and the rest from
  oldest to newest, equal ones in plan order. It gives
  `provisionalId`, `designation`, `sourceUrl`, `membership.takenFrom`
  (the id of the file set the plan lists the record under) and `resource`,
  which carries as well every qualified identifier of every decoded
  file-set record (`fhir-r4`'s `IdentifierUnion.union`). Three
  fields hold what they all say: `membership.appearances`, each one's file
  set and whether it holds the record; `provisionalLiterals`,
  `<Type>/<id>` under each one's provisional id, how each file set's
  resources and a format's hooks name the record (a record keyed by its
  source URL has an id minted in each set); and `batchScopedKeys`.
  **`withMedicationDispenseSubject(record, subject)`** is a
  `MedicationDispense` record on another `subject`, or on none, and any
  other record as it is, for Group alone, which puts each fill on its
  person with it (`settleMedicationDispenseSubjects`).
  **`mergeOrder`** (an `Order`) is the order the records merging into one
  existing record merge in: decoded records before implied records,
  each group in plan order (a stable sort), since an implied record is written
  only when something written names it and no other record's merge may
  wait on it. Plan order itself does not change. This is the one place the
  order is explained: everything else that says merge order means it.
  It orders any member of file sets (`FileSetMember.Type`), so a value
  that holds a record sorts as its record does.
  **`inMergeOrder(values)`** puts such values in that order, each group
  keeping the order the values came in, so plan order within it. It is how
  the walk in merge order (`merging/walk-in-merge-order.ts`) and Resolve's
  `existingWritesOf` put records in merge order. **`provisionalLiteralOf`** is `<Type>/<id>` under the record's
  own provisional id; **`literalReferenceIfDerived`** is that literal when
  the provisional id is `Derived`, where an identity match from an earlier
  import sits, so a record keyed by its source URL, its ids minted, has
  none. Readers of single fields: **`provisionalIdOf`** and
  **`sourceUrlOf`**. Its resource is read through
  `IncomingResource`, its `designation` through `RecordDesignation` and
  its file sets, and whether it is implied, through `FileSetMember`.
- **`RecordReferences`** (`record-references.ts`) — **`Type`** `{ referrers, named, external, recordKeyIndex }`:
  `referrers`, each record another record references beside the records
  whose resource holds a reference that names it, by its provisional
  literal, its source URL or a logical reference
  (`RecordKeyIndex.namedRecordKeysIn`), in plan order, each once, never
  the record itself; `named`,
  each logical reference by a qualified identifier a record carries that
  could name one record of the import alone, beside its key (**`NamedRecord`**), one per
  identifier in the order the identifiers are first carried; `shared`,
  each that could name several (**`SharedReference`**
  `{ logicalReference, keys, keyByFileSet }`: those records, and the one
  each file set that has only one of them means by it); `unclearReferrals`,
  each record that holds a reference that is one of several records' and
  names none of them, beside those records' keys;
  `external`, the distinct external references in record order: the
  unlinked references a record's resource holds that point outside the
  import, since no record of it carries their identifier, which the server
  is asked about; and `recordKeyIndex`, the import's record key index
  (`RecordKeyIndex`, below), made once per read: the one `referrers` were
  read through, and the one Resolve reads what a reference names through.
  **`make`**; **`isReferenced`** (it has a referrer) and **`referrersOf`**
  (none when nothing references it). `locateReferences` computes it.
- **`RecordKeyIndex`** (`record-key-index.ts`) — the keys of an import's
  records by everything a resource can name one by, which records a
  resource can reach, and which record each of its references names.
  **`Type`** holds the key of the one record Place wrote under each
  provisional literal, the keys by source URL and the logical references by
  identifier, each a
  kitchen-sink `TextKeyedMap` of lists, the key of the record each logical reference
  could name alone (`byLogicalReference`, the record references' `named`), the
  logical references several records share (`bySharedReference`, their
  `shared`). A caller
  hands one an index key (a literal, an identifier, a `URL`) and never the
  text it is held under, and an index key that names no record gives no
  keys. **`make({ records, named, shared })`** makes one from the records in plan
  order and the record references' `named` and `shared`, and throws when two records
  share a provisional literal: a provisional literal is derived from what
  its record is keyed by or from a source file's bytes, or minted, and
  `claimPicks` sets a file picked twice aside, so that is a defect. The
  records do not change with
  a plan's choices, so neither does the index, and an import's is made
  once per read: `groupFileSetRecords` makes it, `settleMedicationDispenseSubjects` and
  `locateReferences` read it, the record references hold it (`RecordReferences.Type`'s
  `recordKeyIndex`), and the resolution memo reads it off its plan.

  Every read of a reference takes its **`Holder`**: the record that holds
  it, or `None` for a server record's. A file means its own record by a
  number it writes on both, so a logical reference several records share
  names the only one of them the holder's own file set
  (`FileSetMember.takenFrom`) holds, or, when it holds none, the only one it
  names. A file set that has none of them, or several, does not say which.
  Only a reference the holder's own resource holds, that very reference,
  `display` and all, is read so: one an edit added, copied from another
  record or typed, is none of its file's saying, and names none of several,
  though the file holds another by the same number.

  **`recordKeyNamedBy(recordKeyIndex, holder, heldReference)`** is the one record a
  reference names, by its literal, else by its logical reference.
  **`namesOneOfSeveralRecords(recordKeyIndex, holder, heldReference)`** is whether
  it names none because several records share it and the holder's file set
  does not say which: the one reading of an ambiguous reference, which Group reads
  for a fill's prescriptions and Grade for a record's patient. Three
  reads give what a reference names, and both `namedRecordKeysIn`
  below and the reference table (`ReferenceTable`) read them:
  **`recordKeyUnderProvisionalLiteral(recordKeyIndex, provisionalLiteral)`**,
  the record Place wrote under it; **`recordKeysUnderSourceUrl(recordKeyIndex,
  url)`**, the records read from a literal or an `Attachment.url` as
  their source URL, none when it is not an absolute URL; and **`recordKeyNamedByLogicalReference(recordKeyIndex,
  holder, heldReference)`**, the one record a logical reference names.
  **`recordKeysSharing(recordKeyIndex, holder, heldReference)`** are the
  records it is one of when it names none, which it lands with once they are
  one.

  **`reachableFrom(recordKeyIndex, holder, resource)`** is the keys of the
  records `resource` can reach. A resource can reach a record when
  resolving the resource can read where a reference to that record lands.
  Its references can reach records, by their literal or their identifier,
  and its attachments' URLs can
  (`ResourceAttachments.collectUrls`), and so can its `meta.source`. A
  resource can reach more records than it names (`RecordReferences.Type`'s
  `named`).

  **`namedRecordKeysIn(recordKeyIndex, holder, resource)`** is the key of the
  record of the import each reference of `resource` names, by the
  reference's path (**`NamedRecordKeys`**), read off the reference as the
  record holds it, before it is resolved. By its literal, a reference
  names the record written under that provisional literal, else the
  first record read from that source URL; else, by its logical reference,
  the one record it names there. It reads the index as the
  reference table does when it lands a reference, so a reference names
  the record it lands on. A reference that names none of them is absent, one
  that lands because all who share it are one record among them. A record's
  referrers (`RecordReferences`) and each resolved reference's
  `namedRecordKey` (`PlanResolution`) are read by it.

#### `batch/` — a batch read as file sets

- **`FileSet`** (`file-set.ts`) — one file set as Place gives it: its
  `id`, its `format`, its `pickedFiles` in pick order, each a
  `PickedFile.WithContentHash` (`importer-fundamentals`) carrying its content hash,
  and the settings it was read under, of its own format's settings type.
  Reading it again mints its source files under the hashes its picks
  carry, so the read hashes a pick only where it claims its batch. Its id is
  a `FileSetId.Type<K>` (`importer-fundamentals`), the text `FileSetId.make` gives over its format and
  picked files, typed as the template literal `` `${K}/${string}` ``, so
  it is the same before and after a settings change and what is keyed by
  it can be typed by its format. **`keyPrefixOf(pickedFiles)`** is the prefix
  every batch-scoped key of the set starts with (`FormatDecode.keyPrefix`
  of its first picked file); Place reads both before the file set exists.
  `Read`
  holds its records (the file-set records it brings, its source files first, in plan
  order), the notes its decode left, and what its decode's diagnostic
  questions answered about it (`answeredDecodeDiagnosticQuestions`, each a
  `DecodeDiagnosticQuestion.Answered`); `Unreadable` holds why: its
  format's decode rejected it, or Place could not finish it. An unreadable
  file set keeps its settings because a setting may be why. **`Of<K>`** is
  a file set of a format among `K`, one member per format; **`Type`** is
  `Of<FormatKind>`. A function that needs a file set's format and settings
  to agree takes `Of<K>` for a generic `K`; comparing a `Type`'s `format`
  narrows it to one format's. **`read`** and **`unreadable`** make one from
  its format and picked files, its id built by `FileSetId.make`, **`isRead`** tells
  them apart, and
  **`recordsOf`** is a file set's records, none when it could not be read.
  `fileSetsOf` makes them (see `planning/read-files/`).
- **`DecodeDiagnostics`** (`decode-diagnostics.ts`) — a batch's decode
  diagnostics: per format that claimed a file, those with a file set first,
  in plan order, how many of its file sets were read (`readFileSetCount`),
  how many could not be (`unreadableFileSetCount`), how many of its files are
  in none (`unreadableFileCount`), and the answered questions of those read,
  each question once with its answers summed (`DecodeDiagnosticQuestion.sumById`),
  a **`FormatDecodeDiagnostics`**. **`of({ fileSets, unreadableFiles })`** makes them; a
  file set that could not be read, or a file in none, answered nothing. Nothing is asked of a batch as a
  whole: the sums are only of what each file set answered.
- **`DecodeDiagnosticsText`** (`decode-diagnostics-text.ts`) — the
  diagnostics as plain text for the files' owner to copy and share
  (**`of(diagnostics)`**): a heading; every unexpected answer
  (`DecodeDiagnosticQuestion.hasUnexpectedAnswer`), whatever its format, its
  unexpected counts apart from the expected ones; then per format its kind,
  how many groups of files it read and could not, how many files in no group
  it could not, and each other question's id, what it
  asks, and its words and counts, or `nothing looked at`.
  **`partsOf(diagnostics)`** is the same text in its parts, for a page to
  set the unexpected answers apart. It may be seen by anyone, so
  it holds what the code wrote, words a question copied from a file through
  `CopiedName`, and the counts: no file name, record or value is in the
  diagnostics to reach it.
- **`RequestedSettings`** (`requested-settings.ts`) — each file set's
  settings as the reviewer last set them, by file set id: per format, a
  `HashMap` from that format's `FileSetId.Type` to its settings. A file set it does
  not hold has the settings it was read under. **`empty`**,
  **`requestedSettingsOf`** (what the reviewer last set, else as read),
  **`settingsAreEqual`** (two settings values are the same settings:
  `Equal.equals`, which compares a format's settings by value because its
  settings module builds every value as `Data`), **`hasSettingsChanged`**
  (its requested settings are not equal to those it was read under) and
  **`withSettingsChanged`** (a `SettingsChanged`'s settings set on the
  file sets of its ids). The import holds one at Reviewing and Writing; the Planning
  machine's `ReadFilesAgain` reads under one.

#### `candidates/` — what the server holds of a record

A **candidate** is a server record Find on server found that may be of the
same entity as an incoming record, or be the target of an external
reference. A **match** is a candidate once the import has graded it. Find
gives candidates, grading turns them into matches
(`gradeCandidatesOfImport`), and nothing after grading reads a candidate.

- **`RecordWithCandidates`** (`record-with-candidates.ts`) — **`Type`**
  `{ record, searchResult, serverRecordUnderDerivedId }`, what Find
  candidates found for one record: the incoming record, what `fhir-r4`'s
  `ResourceMatch.search` found for it (a `ResourceMatch.SearchResult`:
  **exact matches** by identifier, **fuzzy matches** by name, best grade
  first, both, or nothing; both only when every exact match is evidently
  another entity), and the server record under its
  derived id, read for every record whose provisional id is derived.
  **`make(parts)`** holds a record beside what was found for it, and
  **`nothingFound(record)`** is the nothing-found case: nothing by search,
  nothing under the derived id.
- **`RecordWithMatches`** (`record-with-matches.ts`) — **`Type`**, a
  class that answers `RecordKeyed`, `IncomingResource` and `FileSetMember`
  by asking its record, with the fields **`Parts`**
  `{ record, matches, matchesWithIncomingRecords }`.
  **`make(parts)`** holds the record beside what is matched to it as
  planning graded it (`gradeCandidatesOfImport`), and
  **`unmatched(record)`** beside nothing.
  **`matches`** is every server record matched to the
  record, each once (`sameStoredResource`), best grade first: those that
  answer to an identifier of it, by carrying one or by sitting under its
  derived id, and those its search found by name only, each with what it is
  a match on (`fhir-r4`'s `MatchBasis`), which gives its grade. It is the
  one answer to which server records may be of the same entity as the
  record, and how sure that is. A server record under the derived id that
  the search also found by name is held on what it is a match by identifier
  on. The model grades nothing: grading takes the rest of the import, so it
  is planning's (`gradeCandidatesOfImport`).
  **`matchesWithIncomingRecords`** is every other record of the import
  matched to the record, each a **`MatchWithIncomingRecord`**
  `{ incomingRecord, basis }`: that record's key and what the two are a
  match on, best grade first, then in merge order. Each of two that match
  holds the other; only Patients and Practitioners have any.
  **`certainMatchOf(recordWithMatches)`** is the only server match graded `certain`, `None` when none
  is and when several are (`fhir-r4`'s `ResourceMatch.onlyCertainMatchAmong`):
  a record is merged with nobody asked on this answer, so it does not take
  the matcher's word that there is one.
  Nothing here reads a match by how it was found: a rule reads its grade.
- **`LogicalReferenceMap`** (`logical-reference-map.ts`) —
  **`Type<Value>`**, values held under logical references, two that name
  one record being one key (`LogicalReference.key`). It holds each
  reference beside its value, so a reader gets the reference back.
  **`fromEntries(entries)`**; **`get`**, the value under one reference;
  **`entries`**; and **`map(logicalReferenceMap, transform)`**, the same
  references with what `transform` makes of each value. An import holds
  two, each under its external references. Find external reference targets
  gives a `Type<readonly FhirResourceWithId[]>`: the server resources found
  for each target, by identifier, since a logical reference carries no
  resource to search by name with. Planning grades them once
  (`gradeCandidatesOfImport`), as it grades a record's candidates, into a
  `Type<readonly ResourceMatch.Type[]>`, the external reference target
  matches the plan holds.
- **`ExistingRecord`** (`existing-record.ts`) — an existing record an incoming record could merge
  into: **`Type`** `{ resource, knownBy }`, its server resource and how the
  plan knows of it, a **`KnownBy`**: for a reason the matcher gives, or
  because someone chose it. **`Matched`** `{ basis }` is the first (for an
  the basis the entry holds for it, `RecordWithMatches.Parts`'
  `matches`, which for an identity match says whether it carries an
  identifier or only sits under the id Place derived for the record). **`ChosenByReviewer`** is the second (nothing
  the plan read from the server offered it). **`basisOf(knownBy)`** is
  what it is a match on, `None` for one the reviewer chose;
  **`hasEvidenceOfDifferentPatients(knownBy)`** whether that basis holds
  evidence that the two are records of different patients
  (`EvidenceOfDifferentEntities.PatientsAtOdds`);
  **`mayBeOfDifferentPatient(knownBy)`** whether they may be, which holds
  too when whose record it is is not known; and
  **`gradeIfMatched(knownBy)`** the grade its basis gives, `None` for one
  the reviewer chose.

#### `differences/` — where an incoming record differs from an existing one

- **`Difference`** (`difference.ts`) — one top-level field where an incoming record says
  something other than the existing record: **`FillsGap`** `{ field }` (the
  existing record has no value) or **`Overwrites`** `{ field }`, with **`is`**.
  It carries no value: callers read values from the two records by field
  name. `differencesOf` computes them.
- **`differencesOf(incoming, existing, equivalentLiteralReferences)`** (`differences-of.ts`) —
  the gap rule over two plain resources: the incoming record's, and the
  existing record as it stands. It knows nothing of plan order. A
  `Difference` fills a gap when the existing record has no value for its
  field, and overwrites one otherwise. There is one difference per
  top-level field that differs (`diffJson` over both sides' normalized
  fields) and that the incoming record has a value for. They are in the
  incoming record's field order, as `normalizedFieldsOf` writes it. An empty
  list means no difference. `resourceType`, `id`, `meta`, `identifier` and
  `text` are never a difference. A narrative describes the resource it was
  written for, so a merge never takes one as a field. The identifiers a
  merge adds are `IdentifierUnion.missingFrom`. It is a pure function: equal
  arguments give an equal list. **`fieldsRemovedBy(incoming, existing)`**
  is its other side: the top-level fields the existing record has a value
  for that the incoming record has none for, those writing it whole
  removes, in the existing record's field order. Both sides are read as
  `normalizedFieldsOf` writes them, so a field empty on either side has no
  value there. `identifier` is never removed, since the write keeps the
  existing record's own; a narrative or the rest of `meta`, though never
  a difference, is removed like any field. The page reads it for an
  edited merge's changed fields.
  `differencesOf` compares references by what they name, not by how they
  are spelt: a reference with a type and a qualified identifier drops its
  literal, and a reference by a literal alone is read under the one
  spelling of the literals equivalent to it. A reference that names its
  target either way compares without its `display`, FHIR's text
  alternative. So a stub written with a display reads the same as the
  import's reference without one. A reference that is only a display
  compares by it.
  Beside it, **`EquivalentLiteralReferences`**
  (`equivalent-literal-references.ts`) makes an import's equivalent literal
  references, the `fhir-r4` value that holds, under each literal naming one
  thing, the set of every literal naming it. A
  record is named by any of its file-set records' provisional literals and by
  the literal of each of its matches graded `certain` or `probable`
  (`MatchGrade.isPresumedMatch`), however it was found: the grade the
  matcher takes a stored Patient to be a record's patient on. A `possible`
  match, a stranger's record under a shared number among them, names
  another thing until the reviewer says otherwise.
  Records under one provisional literal share a set, and a literal two sets
  would claim is in neither. **`make(recordsWithMatches)`** reads each
  record's claims (`fhir-r4`'s `LiteralReferenceClaim`), each literal that
  names it beside its provisional literal. It is made
  once per plan, by `DifferencesMemo.make`. How two
  references compare under them is `fhir-r4`'s
  (`EquivalentLiteralReferences.withReferenceSpellingsUnified`). This `make` is not
  exported from the folder.
- **`DifferencesMemo`** (`differences-memo.ts`) —
  **`Type`** `{ equivalentLiteralReferences, recordsThatMayBeOfAnotherPatient,
  differencesFound }`: what an import's records are compared under, beside
  the differences found under it. `equivalentLiteralReferences` says which
  literals name one record. `recordsThatMayBeOfAnotherPatient` holds, under each
  record's incoming resource by identity, the literal of each server record
  matched to it that may be another patient's
  (`ExistingRecord.mayBeOfDifferentPatient`). `differencesFound` is
  a kitchen-sink `WeakTupleMap` from `ComparedResources`, `[incoming,
  existing]`, to differences, each resource by identity.
  **`make(recordsWithMatches)`** is the one place a memo is made. It makes
  the parts together, since differences found under other facts would be
  wrong. **`differencesOf(memo, incoming, existing)`** reads the differences
  the memo holds for the two resources. When it holds none, it finds them
  (`differencesOf`) and holds them. From a record that may be another patient's the
  field the two name their patient in is always among them, last, though
  two people named by one number read alike: the memo's rule, so Suggest
  and Review read one list. An edit is another resource than its record's
  incoming one, so the rule never holds of it: an edit names whom the
  reviewer had it name. The memo is one of the two mutable values a plan
  holds, with `ContributionsMemo`, and that is sound. A key's resources are
  never changed once made, and the same key always gives the same
  differences. The index exports it for `planning/` and `review/`.

#### `plan/` — the import plan and the batch it plans

- **`RecordChoice`** (`record-choice.ts`) — **`MergeIntoExistingRecord`** `{ existing,
  fieldsTaken }` (the top-level fields taken from the import),
  **`CombineIntoIncomingRecord`** `{ nextConstituent }`,
  **`SaveAsNewRecord`** or **`DontAdd`**. A combination into an incoming record
  says the record is the same thing as the incoming record under the key
  `nextConstituent`, the next constituent along the chain. It combines
  identity alone, so it takes no field. It
  holds a key, not a resource, so it is unchanged when the other record is
  edited or chosen for. What becomes of the record is read from its
  terminal record (`ImportPlan.terminalEntryOf`), never from this choice
  alone. **`Terminal`** is every other choice: a terminal choice, one
  that decides by itself what becomes of a record, as against the one that
  names a next constituent; **`isTerminal(choice)`** narrows to
  it. **`existingRecordOf`** is the existing record a choice merges into,
  `None` for every other choice; **`nextConstituentOf`** the key of the
  constituent a choice combines its record into, `None` for a terminal
  choice.
  **`mergesIntoSameRecord`** is whether two choices send the record into
  one record, by a merge or a combination: one server record by
  `fhir-r4`'s `sameStoredResource`, the incoming record under one key, or
  neither goes into another record. **`equivalence`** is one tag and, for
  a merge or a combination, one record by `mergesIntoSameRecord`, a merge into an
  existing record taking the same fields. Whether a record is undecided is
  the plan's to say (`ImportPlan.isUndecided`). The three merges
  a reviewer moves between, from a record's `Difference`s with `existing`:
  **`mergeFillingGaps(existing, differences)`** (the fields that fill a
  gap, as `suggestRecord` suggests), **`mergeTakingEveryField(existing,
  differences)`** (every differing field) and
  **`mergeTakingNoField(existing)`** (none).
- **`Suggestion`** (`suggestion.ts`) — **`Type`** `{ choice, reason }`, the choice `None`
  when the record is left undecided; **`Reason`**, a closed tagged enum
  with one reason per rule of `suggestRecord`, in rule order
  (`MatchCertain`, `MatchNotCertain`, `MatchesIncomingRecords`,
  `NamesNoPatient`, `NoMatch`), with
  its constructors. **`reasonForMatches(matches, changesOfMergeInto)`** is
  the one way a `MatchCertain` or a `MatchNotCertain` is made:
  `MatchCertain` when exactly one of `matches`
  is graded `certain`, holding what `changesOfMergeInto` gives of that one
  (**`MergeChanges`**), else `MatchNotCertain`. So a reason never says what
  its matches do not.
  The reason holds the matches it was reached on, and nothing else of a
  plan entry does: `MatchCertain` and `MatchNotCertain` each hold
  `matches`, every server record matched to the record, at least one, each
  once, best grade first, as Grade gave them; `MatchesIncomingRecords`
  holds `matchesWithIncomingRecords`, every other record of the import
  matched to one the server holds no match of, as Grade gave them;
  `NamesNoPatient` and
  `NoMatch` hold none, so a record with no match cannot hold one.
  **`matchesOf(reason)`** reads the server records, none for those three,
  and **`matchesWithIncomingRecordsOf(reason)`** the import's own, none for
  any reason but `MatchesIncomingRecords`.
  `MatchCertain` also holds what the merge it suggests changes
  of the server record, found as the record is suggested, its
  `differences` and the `identifiersAdded` the server record lacks, each
  against the server record with what has accumulated into it applied. A
  choice or an edit the reviewer makes since changes neither.
  **`make(choice, reason)`**; **`isAskedOfReviewer(reason)`**,
  whether the reviewer is asked about a record suggested for the reason,
  which lists it under Needs a decision (an **`AskedOfReviewerReason`**);
  and **`blocksImportWithNoReviewer(reason)`**, whether such a record keeps
  an import with no reviewer from writing anything while it has no choice:
  `MatchNotCertain` and `MatchesIncomingRecords`, since a record that names
  no patient is suggested Don't add.
  Each matches on every reason, so a new reason must be placed in both.
- **`RecordReviewed`** (`record-reviewed.ts`) — the trait of a value that
  holds one record as reviewed. Its **`Type`** extends
  `IncomingResource.Type`, and a method under **`symbol`** answers with the
  **`Review`** `{ suggestion, chosen, edit }`: what the plan suggested and
  why, the choice the reviewer made over it, and the reviewer's edit of the
  incoming resource. A `PlanEntry` holds the three as its own fields and
  answers with itself, and a
  `PlanResolution.ResolvedRecord` by asking its entry
  (**`reviewOf(holder)`**, for a holder to answer with). A `FileSetRecord`
  and an `IncomingRecord` do not answer: nothing has reviewed them. Review
  does the same to the choice and to the resource, each with what came,
  what the reviewer put over it, and the result:
  - The choice: **`suggestedChoiceOf(holder)`** is the suggestion's;
    **`effectiveChoiceOf(holder)`** the choice the import makes, the
    reviewer's, else the suggestion's, `None` while neither chose;
    **`effectiveChoiceIfMergeIntoExisting(holder)`** that choice when it
    merges the record into an existing record;
    **`nextConstituentOf(holder)`** the key of the next constituent it
    combines the record into, and **`isCombinedIntoIncoming(holder)`**
    whether it does; **`isUndecided(holder)`** whether there is no
    effective choice, read of the entry alone (whether anything is decided
    for a record combined into an incoming record is
    `ImportPlan.isUndecided`, which asks it of the terminal entry);
    **`isChanged(holder)`** whether the reviewer chose other than the
    suggestion's choice.
  - The resource: **`editIfAny(holder)`** is the reviewer's edit;
    **`reviewedResourceOf(holder)`** the resource as reviewed, the edit,
    else the incoming resource; **`isEdited(holder)`** whether there is an
    edit.

  **`isAskedOfReviewer(holder)`** reads the suggestion's reason alone
  (`Suggestion.isAskedOfReviewer`), so it stays true once the reviewer
  chose. The trait is where review ends, never what resolving makes of it
  (the record's id, its label, its resource as resolved, what is written).
  Only a plan entry changes a review (`PlanEntry.withChoice`,
  `withChoiceCleared`, `withEdit`), since a choice the edit does not stand
  under removes it (`PlanEntry.keepsEdit`). A function that reads several
  traits of one value takes their intersection, as `RecordEditLinks` in
  `importer-react` takes a `RecordKeyed.Type & RecordReviewed.Type`.

- **`PlanEntry`** (`plan-entry.ts`) — the plan's entry for one incoming
  record. **`Type`** is `{ record, suggestion, chosen, edit }`. It holds the
  `IncomingRecord` whole. Its matches are those its suggestion's reason
  holds, read by **`matchesOf(entry)`** (`Suggestion.matchesOf`), the one
  place an entry keeps them. **`make(record, suggestion)`** makes one with
  nothing chosen or edited. The id its record is saved as new under is
  read off the entry, never stored or drawn:
  **`idIfSavedAsNew(entry)`** is the record's provisional id, unless a
  match of the record sits under it (the same type and id): a record is
  never saved as new under the id of one of its matches, since the write
  would replace that server record. Past the provisional id, each id tried
  is a hash of the one before it (`deterministicNextIdByHashing`, over
  `localResourceId` with a salt that names no identifier system), and the
  first no match sits under is taken. An entry's record and matches never change,
  so the id is a function of the entry alone, the same on every read.
  The server record under a record's derived id is always among its
  matches, which `grade-candidates.test.ts` holds as a property, and a record
  saved as new beside one carries the same identifiers, so the next
  import's search finds it. It is record keyed (`RecordKeyed`), holds an incoming resource
  (`IncomingResource`) and holds its record as reviewed (`RecordReviewed`),
  which gives its effective choice and its resource as reviewed; how the
  plan counts the entry is
  `PlanResolution.Label`. **`idIfAdded(entry)`** is the id the record is
  added under, by the effective choice
  (`RecordReviewed.effectiveChoiceOf`): the existing
  record's for a merge, its `idIfSavedAsNew(entry)` for save as new, none
  for don't add, for no choice, and for a combination into an incoming record. It
  reads the entry alone; Resolve reads the plan's `ImportPlan.idIfAdded`,
  which asks it of the record's terminal entry.
  **`hasIdentityMatchThatMayBeItsOwn(entry)`** is whether a server record
  matched to the record by identifier may be its own: no evidence says the
  two are different entities (the `ByIdentifier` basis'
  `evidenceOfDifferentEntities` is `None`). A match whose patient is graded
  only `possible` still counts, unless the stored patient is evidently
  someone else: that grade alone says only that whose record it is is not
  known.
  Such a record goes to the server record, never into another incoming one
  (`combineIncomingRecords`, `SamePersonQuestion`). Its tests pin it true for
  a server record carrying the record's identifier, and false when nothing
  is found, for a record by name alone, and for one carrying the
  identifier that is evidently a stranger.
  **`identityMatchesThatMayBeItsOwnOf(entry)`** are those server records.
  It also has
  **`reviewedResourceIfChosen(entry, choice)`** (the
  resource as reviewed once `choice` is made: the edit when `choice` keeps
  it, else the record's resource; what a choice on offer reads its values
  and differences off), **`existingRecordsToMergeInto`** and its transitions
  **`withChoice`**, **`withChoiceCleared`** and **`withEdit`**. An edit is
  made over where it starts, so `withChoice` and `withChoiceCleared` keep
  it only where it still stands: **`keepsEdit(before, after)`**, when the
  two entries' effective choices both go into the same record, by a merge
  or a combination (`RecordChoice.mergesIntoSameRecord`), or neither goes
  into another record, no choice
  counting as Don't add. A move among no choice, Save as new and Don't add
  keeps it, and so does one into the same existing record whatever fields
  it takes, since an edited record's own fields taken are not laid over its
  edit (`MergeSequence`). A choice that combines the record into an incoming one
  removes it: nothing is written for the record from then on. Its tests
  pin the edit kept between two choices into one incoming record, and
  removed by a move into, out of or between merges and combinations. `withChoice` of a choice
  equal (`Equal`) to the one
  the entry holds gives back the entry itself, so the resolution memo
  keeps what it found for it.
  **`existingRecordsToMergeInto(entry)`** is every `ExistingRecord` the entry's
  record could merge into, each stored resource once (`sameStoredResource`, the
  first one listed). First come the record's matches
  (`PlanEntry.matchesOf`), best grade first, those no suggestion
  pre-selects included.
  Last comes the existing record the reviewer's own choice (`chosen`)
  merges into, when no match is it: `ChosenByReviewer`.
- **`SamePersonQuestion`** (`same-person-question.ts`) — whether several
  records of the import are one person, or one doctor, asked once for all of
  them. **`questionsOf(plan)`** reads the questions off the plan's
  suggestions, which no choice changes, so nothing holds a question or its
  answer: the answer is the choices the records have. A question's
  **`Type`** is `{ records, tickedAtFirst, existingRecordsOffered }`.
  `records` are those that match each other, straight or through others, in
  merge order, each a **`RecordAskedAbout`** `{ entry, matches }`. At least
  one is suggested by the question (`MatchesIncomingRecords`); one with a
  server match is listed when it matches such a record. A match between two
  that each have a server match is held nowhere and ties nothing. Each
  record is in one question at most.
  `existingRecordsOffered` are every server record a record of the question
  may be, each once, in merge order: each match of one whose server match is
  uncertain (**`hasUncertainServerMatch(entry)`**), and the server record one
  with an identity match that may be its own goes to, which is in no
  combination, so another record joins it there.
  **`existingRecordsStillOfferedOf(plan, question)`** are those the
  question offers as the choices stand, in the same order: each a record
  still asked about may be, and each a record of the question already goes
  into, by an identity match or a choice on its own card, each once. A
  server record only a record decided on its own card may be is not
  offered: that record said it is not that one. An answer puts the one
  person into one of those, or saves them as new, which says they are none
  of those. Its tests pin it as records are saved as new or sent to a
  server record on their own cards, and with a record that goes to one by
  its identifier.
  **`tickedAtFirstOf(records)`** are the records presumed one: tied by
  matches graded `certain` or `probable`, or by any match of a Practitioner,
  since a family name in common among one person's doctors is most likely one
  doctor. None when any two of those are evidently different entities, when
  presumed matches tie them in several groups, since only the order of the
  files could say which to tick, or when no two are tied. A record that goes
  to a server record is not ticked. It takes the records of a question, or
  those still asked about, whose matches with the rest then count for
  nothing.
  **`presumptionOf(records)`** says why: a **`Presumption`**, `OnePerson`
  with the `records` ticked, `OnePersonButAtOdds` with those that would have
  been and the first two `atOdds`, with the evidence (**`TwoAtOdds`**),
  `SeveralPeople` with the `groups`, or `NoTwoTheSame`.
  The records, the ticks and the server records offered are read off the
  suggestions, so a plan finds them once, when it is made
  (`ImportPlan.Type`'s `samePersonGroups`, **`Group`**s of keys), and
  `questionsOf` gives them with the entries as they stand.
  **`stillUndecidedOf(plan, question)`** are the entries that wait for the
  answer: suggested by the question, with nothing decided for their record,
  those combined into an undecided one included, as after its reset. Not
  those combined by hand with a record of an uncertain server match: which
  server record they all are is asked then, at the terminal one
  (**`isAskedAboutOnServer(plan, entry)`**), and who they are is answered.
  **`stillAskedAboutOf(plan, question)`** are those and the records listed
  beside them with an uncertain server match and no choice: what
  `tickedAtFirstOf` takes to tick a question asked again.
  **`isDecidedByAnswer(entry)`** is whether what becomes of a record is its
  question's answer to say: it is suggested by the question
  (`MatchesIncomingRecords`), so it has no choice of its own until the
  answer, and no card of its own; one listed for a server match of its own
  is not. **`isStillUndecided(entry)`** is that and no choice yet, read off
  one entry alone.
  **`isOfResourceTypeAskedAbout(resource)`** is whether a resource is of a
  type a question asks about, the people of an import: Patients and
  Practitioners, whose records match one another by name.
  **`referrersLeftUnlinkedOf(plan, question)`** are the entries that name one
  of its records by a number several of them carry, in a file that does not
  say which, and are linked to none as the choices stand: who a settled
  question leaves on nobody.
  **`savedAsNewBesideTicked(plan, question, ticked)`** are the
  keys a combination of `ticked` also answers for as Save as new: each still
  undecided, unticked, and matching no other left so. Two left unticked that
  match each other stay undecided. A match with a record listed for an
  uncertain server match keeps no record asked about, since that record is
  decided on its own card: one left unticked whose only such match is with
  it is saved as new, though the two may be one person. The card lists
  both, says those left unticked are saved as new and says the other is
  decided on its own card (a test pins it). **`questionAskingAbout(plan, key)`** is
  the question a record is in. Two properties pin that no order of the files
  changes which records are asked about together, which are ticked or how
  many decisions there are, and that each record left undecided by its
  matches in the import is in exactly one question.
- **`Contribution`** (`contribution.ts`) — **`Type`**, what one incoming
  record brings to `existing`, by what decides the content written:
  **`TakenFields`** `{ existing, incomingResource, fieldsTaken }`, the
  fields taken from `incomingResource`, its resource as reviewed or that
  resource with its references resolved; or **`Rewrite`**
  `{ existing, edit }`, the reviewer's edit, which replaces the existing
  record's content whole (the fields the choice takes stay on the choice).
  **`resourceOf`** is the resource either brings. **`fromMerge(entry,
  merge, incomingResource)`** is what the entry's record contributes by
  `merge`, for a caller that has read that the entry's effective choice is
  that merge: a `Rewrite` when the entry is edited, else `TakenFields`
  with the fields the merge takes.
  **`fromEntryIfMerge(entry, incomingResource)`** reads the effective
  choice itself, and gives `None` when it is not a merge into an existing
  record. **`MergeChoice`** is the choice that merges a record into an
  existing record, which `resourceEditStartsFrom` reads too.
- **`MergeSequence`** (`merge-sequence.ts`) — **`Type`**: the contributions
  to one existing record, a non-empty list in merge order, one per
  incoming record that merges into it. It is built on the first one's
  `existing` (**`existingOf`**).
  The contributions are applied one at a time, in merge order: an
  **`Applied`** `{ existing, base, takenFields, identifiers,
  isContentChanged }` is the existing record with those so far applied, not
  yet rebuilt. **`nothingAppliedTo(existing)`** starts it: its base is the
  existing record, nothing taken, its own identifiers.
  **`withContributionApplied(readFields, applied, contribution)`** applies
  the next: a `Rewrite` makes its edit the base and drops the fields taken
  so far; `TakenFields` lays the fields it takes over them, later ones
  winning; either adds the qualified identifiers its resource carries that
  the identifiers so far lack (`IdentifierUnion.union`). A
  **`FieldsReader`** reads a resource's encoded fields: **`fieldsOf`**, or
  one that gives back what it read before (`ContributionsMemo`).
  **`existingWithContributionsAppliedFrom(readFields, applied)`** rebuilds
  the existing record from an `Applied`, under its own id, its base's fields
  with the taken fields over them and the identifiers so far, when the
  contributions change it: one is a `Rewrite`, takes a field or adds an
  identifier. Else it is the existing record itself, the same object.
  **`rebuiltIfChanged(mergeSequence)`** and
  **`existingWithContributionsApplied(mergeSequence)`** apply a whole
  sequence that way, each resource encoded afresh: the rebuilt record or
  `None`, and the rebuilt record or the existing record itself.
- **`ContributionsMemo`** (`contributions-memo.ts`) — **`Type`**
  `{ contributionsFound, appliedFound,
  existingWithContributionsAppliedFound, fieldsFound }`, kitchen-sink
  `WeakTupleMap`s, each key's objects by identity.
  `contributionsFound` holds, by `[entry]`, what the entry's record
  contributes as the walk in merge order reads it: by its effective
  choice, bringing its resource as reviewed, `None` when it merges into
  no existing record. `appliedFound` holds, by a merge sequence's contributions, the
  `MergeSequence.Applied` of them, each made from the one held for the
  sequence without its last contribution.
  `existingWithContributionsAppliedFound` holds, by the same key, the
  existing record rebuilt from it. `fieldsFound` holds each resource's
  encoded fields (`MergeSequence.fieldsOf`) by the resource.
  **`make()`**; **`contributionIfMergeOf(memo, entry)`** and
  **`existingWithContributionsApplied(memo, mergeSequence)`** read what
  the memo holds, else make it (`Contribution.fromEntryIfMerge`,
  `MergeSequence.withContributionApplied`,
  `MergeSequence.existingWithContributionsAppliedFrom`) and hold it. So
  from one walk to the next, the merge sequence ahead of a record is made
  of the same contributions while their entries are the same objects, the
  same contributions give back the same applied record, and
  `DifferencesMemo.differencesOf` finds the differences it holds. A
  sequence one contribution longer than one held costs one contribution,
  and no resource is encoded twice. Behind a changed entry, each later
  record into the same existing record gets the record with the new
  sequence applied: a new object, unless that sequence changes nothing and
  it is the existing record itself. Each value is a function of its key
  alone, so a value found once stays right for any plan. Resolve's
  contributions bring the resource with its references resolved, and are
  not held here. The index exports it for
  `planning/`, `merging/` and `review/`.
- **`ImportPlan`** (`import-plan.ts`) — **`Type`** `{ entries,
  recordReferences, differencesMemo, contributionsMemo,
  externalReferenceTargetMatches, samePersonGroups }`. **`make`** finds the
  last from the entries (`SamePersonQuestion.groupsAmong`).
  `entries` are in plan order, one per incoming record. `recordReferences`
  are the references between their records, the `RecordReferences` they
  were suggested with. They
  depend on the records alone, so `landReferences` and the page read them
  off the plan. `differencesMemo` is the `DifferencesMemo` they were
  suggested with. It depends on the records and their matches alone, so every difference
  in the plan is measured by its equivalent literal references.
  `contributionsMemo` is the `ContributionsMemo` the suggestions applied
  what had accumulated into existing through. Every copy of a plan shares
  both memos, and a read again makes new ones.
  `externalReferenceTargetMatches` holds each external reference beside the
  server resources matched to its target, each graded, one entry per `recordReferences`'
  external reference (a `LogicalReferenceMap.Type<readonly ResourceMatch.Type[]>`). **`make(plan)`** takes the whole
  `Type`. Its caller keeps one rule: `differencesMemo` is the memo made from
  the records with matches the entries were suggested from (`DifferencesMemo.make`).
  Outside tests, `suggestPlan` is where a plan is made.
  **`withEntries(plan, entries)`** puts its entries in place, maybe
  with other choices, and keeps the rest (`carryChoicesOver`). **`get`** reads
  the entry for one record key.
  **`terminalEntryOf(plan, entry)`** is the terminal entry of `entry`'s
  record: its own, unless its effective choice combines it into another
  incoming record, when it is the terminal entry of that record. So a chain
  of combinations is followed to its end, and the entry given back never
  combines into an incoming record itself. It is `None` when the chain names a
  record the plan holds no entry for, or comes back on itself. It is the
  one place that says every constituent of a record goes where its
  terminal constituent goes: their content, id and choice are those of the
  terminal one. It is read from the choices each time and stored nowhere,
  so no choice leaves a stale answer. **`terminalChoiceOf(plan, entry)`**
  is the choice that decides what becomes of the record: the effective
  choice of the terminal entry, a `RecordChoice.Terminal`,
  `None` while that entry has no choice and when there is no such entry.
  **`isUndecided(plan, entry)`** is whether the terminal entry has no
  effective choice (`RecordReviewed.isUndecided`), or there is none, which
  blocks the write. **`idIfAdded(plan, entry)`** is the id the record is
  added under: the one its terminal entry adds its record under
  (`PlanEntry.idIfAdded`); `None` when it is not added, and when nothing
  is decided. It reads the plan's
  choices alone, so resolving has every id before any record lands, and a
  resolved record written or linked is written under or links to the same
  one. A record left out as unneeded keeps this id, though it is neither
  written nor linked. **`keysToDecide(plan)`** is the keys of the records a
  decision is waited on, each once, in plan order: for each undecided
  record, its terminal record, or the record itself when it has none, and
  for the records waiting on one same-person question the first of them
  (`SamePersonQuestion.firstStillUndecidedByKey`). So
  the constituents of one record are one decision, and so are the records
  that may be one person. Their tests pin a
  record combined into another read through its terminal one, saved as new and then not added, every
  other record read through itself, and `None` for a chain that comes back
  on itself or names a record the plan does not hold, which leaves the
  record `Open` and blocks the write. **`choose(plan, keys, choice)`**,
  **`reset(plan, keys)`** and **`setEdit`** each make an entry's own
  transition on the entries of the records they name. `choose` and
  `reset` also remove the edit of every record after a changed record in
  merge order (`IncomingRecord.inMergeOrder`) that merges into an
  existing record the changed record merged into or now merges into
  (`sameStoredResource`), when the changed record's contribution
  (`ContributionsMemo.contributionIfMergeOf`) changes: that record's edit
  started from the existing record with the changed record's contribution
  applied (`resourceEditStartsFrom`). A choice that leaves the
  contribution as it was, such as Don't add to Save as new, removes none.
  `setEdit` removes no other record's edit.
  **`keysWithEditRemoved({ before, after })`** is the key of each record
  edited in `before` whose edit `after`, the plan after a change, no
  longer holds: the edits a change removes, its own records' and later
  records' alike (`ReviewMachine.editsRemovedBy`).
- **`BatchAsRead`** (`planned-batch.ts`) — a batch as read: its file sets,
  read or unreadable, in plan order (`fileSets`), each holding the settings
  it was read under; the picks a format claimed that are in no file set,
  because its `groupBy` rejected them (`unreadableFiles`); the picks no
  format claimed, the picked files themselves (`unrecognizedFiles`); the
  picks that are the same file as an earlier pick, none read, each a
  **`DuplicateFile`** naming the pick it is the same file as
  (`duplicateFiles`); and when it was first read
  (`readAt`), in the reader's time zone then: the read takes it from
  `DateTime.nowInCurrentZone`, so its side effects require
  `DateTime.CurrentTimeZone`. The Planning machine's side effects take it and its reads
  answer with it. **`fileSetRecordsOf(batch)`** is every file-set record its file sets bring,
  file set by file set: the plan's order. **`notesOf(registry, batch,
  fileSet)`** is every note of a file set: those its decode left, then
  one for each answered question whose answer is unexpected and whose
  question has a reviewer's note (`FileSetNote.fromUnexpectedAnswer`, an
  `AttentionNeeded`), then those its format's `notesAcrossFileSets` makes of
  it beside the batch's other read file sets of the format; none for a file
  set that could not be read. A note of an answered question is derived from
  the answer the file set holds, never held beside it. A note about several
  file sets is held by none of them, so a file set read again cannot leave
  another's stale; every reader of a file set's notes goes through
  `notesOf`. Its registry is a **`NotesRegistry`**, each
  format's `notesAcrossFileSets`, which `ReadRegistry` and both registries
  satisfy. **`fileSetWithId(batch, fileSetId)`** is the one lookup from a
  file set's id to the file set of the batch, for whatever names a file set
  by its id (`FileSetMember.takenFrom` of a record, a per-file-set count, the settings
  status). It throws for an id that names no file set of the batch, a
  defect: every such id is read off the batch's own file sets, and a read
  again gives each file set back under its id.
- **`PlannedBatch`** (`planned-batch.ts`) — a
  `BatchAsRead` and its plan. The Planning machine hands it on. Each
  choice of the reviewer gives a new one, under review as a `Review`
  (`review/`), which the import holds from Reviewing to Done. `readAt` is when the files were first read, so the page names a
  person the same way after a read again and dates an instant in the
  same zone.

### `src/merging/` — the walk in merge order

Not a step, and not exported from the package. Suggest (`planning/`) and
Resolve, carrying choices over and the possible merges (`review/`) use it through
its index, which exports `MergeSequencesByExistingRecord`,
`decideEntriesInMergeOrder` and `accumulatedIntoExistingOfEach`. What one
record contributes (`Contribution`) and the contributions to one existing
record applied (`MergeSequence`) are in `domain/plan/`.
`decideEntriesInMergeOrder` walks the plan for `suggestPlan` and
`carryChoicesOver`, and `accumulatedIntoExistingOfEach` for the plan's possible
merges. It imports `domain/` alone.

Merge vocabulary:

- A **merge** is the choice `RecordChoice.MergeIntoExistingRecord`: an
  incoming record going into an existing record. Identity always merges:
  the existing record keeps its id, the incoming record's identifiers are
  added to it, and references to the incoming record land on it. Content
  merges only when fields are taken (`fieldsTaken`). So what the page
  labels `LinkToExisting` and `Update` are both merges.
- **Incoming** and **existing** are the two sides of a merge, always this
  pair: the incoming record is the one merged in, the existing record the
  server record it goes into. At the resource level, the incoming record's
  resource is the `incomingResource`.
- A **contribution** is what one incoming record brings to one existing
  record. A merge that takes no field still contributes its identifiers.
- A **merge sequence** is the contributions to one existing record, in
  merge order (`IncomingRecord.mergeOrder`): one per incoming record that
  merges into it.
- Records merge one at a time, in merge order. What has **accumulated into
  existing** when a record's turn comes is, for each existing record, the
  merge sequence of the records that merged into it first
  (`accumulatedIntoExisting`). The record's own contribution is in none of
  them.
- A **possible merge** is an existing record a record could merge into,
  how the plan knows of it, the existing record with what has accumulated
  into it applied, and the differences of the record's resource from it. A
  search's **result** is something else: the server records Find candidates
  found.
- A **combination into an incoming record** (`RecordChoice.CombineIntoIncomingRecord`)
  says two records of the import are one. Records combined together are the
  **constituents** of one record. One of them is **terminal**: the entry
  at the end of the chain of combinations (`ImportPlan.terminalEntryOf`), whose
  choice decides where they all go; the rest are its **other
  constituents**. Every constituent gives its identifiers, and the
  references to it, to that record. Content comes from the terminal
  constituent, plus whatever the reviewer's edit takes from the others. The
  walk in merge order reads no contribution from an other constituent
  (`Contribution.fromEntryIfMerge`); Resolve reads where it goes from its
  terminal record (`PlanResolution.LandedChoice`).
- File-set records under one key are not a merge: which of them the
  record is taken from is `IncomingRecord`'s decision.

- **`MergeSequencesByExistingRecord`**
  (`merge-sequences-by-existing-record.ts`) — **`Type`**: each existing
  record's merge sequence, by the existing record it goes to. It is a
  kitchen-sink `TextKeyedMap` of `MergeSequence.Type`, keyed by the
  existing record and told apart by its stored literal
  (`literalReferenceOf`, its `Type/id`). So a caller hands it the existing
  record, never the literal. An existing record nothing contributes to is
  absent.
  **`withContribution(mergeSequencesByExistingRecord, contribution)`** adds
  one after those already there, from **`empty`**. The walk in merge order
  adds each entry's as it goes, made from
  `RecordReviewed.reviewedResourceOf(entry)`.
  **`fromContributions(contributions)`** makes the whole of contributions
  in merge order. Resolve makes each record's contribution once, from its
  resource with its references resolved, and makes its records' merge
  sequences with it.
  **`applyTo(contributionsMemo, mergeSequencesByExistingRecord, existing)`**
  is `existing` with the contributions to it applied, the record the memo
  holds for them (`ContributionsMemo.existingWithContributionsApplied`),
  itself when there are none. The contributions may name it through another instance of its
  resource. Then the result is built on the first contribution's
  `existing`.
- `walk-in-merge-order.ts` — the walk in merge order
  (`IncomingRecord.inMergeOrder`) of values that each hold a plan's
  `record`. A step of the walk (`WalkStep`) takes what has accumulated
  into existing when a value's turn comes. It gives what the walk gives
  for that value, beside what has accumulated once it is passed. An
  entry's contribution is added by its effective choice, bringing its
  resource as reviewed: the one the plan's `ContributionsMemo` holds for
  the entry (`ContributionsMemo.contributionIfMergeOf`,
  `MergeSequencesByExistingRecord.withContribution`). The results come back
  in plan order. Two functions walk, each taking the memo first.
  **`decideEntriesInMergeOrder(contributionsMemo, values, decideEntry)`** is for choices
  decided during the walk. `decideEntry` is handed
  `accumulatedIntoExisting` and a value holding its `record`, and gives
  the record's plan entry, its choice decided. `suggestPlan` passes
  records with matches and `carryChoicesOver` plan entries.
  **`accumulatedIntoExistingOfEach(contributionsMemo, entries)`** is for a plan already
  decided. It gives each entry as an
  **`EntryWithAccumulatedMergeSequences`** `{ entry,
  accumulatedIntoExisting }`. The plan's possible merges read it.

### `src/planning/` — the Planning machine

A picked batch read as file sets and planned against what the server
holds, and the machine that waits on the files and the server's searches to
do it. It imports `formats/`, `domain/` and `merging/`.

Exports `FindCandidates`, `FindExternalReferenceTargets`, `PlanningFailure` and
`fileSetsOf`. `PlanningMachine` is exported for
`import-machine/`; the page names only its `Environment`, what the Planning
machine's handlers run with, and words its notice by `PlanningFailure`. `readPickedFiles`, `readFileSetAgain`,
`ReadRegistry` and `planImport` are exported for
`import-with-suggestions/` and headless callers. `groupFileSetRecords`,
`suggestPlan`, `claimPicks`, `PlacingFormat` and the other parts of Find on
server (`CandidateAnswers`, `ExternalReferenceTargetAnswers`) stay inside the folder: a test of another package
builds a plan with `importer-core/testing`.

#### `PlanningMachine` (`planning-machine.ts`)

Its state is `ReadingFiles { waitingOn }` (a `ReadFiles` or a
`ReadFilesAgain`) or `PlanningBatch { waitingOn }` (a `PlanBatch`). Its
starts are **`startReadingFiles(picks)`**, a read, and
**`startReadingFilesAgain(settings, plannedBatch)`**, a read again under
`settings`, each file set's requested settings (`RequestedSettings`). The
batch keeps the instant it was first read. Its side effects are
`ReadFiles { picks }`: read `picks`, each file set under its format's
`defaultSettings`; `ReadFilesAgain { batch, settings }`: read again the
file sets of `batch` whose settings in `settings` are not the ones they
were read under; and `PlanBatch { batch }`: match `batch`'s file-set records against
the server and plan them. Each `batch` is a
`BatchAsRead`. `ReadFiles` and `ReadFilesAgain` run Batch, Decode and
Place. `PlanBatch` runs Group, Find on server, Grade and Suggest, so in `PlanningBatch`
the machine waits on the server's searches.

Its events:

- `FilesWereRead { batch }`, `FilesWereReadAgain { batch }`: plan the
  batch as read.
- `BatchWasPlanned { plan }`: hand on the batch as read that the
  `PlanBatch` names, and its plan.
- `ReadingFilesFailed { failure }`: fail with the side effect that
  failed, and its `failure`, `FilesNotRead` or `ReadingTimedOut`.
- `PlanningBatchFailed { failure }`: fail with the side effect that
  failed, and its `failure`, `MatchingFailed`, `MatchingTimedOut`,
  `MatchesOutOfReach` or `StoredRecordUnreadable`.

The machine fails with a **`SideEffectFailure`** `{ sideEffect, failure }`:
the side effect that failed, and why, a **`PlanningFailure`**
(`planning-failure.ts`). Its **`Type`** is `FilesNotRead` (the files could
not be read, or read again), `ReadingTimedOut` (the read, or the read
again, outlasted its time limit on this device), `MatchingFailed` (their
records could not be matched against the server: a search or a read
refused, unanswered, or answered with what the client cannot read, naming
no stored record), `MatchingTimedOut` (the plan outlasted its time limit
waiting on the server's searches), `MatchesOutOfReach` (a search has more
matches than the client can ask the server for: `fhir-r4`'s
`NextLinkWithoutCursor`, which the same files meet again) or `StoredRecordUnreadable
{ storedLiteral }` (a search or a read answered with a stored record the
client cannot read, under `storedLiteral`). **`OfReadFiles`** is the two a
read fails with, and **`OfPlanBatch`** the four a plan fails with. Whether
a run ran out of time is decided here, from its cause, and nowhere else:
**`ofReadFilesCause(cause)`** reads a failed read's cause,
`ReadingTimedOut` when it outlasted its limit (a `TimeoutException`), else
`FilesNotRead`; **`ofPlanBatchCause(cause)`** reads a failed plan's,
`MatchingTimedOut` when it outlasted its limit, `StoredRecordUnreadable`
when a finder failed with one, `MatchesOutOfReach` when a search failed with
`NextLinkWithoutCursor`, else `MatchingFailed`. A stored record the client cannot read fails the plan
rather than drop out of the candidates: a Patient is searched by birth
date alone, so it may be a record of the same person as an incoming
Patient, and without it that Patient would be saved as new, a second
record of that person.

Its handlers: **`handleReadFilesSideEffect(registry, readFiles)`** reads the
picks (`readPickedFiles`) and answers with the batch as read, at the
clock's instant when the read starts; a failure is answered with why
(`PlanningFailure.ofReadFilesCause`).
**`handleReadFilesAgainSideEffect(registry, readFilesAgain)`** reads again,
concurrently, each file set whose settings changed (`readFileSetAgain`)
and answers with the batch as read again: every other file set as it was,
each in its place, and the instant the batch was first read; a failure is
answered with why, as a read's is.
**`handlePlanBatchSideEffect(findCandidates, findExternalReferenceTargets,
planBatch)`** finds what the server holds of the batch's records and external
references and plans them (`planImport`); a failure is answered with why
(`PlanningFailure.ofPlanBatchCause`).
A read or a read again that outlasts **`READING_FILES_TIME_LIMIT`** (five
minutes: reading runs on the device, but a DICOM study or long PDF reports
on a slow device take a while) answers `ReadingFilesFailed` as
`ReadingTimedOut`; a plan that outlasts **`PLANNING_BATCH_TIME_LIMIT`**
(five minutes: a big batch sends hundreds of searches) answers
`PlanningBatchFailed` as `MatchingTimedOut`.
**`handleSideEffect(environment, sideEffect)`** runs any of them. Its **`Environment<E, R>`**
`{ registry, findCandidates, findExternalReferenceTargets }` is the formats it
reads with and how it finds what the server holds. `R` is what the registry's
decodes and the two finders require between them. **`failedAnswerTo`** answers `ReadFiles` and
`ReadFilesAgain` with `ReadingFilesFailed` as `FilesNotRead`, and
`PlanBatch` with `PlanningBatchFailed` as `MatchingFailed`: a side effect
that never ran says nothing of time, of a stored record or of matches out of
reach.

#### `read-files/` — Batch, Decode and Place

The read of a batch, which `ReadFiles` and `ReadFilesAgain` run. It takes
the registry and a picked batch, and gives a `BatchAsRead` but for when it
was read. Batch claims the picks, Decode runs each claimed format's decode,
and Place finishes each file set.

- `read-picked-files.ts` — **`readPickedFiles(registry, picks)`** reads a
  picked batch as file sets for the import plan, planning nothing: it
  claims the picks (`claimPicks`) and decodes each claimed format
  concurrently under its `defaultSettings` (generic in `K`, so
  `registry[format]` and its settings stay correlated with no per-format
  `Match` branch), reading each decode as file sets (`fileSetsOf`). It
  gives the file sets, format by format in registry order; the picks a
  format's `groupBy` put in no file set (the decodes' `unreadableFiles`);
  the picks no format claimed; and the duplicates. **`readFileSetAgain(registry, fileSet,
  settings)`** reads one file set again under `settings`: its format's
  `decode` on its own picked files, then Place. A format's `decode` groups
  the files it is given, and its `groupBy` takes no settings, so given one
  file set's picked files it gives that file set back; anything else is a
  defect. The picked files keep the ids `claimPicks` gave them, so every
  batch-scoped key, and every record key built on one, comes out as
  before, and their content hashes, so their source files are minted
  under them. Decoding a PDF's text or a study's headers is the cost, so
  nothing else is decoded, and nothing is hashed.
- `claim-picks.ts` — the read half's claiming, over a
  **`ReadRegistry<R>`** (`format`, `detect`, `defaultSettings` and
  `decode` of each format's `FileImporter`, its decodes requiring `R`, the
  `sourceFileFormat`, `linkSourceFile` and `linkToSourceFiles` Place reads,
  and the `notesAcrossFileSets` `notesOf` reads — deliberately not the whole
  `BoundFormat`, so a test can stand up a fake registry with just those
  fields). A decode requires the `R` of the registry it is handed:
  `DecodeRequirements` for `formatRegistry`, `never` for a fake whose
  decodes read their bytes themselves. **`claimPicks`** splits the picker's
  `PickedFile.NamedBytes` by the format that claims each, a
  **`ClaimedPicks`**: the picks each format `claimed`, keyed by format,
  each a `PickedFile.WithContentHash`, the `unrecognized` ones, and the
  `duplicates`; and **`claimedEntries`** walks the claimed formats in
  registry order. **`claimPicks` is the one place a read hashes a pick**
  (`PickedFile.precomputeContentHash`, the digest a source file's `Attachment.hash`
  carries), so it is an `Effect`: a pick whose bytes are an earlier
  pick's, whatever its name or where it was picked from, is handed to no
  format and is a `DuplicateFile` of the first, since two copies of one
  file would be two file sets whose records share their provisional ids.
  A claimed pick carries its hash through its format's decode to Place,
  which mints its source file under it, and on into its file set.
  **`claimPicks` is the one place a pick's id is minted** — its position in
  the whole batch and its file name, so two `report.pdf`s out of two folders
  stay distinct and a settings re-decode, which hands the same files back,
  yields the same ids. Nothing above or below it mints one: a picker source
  produces `NamedBytes`.
  Its internal steps — `identifyPick` (the first claiming detector, via
  `FormatDetector.claiming`) and `claimPicks` — are module-level exports
  for this package's own steps and tests and are **not** re-exported from
  `index.ts`: the shell drives the whole read, never a leg of it.
- `place-decoded.ts` — **Place**'s steps, which `fileSetsOf` runs over
  each file set of a format's decode, reading the **`PlacingFormat`** off
  the format's importer (`sourceFileFormat`, `linkSourceFile`,
  `linkToSourceFiles`). **`mintSourceFiles`** mints a source file for
  **every** picked file (`PickedFile.mintSourceFile`, under the content
  hash the picked file carries, which the claim took; its
  `masterIdentifier` what the picked file identified itself as).
  **`linkAndStamp`** reads each record's resource under its
  provisional id, the ids the hooks read, and runs `linkSourceFile` over
  each source file with the set's resources in their sections, then
  `linkToSourceFiles` over every record with each picked file and its
  linked source file, then stamps every record's `meta.source`
  (`MetaSource.stamp`) with the set's **representative**, the picked file
  whose source file id is lexicographically smallest (a source file id is a
  content hash, so the stamp is independent of the order the files were
  picked in). It gives the set's file-set records, its source files
  (`FileSetRecord.fromSourceFile`) then its records
  (`FileSetRecord.fromRecordWithProvisionalId`, each detached again), keeping each
  set's records as they are; file-set records with equal keys, across sets and files,
  are grouped into one record by the plan (`planImport`).
- `file-sets-of.ts` — **`fileSetsOf(importer, settings, decoded)`** reads
  one format's decode of hashed picks, run under `settings`, as
  `FileSet`s, in the order of their first picked files. Each set it decoded goes through Place's steps,
  concurrently and each on its own: its source files minted
  (`mintSourceFiles`), its records placed (`DecodedFileSet.recordsWithProvisionalIdsOf`:
  provisional ids given, implied records added) with their
  references as decoded, then linked and stamped (`linkAndStamp`), under the
  set's id (`FileSetId.make`) and key prefix (`FileSet.keyPrefixOf`), so a
  format's hooks see the ids they read and `meta.source` is the set's
  representative. No reference between a set's records is resolved: where
  it lands is the reviewer's choice of the record it names. A `Read` file
  set's records are the file-set records `linkAndStamp` gives, its source files then
  its records, beside the notes its decode left and its answered questions. A set Place cannot finish (a source file that cannot be minted, an
  implied record its schema rejects, `FileImporter.SourceFileNotFound` from a
  hook) is `Unreadable`, and so is each set the decode rejected
  (`unreadableFileSets`). It never fails. The picks the format's `groupBy`
  put in no file set are in none of the file sets it gives: they are the
  decode's `unreadableFiles`. It provides `PickedFile.Format` from the
  importer's `sourceFileFormat`, so what it returns requires nothing.

#### `plan-batch/` — Group, Find on server, Grade and Suggest

The plan of a batch as read, which `PlanBatch` runs. Group takes the
batch's file-set records and gives its records and the references between
them. Find on server is two independent finders: Find candidates gives each
record beside what the server holds of it, and Find external reference
targets gives each reference that points outside the import beside the
server resources it names. Grade gives each record beside its matches,
each candidate graded once. Suggest gives each record its plan entry.

- `plan-import.ts` — **`planImport(fileSetRecords, findCandidates,
  findExternalReferenceTargets)`** groups the
  file-set records into records and finds the references between them once
  (`groupFileSetRecords`, by `RecordKey`). So two file sets bringing one
  record by its key identifier, or one `Binary` at one source URL, plan it
  once. It builds the records' queries (`buildCandidateQueries`) and has
  `findCandidates` (`FindCandidates.findCandidatesOnServer` or
  `FindCandidates.nothingFound`) answer them. It builds the external
  references' queries (`buildExternalReferenceTargetQueries`) and has
  `findExternalReferenceTargets`
  (`FindExternalReferenceTargets.findExternalReferenceTargetsOnServer` or
  `FindExternalReferenceTargets.nothingFound`) answer them. The two are
  independent and run at once (`Effect.all`, unbounded). Each finder's
  answers are assigned to the records or references that asked them
  (`assignCandidateAnswers` and `assignExternalReferenceTargetAnswers`).
  Then it grades every candidate (`gradeCandidatesOfImport`), which gives the
  records with matches and the external reference target matches, and
  suggests the plan from the two (`suggestPlan`).
  Neither finder handles the records or the references, so the plan is of
  the records it was asked about. Its tests pin that either finder giving
  more or fewer answers than queries dies, naming that finder. They pin that
  an entry a match sits under the provisional id of has another id
  if saved as new, and every other entry its provisional id. They pin that
  a re-import is the same as existing.
  Replaying what a first import through the plan wrote (`resolvePlan`,
  then `ImportWrite.of`), every entry's reason is `MatchCertain`,
  and `possibleMergeIntoPicked` finds no difference from the server record it merges
  into.
- **`groupFileSetRecords(fileSetRecords)`** (`group-file-set-records.ts`)
  — the step: `{ records, recordReferences }`, the import's records
  (`IncomingRecord.incomingRecordsOf`), each fill on the person the import
  says it is for (`settleMedicationDispenseSubjects`), and the references between them
  (`locateReferences`). It makes the import's only record key index
  (`RecordKeyIndex.make` of the records and of what the references by the
  identifiers they carry name), which the plan is handed in its record references.
  It is made before the fills' subjects are settled, which reads it, and
  still holds after: no record is named by its `subject`.
- **`settleMedicationDispenseSubjects(recordKeyIndex, fileSetRecords, records)`**
  (`settle-medication-dispense-subjects.ts`) — the records, each `MedicationDispense` on the
  person the import says it is for, the one rule of Group's that reads
  records under other keys. The fill's own file-set records come first: the
  person they name, whichever of them prevails, and no one when they name
  different ones. A fill none of them names anyone for takes the one
  the prescriptions they name agree on, as the prescription spells it: every
  `authorizingPrescription` of any of them that names a `MedicationRequest` of the import
  has a file-set record naming someone, and all that do name the same
  Patient. A prescription reference that is one of several records'
  (`RecordKeyIndex.namesOneOfSeveralRecords`) could be any of theirs, so it
  counts as no agreement. With none, the fill keeps the `subject` the
  most prevailing file-set record to state one gives (`IncomingRecord.leastToMostPrevailing`), else has none. References are compared by who they name
  (`PersonNamed`): `InImport`, the record of the import
  `RecordKeyIndex.recordKeyNamedBy` gives, or `OutsideImport`, by the text of
  the reference, its logical reference key or its literal. Each is read as
  the copy that holds it means it. One reference several records share,
  stated in two files, is no disagreement, though each file means its own
  record. When the fill, read from its own file set, would not name who was
  meant, the `subject` gains the literal Place wrote that person's record
  under. A `display`
  alone and a contained reference name no one, and are never a
  disagreement. A fill that names a contained resource and no one else is
  left as it is, never put on its prescription's person: the contained
  resource may be someone else. Its tests
  run every case in both orders, and a property pins that the order the
  files are picked in never decides who a fill is for.
- **`locateReferences(namedAndShared, recordKeyIndex, records)`** (`locate-references.ts`) —
  the `RecordReferences` of an import, in one pass, from its records;
  only `groupFileSetRecords` calls it. **`identifiersCarriedAmong(records)`** decides once per
  identifier, across the identifiers each record's resource carries, which
  records a reference by it could name (a decoded
  record beats an implied record, but not for a type a same-person question
  asks about (`SamePersonQuestion.isOfResourceTypeAskedAbout`, a Patient or
  a Practitioner): whether someone a file only names is the one another
  file holds is asked; several left are all contenders, even when
  one of them is keyed by that
  identifier). **`namedAndSharedOf(carriedIdentifiers)`** parts those with
  one contender, `named`, from those with several, `shared`. Which
  identifiers of its file-set records a record carries is settled once,
  where its resource is (`IncomingRecord.incomingRecordsOf`): an
  identifier only an implied file-set record that does not prevail
  carries is not among them, so it names no record. Place builds an
  implied record with its key identifier alone, so no record it makes
  loses one. It
  reads the references off each record's own resource
  (`IncomingResource.resourceOf`, the one that prevails among its
  file-set records), never off a copy that did not prevail. A record's
  referrers are the other records whose resource holds a reference that
  names it, read through the import's record key index
  (`namedRecordKeysIn`): by its provisional literal, its source URL or a
  logical reference, the kinds Resolve lands on it alike. They are in
  plan order, each once, however many of its references name it, so one
  that only names itself is not referenced. The record references hold
  that index (`recordKeyIndex`), so Resolve reads the same one. A logical reference is **not
  in the import** when no record carries its identifier: it is external,
  each distinct one once at its first-seen value (`kitchen-sink`'s
  `groupInOrder`), and the server is asked about it. One several records
  share is never external: the server is not asked about it.

Find on server (`find-on-server/`) is two finders with one shape: each
builds its queries, has its `Type` answer them, and assigns each answer to
the one that asked it. Only the `Type`s send anything. The two share no
query, answer or request: a type that both a record and an external
reference name is searched by identifier once by each.

Find candidates, for the records:

- **`buildCandidateQueries(records)`** (`build-candidate-queries.ts`) —
  takes the records; gives their **`CandidateQueries`**
  (`candidate-queries.ts`), one **`RecordQuery`** per record: its search by
  its resource (`MatchQuery.fromResource(IncomingResource.resourceOf(record))`)
  and the literal reference of its derived provisional id, to be read
  (`derivedLiteralReference`, `IncomingRecord.literalReferenceIfDerived`;
  `None` when its id is minted). Pure. **`derivedLiteralReferencesOf`** is
  every literal reference to read, in record order.
- **`FindCandidates`** (`find-candidates.ts`) — how an import finds what the
  server holds of its records: a **`Type`** takes the candidate queries and
  gives their **`CandidateAnswers`** (`candidate-answers.ts`), one
  **`RecordAnswer`** per record query, in their order: its `searchResult`
  and the `serverRecordUnderDerivedId` (`None` when its id is minted or
  nothing sits there). **`makeRecordAnswer`** and **`nothingFound(queries)`**,
  an empty answer to every query. A `FindCandidates.Type` never sees the
  records themselves. `planImport` and the imports with no reviewer take
  one. There are two:
  - **`findCandidatesOnServer(candidateQueries)`**: one
    `ResourceMatch.search` over every record's search, every grade, and one
    `readInBatch` of every derived literal reference
    (`CandidateQueries.derivedLiteralReferencesOf`), sent at once
    (`Effect.all`, unbounded), since neither needs the other's answer. The
    server records the reads found are held by the literal reference read,
    each answer joined to its read by position, and each record looks up
    its own. There is one search result per search by
    `fhir-r4`'s contract: `ResourceMatch.search` answers every query. The
    grading, certain, probable or possible, is `ResourceMatch.search`'s own:
    exact matches by identifier, and fuzzy matches by name for a Patient or
    a Practitioner none of them may be. Any failed search or read fails it (**`Failure`**): a
    failed search is not "no match". A search or a read answered with a
    stored record the client cannot read fails it naming that record
    (**`StoredRecordUnreadable { storedLiteral }`**,
    `stored-record-unreadable.ts`, read off the `ParseError` by
    `namingStoredRecordUnreadable`: the outermost stored record on the way
    to the value that failed), since it may be a match.
  - **`nothingFound`** is Find candidates with no server: nothing found for
    any query, and nothing is sent.
    Find external reference targets, for the references that point outside the
    import (`RecordReferences.Type`'s `external`):

- **`buildExternalReferenceTargetQueries(externalReferences)`**
  (`build-external-reference-target-queries.ts`) — gives their
  **`ExternalReferenceTargetQueries`** (`external-reference-target-queries.ts`),
  one **`ExternalReferenceQuery`** per external reference, in their order:
  the search for its target (`MatchQuery.fromLogicalReference`). Pure.
- **`FindExternalReferenceTargets`** (`find-external-reference-targets.ts`)
  — how an import finds what the server holds of its external references'
  targets: a **`Type`** takes the queries and gives their
  **`ExternalReferenceTargetAnswers`** (`external-reference-target-answers.ts`),
  one **`ExternalReferenceAnswer`** per query, in their order: the server
  resources found exactly for it, by identifier. A logical reference
  carries no resource to grade, so there is nothing to choose among.
  **`ExternalReferenceTargetAnswers.nothingFound(queries)`**. There are two:
  - **`findExternalReferenceTargetsOnServer(externalReferenceTargetQueries)`**:
    one `ResourceMatch.searchExactly` over every query, one identifier
    search per type, and no read. Any failed search fails it
    (**`Failure`**, `ResourceMatch.Failure`), and a stored record the
    client cannot read fails it naming that record
    (`StoredRecordUnreadable`).
  - **`nothingFound`**: nothing found for any query, and nothing is sent.

Both:

- **`assignCandidateAnswers(candidateQueries, answers)`** and
  **`assignExternalReferenceTargetAnswers(externalReferenceTargetQueries,
  answers)`** (`assign-answers.ts`) — assign each answer to the record or
  external reference whose query it answers, by position. The first gives
  what was found for each record (`RecordWithCandidates.Type`), in plan
  order. The second gives each external reference's candidates
  (`LogicalReferenceMap.Type<readonly FhirResourceWithId[]>`). A finder that gives
  more or fewer answers than queries is a defect, not a failure: it dies
  (`Effect.dieMessage`) naming the finder and the two counts, and never
  pairs a shorter list.

Suggest:

- **`suggestRecord(facts)`** (`suggest-record.ts`) reads as the rule list.
  Its **`SuggestionFacts`** are the record with matches, what has
  accumulated into existing when its turn comes
  (`accumulatedIntoExisting`), the differences memo, and the contributions
  memo it is applied through (`contributionsMemo`). It reads the grades of
  the record's server matches and nothing else of them. The one match graded
  `certain` (`RecordWithMatches.certainMatchOf`) is merged into, taking
  the fields whose difference fills a gap
  (`RecordChoice.mergeFillingGaps`), for a `MatchCertain` holding the
  merge's differences and the identifiers it adds
  (`IdentifierUnion.missingFrom`). A record with matches and none certain
  is asked about (`MatchNotCertain`), whatever references it: several
  server records answer to its identifiers, its one is a record of another
  patient, of a patient who is not certainly its own, or a Patient born on
  another day, or it is matched by name only,
  as each match's basis says. It is left undecided, whatever its matches'
  grades: picking one is how the reviewer confirms it, and the import waits
  until they do. A record the server holds no match of, but which other
  records of the import match, is left undecided too, however sure those
  matches are (`MatchesIncomingRecords`): no record is combined with another
  unless a reviewer says so. A record with no
  match at all that is missing its patient (`patientSubjectOfRecord`) is
  suggested not to be added (`NamesNoPatient`), and the reviewer is asked.
  Two kinds of record that name no patient are not asked about: one whose
  type is never one patient's record (a `Binary`, an `Organization`), and a
  source file. Any other record with no match is saved as new (`NoMatch`).
- **`patientSubjectOfRecord(record)`** (`patient-subject-of-record.ts`) is
  what a record's resource says of whose record it is, as planning reads
  it: `fhir-r4`'s `PatientSubject.of`, but for a source file
  (`isSourceFile`), the `DocumentReference` the import makes to hold a
  picked file, which planning reads as not about one patient, whatever
  subject it carries. Grade compares no patient of it: it is matched by the
  id derived from its bytes and name, so the server document there holds
  the same file. Suggest does not ask about one that names no patient: most
  formats name no subject on it, and it is kept all the same. Grade and
  Suggest both read a record's patient through it.
- **`gradeCandidatesOfImport({ recordsWithCandidates, recordReferences, externalReferenceTargetCandidates })`** (`grade-candidates.ts`)
  grades every candidate of an import, once, a function of what Find gave
  alone, and gives an
  **`ImportAsGraded`** `{ recordsWithMatches, externalReferenceTargetMatches }`:
  the records with matches (`RecordWithMatches.Type`s), in plan
  order; and the external reference target matches
  (`LogicalReferenceMap.Type<readonly ResourceMatch.Type[]>`), the resources found for each external reference's
  target graded with no resource and no patient to compare. It reads what Find
  candidates found for each record (`recordsWithCandidates`), the record references
  and the external reference target candidates. It is the Grade step,
  between Find on server and Suggest, in `planImport`. The records are graded in the order one
  depends on another. A record planning reads no patient of
  (`patientSubjectOfRecord`) is graded by what it and the server records
  say alone. A record that names a patient is graded after those, knowing
  what the import knows of that patient (`patientOfRecordNamedBy`, a
  `fhir-r4` `PatientOfQuery`, the matcher's `patientOfQuery`). For most
  that is `MatchedTo` the server Patients matched to that patient:
  the matches of the record of the import the reference names or, when the
  import holds none, the external reference target matches of the
  identifier she is named by. `fhir-r4`'s matcher reads two things of
  them: whether a server record is another patient's, and how sure it is
  that the two records' patients are one, which the record is graded no
  better than. So a record whose Patient is only a `probable` match is
  `probable` at best, and is asked about beside her. A record that names
  one of several Patients of the import, by a number they share and its own
  file set holds none or several of (`RecordKeyIndex.namesOneOfSeveralRecords`), is handed over as
  such (`OneOfSeveral`): whose it is is not known, so every
  match of it is `possible` at best and it is asked about.
  Which record of the import a reference names is known here and nowhere in
  the matcher; the rule itself is `fhir-r4`'s. It reads what Find gave the
  record's patient, never a suggestion, so no order of the records changes
  it. The records that name no patient, but for an implied one nothing names, are graded against each other too:
  each pair `fhir-r4`'s matcher finds among them (`matchingPairsAmong`) is
  written on both its records (`matchesWithIncomingRecords`).
  **`gradeCandidatesOfRecord(recordWithCandidates, patientOfRecord)`** is one record's matches,
  as `fhir-r4`'s matcher grades everything found for a query
  (`gradeCandidates`): each server record once, best grade first.
- **`suggestPlan(recordsWithMatches, externalReferenceTargetMatches,
  recordReferences)`** (`suggest-plan.ts`) is a function of data alone.
  `recordsWithMatches` is what `gradeCandidatesOfImport` gives: the records
  with matches, in plan order, and `externalReferenceTargetMatches` the external
  references' beside them. It makes the differences memo of the records with matches
  (`DifferencesMemo.make`) and suggests every record in merge order with it.
  It returns the plan (`ImportPlan.make`): its entries in plan order, the
  record references, that same memo, the contributions memo it made, and the external reference target matches.
  So the plan's first possible merges read the differences Suggest found. Its
  `suggestNext` decides each entry in merge order (`decideEntriesInMergeOrder`).
  Each suggestion reads `accumulatedIntoExisting`. Say a record merges
  into a server record that a record before it in merge order merges into.
  Then it is compared with that server record with what has accumulated
  into it applied.
  So a gap two records could fill is suggested to the decoded one, never
  to an implied record the write may drop.

### `src/review/` — the Review machine

A planned batch under review: the machine that waits on the reviewer, the
review a page reads off a planned batch (`reviewOf`), the possible merges,
and Resolve. It imports `domain/` and `merging/`.

Exports `ReviewMachine`, `Review`, `PlanResolution`,
`PlanTotals`, `ImportWrite`, `ReferenceTarget`, `PossibleMerge`, `possibleMergesOfRecord`,
`possibleMergeIntoPicked`, `possibleMergesOf`, `otherRecordCollidingWith`, `combineCandidatesOfType`,
`recordsToCombineOf`, `combineIncomingRecords`, `CombineRefusal`, `applySamePersonAnswer`, `answerRefusalOf`, `OnePerson`, `planToAnswerOn`, `SamePersonAnswer`, `isTakenBackWithAnswersTo`, `keysSaidToBeOnePersonOf`, `takeBackSamePersonAnswer`, `synthesizedCombinationOf`, `synthesizedResourceOf`,
`SetAsideReason`, `ValueSetAside`, `editOfTerminalFrom`, `CombinedRecords`,
`resourceEditStartsFrom`, `RecordReview` and `recordReviewOf`. A page reads its review off the Review machine's state.
The page builds the reviewer's events with `ReviewMachine`, and asks it
which edits one removes (`ReviewMachine.editsRemovedBy`) and how many
records' references it lands elsewhere (`ReviewMachine.referrersRetargetedBy`). `resolvePlan` is
exported for `import-with-suggestions/`. `chooseExisting`,
`carryChoicesOver`, `reviewOf`, `reviewWithPlan`,
`writeToSendOf`, `possibleMergesOf`, `possibleMergeInto`, `PossibleMerges`, `combineRefusalOf`,
`countTotals`, `ResolutionMemo`, `resolvePlanThrough`,
`ReferenceTable`, `ExistingWrites`, `NewRecordWrites` and `landReferences`
stay inside the folder.
`importer-core/testing` hands out `recordReviewWithReferrers`, a record
review counted as referenced by a given number of records, built with
`recordReviewFromParts`.

#### `ReviewMachine` (`review-machine.ts`)

Its state is `{ review, choicesNotCarriedOver, editsNotCarriedOver }`. `review` is the
`Review` of the batch under review, whose plan holds the reviewer's
choices and edits. `choicesNotCarriedOver` are the keys of the records whose
choice the last read again could not carry over, and `editsNotCarriedOver` the keys of
the records whose edit it did not carry over: a read again carries no edit over. It has no side effect and no handler, and never
fails. Its start is **`startReviewing(plannedBatch)`**, which reviews the
batch as read (`reviewOf`). **`resumeReviewing(review)`** is the machine
back at the review a write was asked from, as it was, with no choices or
edits not carried over: a write that fails goes back to it without resolving
anything. A read again is the import's, and no
event of the reviewer's, so the import tells the review of it through two
applies that give the state, not an outcome:
**`applyReadAgainStarted({ state })`**, which clears the choices and
edits not carried over, and **`applyReadAgainFinished({ state, plannedBatch })`**, which
reviews the planned batch read again (`reviewOf`, with a new resolution
memo) with the reviewer's choices carried over onto its plan (`carryChoicesOver`). A
choice made while the read again ran is carried over too. No edit is carried over: the
key of each record edited is among the edits not carried over.

Its events:

- `ChoiceMade { keys, choice }`, `ChoicesReset { keys }`: the plan with
  the choice or the reset, each edit removed whose start that moves
  (`PlanEntry.withChoice`, `withChoiceCleared`). A merge that removes an
  edit takes the fields it was offered with, which were read off the
  record's own resource (`PlanEntry.reviewedResourceIfChosen`). A
  `ChoiceMade` whose choice combines into an incoming record changes
  nothing: only `IncomingRecordsCombined` and `SamePersonAnswered` make
  that combination.
- `ExistingRecordPicked { key, existing }`: the plan `chooseExisting`
  gives. Nothing changes when the plan holds no record under the key, and
  when the pick is refused: another record's id collides with `existing`'s
  (`otherRecordCollidingWith`).
- `IncomingRecordsCombined { terminal, otherConstituents, editOfTerminal }`:
  several incoming records said to be one. The plan `combineIncomingRecords`
  gives: the records under `otherConstituents` combined into the one under
  `terminal`, and
  that one's edit made `editOfTerminal` in the same step: `Some` sets
  it, `None` clears the one it had. Nothing changes when the combination is
  refused.
- `SamePersonAnswered { answer }`: a `SamePersonQuestion` answered, the
  plan `applySamePersonAnswer` gives: `answer` says who is one person and
  where they go, combined as new or into one server record, and which other
  records it saves as new. One step, so no question is left half answered.
  Nothing changes when the answer is refused.
- `SamePersonAnswerTakenBack { key }`: every answer to the question asking
  about the record under `key` taken back, the plan
  `takeBackSamePersonAnswer` gives, in one step. Nothing changes when no
  question asks about it.
- `RecordEditSet { key, edit }`: the plan with the record under the key
  edited to `edit`, a resource that replaces the record's as decoded, or
  with its edit removed by `None` (`ImportPlan.setEdit`). Nothing changes
  when the plan holds no record under the key, and for a record combined
  into an incoming record, which writes nothing of its own.
- The plan each of the seven changes to is the machine's own
  `planChangedBy({ state, event })`, private to the file, `None` for an
  event that changes no plan (Write asked, a pick or an edit for a record
  the plan does not hold, a pick, a combination or an answer refused, an
  answer taken back for a record no question asks about, a choice that
  combines into an incoming record, and an edit of a record combined into
  one). `apply` takes
  that plan to `applyPlanChanged({ state, plan })`, private to the file:
  the review of the same batch with the plan, through the same resolution
  memo (`reviewWithPlan`), the choices and edits not carried over cleared. `None`
  changes nothing.
- `WriteAsked`: hand on its write, when it is ready and writes
  something (`writeToSendOf`). Else nothing
  changes. The write is the one the review holds: nothing is resolved
  again.

**`editsRemovedBy({ state, event })`** is the keys of the records whose
edit `event` removes: those edited in `state`'s plan whose edit the plan
`planChangedBy` gives no longer holds (`ImportPlan.keysWithEditRemoved`),
none when it gives `None`. It resolves nothing. The page asks it before
delivering a choice change, so what an event does to the plan is written
once, in `planChangedBy`, for both `apply` and the page.

**`referrersRetargetedBy({ state, event })`** is the keys of the records
whose references `event` lands elsewhere: the referrers
(`RecordReferences.referrersOf`) of each record that lands elsewhere in
the plan `planChangedBy` gives (`ReferenceTarget.landsElsewhere`, each
entry read in its own plan), as a
`HashSet` of record keys, equal by value, so a record that references
several of them is one; none when it gives `None`. It resolves nothing. Resolving that plan
resolves each of them again, so the page reads how many there are, before
delivering a choice change, as how long applying it takes.

Beside it:

- **`chooseExisting(plan, key, existing)`** (`choose-existing.ts`) — the
  rule for a server record the reviewer picks. It is `plan` with the record
  under `key` merged into `existing`. The merge takes the fields that fill
  a gap in it (`RecordChoice.mergeFillingGaps` over the differences of
  `possibleMergeIntoPicked`), read off the resource the record would
  bring (`PlanEntry.reviewedResourceIfChosen`): its own resource, not its edit,
  since a pick moves where an edit starts and so removes the edit
  (`ImportPlan.choose`), unless the record already merges into `existing`;
  then it keeps the edit. Through `ImportPlan.choose`, a pick that changes
  what the record contributes also removes the edit of each later record
  into the same existing record.
  **`otherRecordCollidingWith(plan, key, picked)`** is the entry of
  another record of the plan than the one under `key` whose id collides
  with `picked`'s: it would be saved as new under `picked`'s id
  (`PlanEntry.idIfSavedAsNew`, the same type), so merging into `picked`
  would write two resources under one literal reference, the collision
  `ImportWrite.of` throws on. `None` for nearly every server record. A record's derived id is written
  only by saving a record with its key as new, so such a server record is
  that record's own, written since Find candidates ran: by another import,
  or by this import's write that got no answer. A pick of it for any other
  record is refused. Merging into it would leave the record it is of to be
  saved as new over it, or beside it as a second record of one entity. The
  page reads the same function to say why before the reviewer can make the
  pick. A pick of it for the record it is of is a merge like any other. `chooseExisting` is `None` when `plan` holds no entry for a record under
  `key`, and when the pick is refused. The Review machine's apply calls it for `ExistingRecordPicked`. Its tests pin a field that fills a gap taken, a
  field that overwrites not taken, the gaps of an edited record read off
  its resource with the edit removed, the edit kept on a pick of the
  existing record the record merges into, and `None` for a key the plan does not
  hold. `choose-existing.planned.test.ts` pins, through `planImport` and
  `ExistingRecordPicked`, a pick under another record's derived id: refused
  for another record, the plan unchanged, and taken for the record the
  server record is of.
- **`combineIncomingRecords(plan, { terminal, otherConstituents,
  editOfTerminal })`** (`combine-incoming-records.ts`) — the rule for several
  incoming records the reviewer says are one. It is `plan` with each record
  under one of `otherConstituents` combined into the one under `terminal`,
  made as choices and one edit, each as any
  other is. The records under `otherConstituents` get the choice
  `CombineIntoIncomingRecord` (`ImportPlan.choose`), which removes their own
  edits; the other
  constituents of each of `otherConstituents` come along as they are. A
  terminal record with a choice keeps it: one sent to a server record takes
  the others there, and one not to be added stays so. One the reviewer saved
  as new while the server may hold another of them, with nothing decided for
  it (`SamePersonQuestion.isAskedAboutOnServer`), has that cleared first.
  One with none gets what was
  decided for all the constituents, whichever is the terminal one: into the
  one server record any went into, else none while one of them has an
  uncertain server match, else Save as new. Then
  `editOfTerminal` is the edit of the terminal record (`ImportPlan.setEdit`):
  `Some` sets it, and `None` clears the one it had.
  Nothing is copied from the other constituents by this: what is wanted of
  them is in the edit, and from then on it is that record's edit and
  nothing more. It stays when a combination is undone, a server record chosen
  for a record that had none removes it (`PlanEntry.keepsEdit`), and a
  read again drops it, as it drops every edit. It is all or nothing, and
  gives the first
  **`CombineRefusal`** met, which names its record:
  `UndefinedForConstituents` (a combination is defined for two or more different
  records of one type that the plan holds; the record is the one that takes
  these outside that: named as terminal and as another constituent, of
  another type than the terminal one, a key the plan holds no entry for, or
  no other constituent named), `GoesToExistingRecord` (the record has an
  identity match on the server that may be its own) or
  `RecordIsNotTerminal` (the record is combined into an incoming record
  already; it is taken out of that combination first, by any other choice). The last two
  of those are one rule for who can be in a combination, stated once
  (`refusalIfInCombination`) and asked of the terminal constituent and of each
  other constituent alike. A fourth, `ExistingRecordTakenByAnother`, is an
  answer's only: another record would be saved as new under the server
  record's id. **`combineRefusalOf(plan, recordsToCombine)`**, inside the
  folder, is the refusal alone. The Review machine's apply calls
  `combineIncomingRecords` for `IncomingRecordsCombined`, and a refusal
  changes nothing.
  **`combineCandidatesOfType(plan, resourceType)`** is every record of the
  type combined into no incoming record, in merge order, each with why it
  can be in no combination when it cannot (that same rule). So the combination refuses
  exactly what the list leaves out or marks, and a person is offered once,
  as their terminal record. **`recordsToCombineOf(plan, keys)`** says which
  of several records is terminal: the first in merge order (decoded before
  implied, then plan order), the rest its other constituents in that
  order.
- **`applySamePersonAnswer(plan, { onePerson, savedAsNew })`**
  (`apply-same-person-answer.ts`) — a same-person question's answer
  (**`SamePersonAnswer`**) on the plan: what was said of who the question's
  records are and where they go taken back, the one person put where the
  answer says, then Save as new chosen for `savedAsNew`. `onePerson` is
  `None` when all are kept separate, else a **`OnePerson`**:
  `CombinedAsNew { terminal, otherConstituents, editOfTerminal }`, combined
  (`combineIncomingRecords`) with the terminal record saved as new, though
  one of them has an uncertain server match: the question offered those
  server records as the choices stood
  (`SamePersonQuestion.existingRecordsStillOfferedOf`), so combining says it
  is none of them. A record combined by hand into one of them, from outside
  the question or decided on its own card, may be a server record the
  question did not offer, so while the server may hold it as one
  (`SamePersonQuestion.isAskedAboutOnServer`) the terminal record is left
  undecided, and which server record they all are is asked at it (tests
  pin both, and a record decided on its own card whose server record the
  question still offers, which is saved as new with the rest); or
  `IntoExistingRecord { records, existing }`, each record merged into the
  server record (`chooseExisting`), in merge order. It is all or nothing:
  the first `CombineRefusal`, and nothing saved as new, when it is refused.
  **`answerRefusalOf(plan, answer)`** is that refusal alone, which
  `applySamePersonAnswer` reads first, so a page reads why an answer is
  refused for the plan it shows without applying it: a record both one
  person and saved as new (`UndefinedForConstituents`), the combination's
  refusal, or for a server record one that goes to its own by identifier
  (`GoesToExistingRecord`), one the plan does not hold or of another type
  (`UndefinedForConstituents`), or one another record would be saved as new
  under (`ExistingRecordTakenByAnother`).
  **`planToAnswerOn(plan, question, onePerson)`** is the plan with that taken
  back: each record that waits for the answer, and each of `onePerson`, out
  of the record it is combined into, whose edit is cleared, and every
  choice cleared for `onePerson`, a server record among them. What a combination is shown as is
  made from it (`recordsToCombineOf`, `synthesizedCombinationOf`). Two
  properties over generated people pin that no order of the files changes
  who is written or whose each result is after an answer, and that whatever
  the reviewer did before (choices, resets, picks, combinations by hand,
  answers and answers taken back), an open question accepts any ticks of those it
  asks about (`stillAskedAboutOf`); an answer puts on one record only those
  ticked together, or one with them already, and leaves fewer records asked
  about and no more decisions; and each result lands on its own file's
  person, else on the one record every holder of its number goes into, else
  on nobody, whether the one person is combined as new or goes into an
  offered server record; and that the refusal it reads first is none for
  each of those answers. The
  Review machine and the import with no reviewer both answer through it.
- **`takeBackSamePersonAnswer(plan, question)`**
  (`take-back-same-person-answer.ts`) — the plan with every answer to a
  question taken back in one step, so it asks the question again as before
  any answer, with the same first ticks: when one answer left records asked
  and a later one answered them, both are taken back.
  Nothing holds which choices an answer made, so they are read off the plan:
  a record of the question is taken back, to its suggestion
  (`ImportPlan.reset`), when **`isTakenBackWithAnswersTo(plan, question)`**
  says so, which a page reads to tell an answer's choices from a card's: when the answer decides it
  (`SamePersonQuestion.isDecidedByAnswer`), when it is in one combination
  with another record of the question, or when it goes into the server
  record such a record goes into; each record one of them was combined into
  loses its edit, the combined record's. An edit the reviewer made to that
  record before the answer is in the combined record's edit, so it is lost
  too, and `ReviewMachine.editsRemovedBy` names it. Any other record of the
  question has a server match of its own and was decided on its own card,
  and is left as it is. Where the plan cannot tell an answer's choices from
  others: a record with a server match the answer sent into a server record
  with no record the answer decides beside it stays there; one sent there on
  its own card before an answer sent such a record there too is taken back
  with it; and a choice made by hand for a record the answer decides is
  taken back as an answer's is. The
  Review machine calls it for `SamePersonAnswerTakenBack`. Its tests pin,
  for an answer that combines as new, one into a server record and one that
  keeps them separate, that taking it back asks the question again with
  the same first ticks; that a record decided on its own card and never
  ticked keeps its choice; that two answers to one question are both taken
  back; that the kept record's earlier edit is cleared and named among the
  edits removed; each of the three cases the plan cannot tell apart; and
  that `isTakenBackWithAnswersTo` says of each record what taking back does.
- **`synthesizedResourceOf(startsFrom, others)`**
  (`synthesize-combined-resource.ts`) — one resource made from several, for
  the reviewer to start an edit from: `startsFrom` with, from each of
  `others` in turn, every top-level field the result lacks, and for a
  list-valued field every entry the result does not hold already (equal
  structure of the encoded value). A `name` list of `HumanName`s (a
  Patient's, Practitioner's, RelatedPerson's or Person's) is then
  combined, the terminal record's own names among them: each name another
  covers is left out, and the one that covers it stands, in its own
  place, with the credentials it lacked, the titles and generational
  suffix when it carries none, and each word in the most detailed casing
  they write, "John Doe" over "JOHN DOE" and "van Damme" over "VAN DAMME",
  never one no record writes (fhir-r4's
  `HumanName.combinedNamesOf`; a name is covered by another of the same
  family whose given names start with its own, read with the titles and
  credentials written in either's parts left out; their `use` and `period`
  the same, or the covered name stating neither and the other a name in use
  now; and every title and generational suffix of the covered name one the
  other carries, or the other carrying none of that kind, so "Sr" and
  "Jr", "Mr" and "Mrs", or "Mrs Dr" and "Mrs", stay apart). A name covered by two names that
  stand gives its titles and suffixes to the first of them, and a standing name keeps
  its `text` as written but for its casing, so `text` may not mention a word folded in.
  An Organization's `name`, a string, is a
  single-valued field. The variants of one choice element
  (`deceasedBoolean` and `deceasedDateTime` of `deceased[x]`) are one
  field, so none is taken once the result states any; the groups are read
  off fhir-r4's table of FHIR R4's choice elements
  (`ChoiceElementSet.FhirR4SetChoices`), the one its schemas build those
  fields from. An `extension` is taken only when the result holds none of
  its `url`: one record's extensions of a url stand for all of them. Where two state a single-valued field, a choice element or an
  extension of one `url` differently the earlier one stands.
  `resourceType`, `id`, `meta`, `identifier`, `text`, `contained`,
  `modifierExtension` and `link` are never taken: the import adds a combined
  record's identifiers itself, a contained resource's `#id` means
  something inside one record only, a modifier extension changes what the
  rest of its own record means, and a link is what one record says of
  others. It throws nothing: should what the fields make not decode, the
  result is `startsFrom` as it is. A reference a field taken holds is
  written with the result. **`synthesizedCombinationOf(plan,
  recordsToCombine)`** gives it for a combination, read off the plan once the
  records are combined and the terminal record has no edit: `synthesized`
  starts from the terminal record's edit when it has one, else from what
  it then writes (`resourceEditStartsFrom`), and takes each other
  constituent's resource as reviewed in order, each reference in it that
  names a record of the import there and would not name that one in the
  terminal record's file with the literal Place wrote that record under
  (`valuesSetAside` shows a value as its record states it). A reference
  the start holds that names no record in the terminal record's file is
  linked as the first other constituent whose own file says whom that very
  reference means, when one holds it too, so a reference two records hold
  is held once, linked as the file that says whom it means states it,
  whichever record is kept; none gains a link no file states. It carries every identifier
  the combination writes: its own, then those of each other constituent,
  combined with it straight or through another, in merge order, by the
  write's own rule (`NewRecordWrites.withIdentifiersOf`), so the reviewer
  sees them all. `withoutEdit` is what the terminal record writes with no
  edit, which an edit equal to is none; `isCombined` is false when the
  records make no resource together and `synthesized` is the start alone.
  `valuesSetAside` is each value a constituent states that `synthesized`
  does not hold, a **`ValueSetAside`** `{ record, field, value, reason }`:
  the constituent that states it, the top-level field as written, the
  value (one entry of a list) as FHIR JSON writes it, and a
  **`SetAsideReason`**: `AnotherValueStands { standing }`,
  `AnotherVariantStands { standingVariant, standing }` (another variant of
  a choice element), `ExtensionOfSameUrlStands { standing }`,
  `CoveredByAnotherEntry { standing }` (a name another covers),
  `MeaningfulInItsOwnRecordOnly` (an entry of `contained`,
  `modifierExtension` or `link`) or `IdentifierWithoutSystemOrValue` (an
  other constituent's identifier that is not qualified, which the
  combination neither shows nor writes). The content values come first,
  read off what the synthesis holds: the terminal record's, then each
  other constituent's in order, each in the order its resource is written.
  A value equal to what stands is none, and so is anything of
  `resourceType`, `id`, `meta`, `identifier` and `text`. Then come the
  identifiers the write does not add, of every other constituent, those
  combined into a ticked record earlier included, in merge order, each
  attributed to the constituent that states it. When the terminal record goes into
  an existing record, what that merge writes is the terminal record's
  statement, so a value of the existing record is attributed to the
  terminal record; in a chain of combinations, a value in an intermediate
  constituent's edit is attributed to that constituent. When `isCombined`
  is false the list holds no content value, which does not mean nothing
  was set aside; the identifiers the write does not add are still listed.
  `identifiersAddedByOtherConstituents` are the identifiers `synthesized`
  carries beyond what the synthesis started from. Or the combination's
  refusal. **`editOfTerminalFrom(synthesizedCombination, accepted)`** is
  the edit the combination gives the terminal record from `accepted`, the
  synthesized resource as the reviewer accepts it: `accepted` without
  `identifiersAddedByOtherConstituents`; `None` when that is
  `withoutEdit`. So the edit holds the identifiers of what the synthesis
  started from (the terminal record's own, a prior edit's, or for a record
  going into an existing record that merge's) and any the reviewer added,
  never the other constituents': the combination writes theirs whatever
  the edit says, and a record taken back out of the combination takes its
  identifiers with it. The page passes it as
  `editOfTerminal`. Its tests pin
  a gap filled in source order with the earlier value standing, list
  entries unioned by structure and once, the eight fields and another
  type's record never taken, an extension taken by `url`, one variant of a
  choice element standing for Patient and Observation, none given when
  the result does not decode, and an existing edit kept as the start.
  They pin a patient's current and former names kept and the names they
  cover left out, a practitioner's names folded into the fullest with the
  prefix it lacked, and an Organization's `name` left as it stands. They
  pin the values set aside, by constituent and in the order the resource
  is written, for each reason, names covered (the terminal record's own
  among them) with the name that stands, and the name that stands not
  among them though it took a prefix. They pin the identifiers shown and,
  accepted through `editOfTerminalFrom` and resolved, written once each,
  the edit holding the terminal record's own; a record taken back out
  written with its own identifier alone, the edit staying; no edit for a
  synthesis that adds only identifiers; each written once into the
  server record the terminal record goes into; a prior edit's identifier
  and one the reviewer adds kept in the edit and written; an other
  constituent's identifier with no system set aside, neither shown nor
  written, and one of a record combined earlier in a chain set aside under
  that record; and a senior and a junior, and a current and a maiden name,
  kept apart with nothing set aside.
  Its tests pin, read off the plan resolved, where a combined record goes:
  with the terminal record saved as new, one Patient under that
  record's id with both records' identifiers and its content alone, every
  reference to either landing on it, labelled `Create` and
  `CombinedIntoNewRecord`; into the server record the other merges into,
  adding its identifier and taking no field (`Update`), or linking when
  that record carries it already; not added, on its own stub; and
  undecided with it, labelled `Open` and `CombinedIntoUndecidedRecord`,
  the write blocked on both. They pin a chain followed
  to its end, and a record given back to the one it was combined into once
  that one's combination is undone. They pin several records combined at once into
  one Patient with every identifier, none combined when one is refused, a
  record that is itself combined refused as the terminal one, the edit
  given set and written with the combined record's
  identifiers, the terminal record's edit cleared when none is given,
  the edit a combination gave an undecided record kept when it is saved as new
  and removed when a server record is chosen for it, the
  combined record's removed, and the refusals: a record into itself, into
  another type, a record or a record into one the plan does not hold, and
  a record with an identity match that may be its own. Over every pair of
  four records, two free, one with an identity match and one combined, they
  pin that the combination refuses exactly the pairs the candidates do not let
  be ticked, for the reason the candidates give. They pin the
  candidates: every record of the type combined into no other, in merge
  order; a record with an identity match that may be its own offered but
  not to be combined, also while which patient it names is only unknown; and
  one whose identifier is evidently a stranger's free to be combined; and
  that the first in merge order is terminal. Of implied records they pin one
  written once a decoded record is combined into it; one combined into a kept
  record kept with it, its identifiers added, whether or not anything
  names it; a terminal one kept, with its identifier and its edit, when
  a decoded record is combined into it, into a server record too; every one
  on a chain a decoded record is on kept; two combined together that nothing
  names both left out; one only the combined record's own resource names
  left out as `Unneeded` while the combination makes no edit, and written
  (`Create`) once the synthesis moves that reference into the edit of the
  terminal record, which then names it; and the assigner a combined
  record's identifier names kept.
  Two properties
  over generated imports and reviewer steps, the reviewer's ordinary ones
  and ones that mostly combine records, two or three at once, pin that no record
  combined into another holds an edit and the write is blocked exactly while
  a decision is waited on (`ImportPlan.keysToDecide`), and, every record
  decided, one resource per literal, every write due made, no record of
  the import named that is not written, the identifiers of every record
  added carried on the resource under the id it is added under, and a
  created record's edit written.
- **`carryChoicesOver({ from, onto })`** (`carry-choices-over.ts`) — the reviewer's
  choices on `from` carried over onto `onto`, a plan of the same batch read again
  under other settings. It gives **`ChoicesCarriedOver`** `{ plan,
  keysOfChoicesNotCarriedOver, keysOfEditsNotCarriedOver }`. Only a reviewer's choice (`PlanEntry.chosen`)
  is carried over, by record key. A record the reviewer made no choice for in
  `from` has `onto`'s suggestion, and so does a record only `onto` has. A
  choice for a record only `from` has has nowhere to go: its key is in `keysOfChoicesNotCarriedOver`, in
  `from`'s order. A setting that changes a record's key makes it another
  record, as a health card province changing a Patient's identifier does.
  A combination into an incoming record is never carried over: its content
  is in the terminal record's edit, and no edit is. Its records have
  `onto`'s suggestions, so a same-person question is asked again where it
  still stands, and its key is in `keysOfChoicesNotCarriedOver`.
  Don't add is carried over as it is, and so is Save as new, but for a record `onto`
  asks about in a same-person question (`MatchesIncomingRecords`), which is
  asked again too, and for one read
  again with a match it lacked, whatever its grade (`PlanEntry.matchesOf`):
  the reviewer chose Save as new with that server record never offered, and
  it may be the record itself, landed by a write that got no answer. The
  last exception is a record only the reviewer's
  edit names a patient of (`onlyEditNamesPatient`): saving it as new without
  the edit, which is not carried over, would write it on no patient. In each case the choice is not carried over, the entry has `onto`'s
  suggestion, and its key is in `keysOfChoicesNotCarriedOver`. A merge carried over can be
  adjusted. It goes into its server record as `onto` found it, when `onto`
  lists the same server record for the record (`sameStoredResource` over
  `PlanEntry.existingRecordsToMergeInto`). Otherwise it goes into the reviewer's
  own, which stays a `ChosenByReviewer` existing record. Of its fields
  taken, it keeps only those that still differ from that server record in
  the plan returned (`possibleMergeOf`). So a field that is the same in both
  never turns a link into an update. A merge is not carried over when another
  record of `onto` would be saved as new under its server record's id
  (`otherRecordCollidingWith`), as once the server no longer holds it: the two
  would be written under one literal reference, which `ImportWrite.of` throws
  on. A record's differences depend on what
  has accumulated into existing when its turn comes, so the choices are
  carried over in merge order: `carryOverNext` decides each entry (`decideEntriesInMergeOrder`). Each
  record's differences are then those of the plan returned, whose ids if
  saved as new and differences memo are `onto`'s. A reviewer's edit is not
  carried over, since it was made over the record as `from` read it: the key of
  each record edited in `from` is in `keysOfEditsNotCarriedOver`, in `from`'s
  order. Its tests pin four properties. A plan whose merges take only their
  differences, carried over onto itself, is unchanged. Every merge carried
  over takes only fields that differ. Only choices are carried over, and the keys no longer in the
  plan are named. An entry stays changed or unchanged when its suggestion
  and choice are carried over as they were. As examples, they pin a key that
  changes, a merge into the server record as read again, a
  hand-picked server record that the merge still goes into, a Save as new
  not carried over once the server holds its record under its derived id, nor once
  the edit that named its record's patient is gone, and no
  edit carried over, each edited record's key named whether the plan read again
  holds the record or not. They pin records that
  may be one person asked about afresh, whether they were combined or kept
  separate, and Don't add and a merge into a server record carried over for
  such a record.
- **`reviewOf(plannedBatch)`** (`review.ts`) — the **`Review`** of
  a planned batch as read. It makes a resolution memo of the plan at
  `readAt` (`ResolutionMemo.of`), resolves the plan through it
  (`resolvePlanThrough`), counts the totals (`countTotals`), builds the write
  (`ImportWrite.of`), finds the possible merges (`possibleMergesOf`) and
  reads which records are combined into which (`CombinedRecords.groupedByTerminalEntry`).
  `Review` extends `PlannedBatch` with `resolution`, `totals`, `write`,
  `possibleMerges`, `combinedRecords` and `resolutionMemo`.
  **`reviewWithPlan(review, plan)`** is the review of the same batch with
  `plan`, the review's plan with other choices or edits. It resolves
  `plan` through the review's resolution memo. Its value is what
  `reviewOf` gives of the batch with `plan`. A record nothing in `plan`
  changes for is resolved as the object it was (see `ResolutionMemo` under
  Resolve).
  Beside its plan's differences memo and contributions memo, the
  resolution memo is the one mutable value a review holds. Every review
  made from one `reviewOf` shares it, as every copy of a plan shares its
  memos, and a read again makes a new one.
  `writeToSendOf(review)` is the write Import sends: a ready write that
  writes something.
- `possible-merges.ts` — the existing records each entry could merge
  into, and what merging into each would change. A **`PossibleMerge`**
  `{ existing, knownBy, existingWithContributionsApplied,
  differences }` holds the server record as the server holds it, which is what a choice
  names, and how the plan knows of it. From a record that may be
  another patient's, the patient is always one of the differences but for an edit
  (`DifferencesMemo.differencesOf`'s rule). It holds that record with what has
  accumulated into it when the entry's record's turn comes applied. Each
  record before it in merge order contributes by its entry's effective
  choice and brings that entry's reviewed resource. The record itself and
  the records after it never contribute. Its differences are those of the resource the entry would
  bring to that merge (`PlanEntry.reviewedResourceIfChosen`) from that record:
  its edit only when the merge keeps it (the entry already merges into
  that record), else the record's own resource, since the merge removes
  the edit. So every merge offered takes the fields of what it merges. They are read
  from the plan's differences memo, as `suggestPlan` reads them. The page
  holds the entry, so it reads field values off its resource and
  `existingWithContributionsApplied`. It also reads off them the
  identifiers the merge would add (`IdentifierUnion.missingFrom`).
  **`possibleMergeOf`** makes one from the differences memo,
  `accumulatedIntoExisting`, a plan entry and an `ExistingRecord`. The package
  does not export it; `carryChoicesOver` calls it too.
  **`possibleMergesOf(plan)`** pairs each entry with what has accumulated
  into existing at its turn (`accumulatedIntoExistingOfEach`). It maps each entry's
  existing records (`PlanEntry.existingRecordsToMergeInto`), and for a
  terminal record those of the records combined into it after its own, through
  `possibleMergeOf`. They are **`PossibleMerges`**, by record key, in the
  order of the entry's existing records. An entry with none is absent. The
  page holds them. **`possibleMergesOfRecord(possibleMerges, key)`** reads
  a record's, none when it is absent: the same empty list on every call,
  so a memoised card handed it sees an unchanged prop.
  A possible merge is a `Data` value and each record's list a `Data`
  list, so `Equal.equals` compares them by their parts: the existing
  record, that record with what has accumulated into it applied and the
  differences each the same object, and how the plan knows of it equal.
  After a choice, a record the choice leaves the same accumulated into
  existing gets equal possible merges, since the differences memo gives
  back the same differences, and the page renders its row or card again
  only when they change. That holds for a record merging into an existing
  record that records ahead of it contribute to as well: the walk takes
  each entry's contribution from the plan's `ContributionsMemo`, and the
  existing record with a merge sequence applied from it too, so while the
  entries ahead of it are the same objects it gets back the same applied
  record and the same differences. Once one of them changes, its possible
  merges are new, unless the merge sequence ahead of it still changes
  nothing. Comparing costs one `Equal.equals` per part of each possible
  merge a row or card holds.
  **`possibleMergeInto(possibleMerges, key, existing)`** finds the one into a server record the plan lists for
  the record. **`possibleMergeIntoPicked(plan, key, picked)`** makes the
  one into a server record the reviewer picks, which need not be one the
  plan lists. It is known by `ChosenByReviewer`, which is what the record
  becomes once picked. It reads what has accumulated into existing at that
  one record's turn. It is `None` when the plan holds no entry for a record under `key`. Then
  `chooseExisting` gives `None` and the picker previews nothing.
  **`resourceEditStartsFrom(possibleMerges, record)`**, for any record-keyed value that holds its record as
  reviewed, is the resource an
  edit of the record starts from, which the page's JSON editor opens on:
  its edit, when it has one; else, when its effective choice is a merge
  into an existing record, what that merge writes before any edit, under the existing
  record's id: the possible merge's `existingWithContributionsApplied`
  with the entry's own contribution, its taken fields and identifiers,
  applied by `MergeSequence`; else the record's own resource, which has no id.
  An edit replaces the content of what it writes whole, so an edit of a
  merge made from there keeps every field only the existing record holds.
  A merge into an existing record the entry has no possible merge into is
  a defect, and throws. `resourceEditStartsFrom`'s tests pin where an edit
  starts: a merge's at the existing record with its taken fields under its
  id, a later record's into one existing record with the earlier one's contribution applied, a new
  record's at its resource and an edited record's at its edit; and that an
  edit of a merge made from there is written with the field only the
  existing record holds.
  Their tests pin, as a property over reviewed plans with edits, that
  `possibleMergesOf` gives every pair what building it with no walk in
  merge order gives. That oracle takes the entries before it from the plan
  sorted whole and adds their contributions one after another. They pin
  that the single-pair form gives `None` for a record not in the plan, and
  the differences from a server record the reviewer chose that no search
  found, which is `ChosenByReviewer`. They pin that after one entry's
  choice, an entry it leaves the same accumulated into existing gets the
  same objects back through the plan's differences memo. That holds for a
  record with nothing accumulated, and for one with a contribution
  accumulated into another existing record. They pin that such a record's
  possible merges are equal after the choice, and that the later of two
  records into one existing record gets unequal ones after every choice.
  They pin the two lookups. A record
  that needs no decision has its possible merges too, and a record with no
  existing record has none. The possible merge into a given server record
  is found, and for the second of two records into one it is compared with
  the first one's contribution applied.
- **`CombinedRecords`** (`combined-records.ts`) — the other constituents of
  each terminal record of a plan, read once for a page that lists them.
  **`Type`** holds, under the key of each terminal record with other
  constituents (`ImportPlan.terminalEntryOf`), the entries of those
  constituents, combined into it straight or through another, in plan order.
  A record with no other constituent is absent.
  **`groupedByTerminalEntry(plan)`** reads it from the plan's choices; the
  review holds it, never the plan, and nothing written is read from it.
  **`otherConstituentsOf(combinedRecords, key)`** reads a record's, none
  when it is absent: the same empty list on every call. Its tests pin
  every other constituent of a record, straight or through another, held
  under its terminal record in plan order, and the one empty list for a
  record with none.
- **`recordReviewOf(review, resolved)`** (`record-review.ts`) — what a
  review says of one of its resolved records, which the page's rows,
  cards and record sheet each read: a **`RecordReview`** `{ entry, label,
  referrers, possibleMerges, otherConstituents, terminalEntryIfCombined }`,
  its entry and label the resolved record's, how many records of the
  import reference it (`RecordReferences.referrersOf`), its possible merges
  (`possibleMergesOfRecord`), the entries of its other constituents
  (`CombinedRecords.otherConstituentsOf`), and, for a record combined
  into an incoming record, its terminal entry
  (`ImportPlan.terminalEntryOf`), `None` for every other record and when
  there is none. It is a class that answers the record traits
  by asking its entry (`RecordKeyed`, `IncomingResource`,
  `RecordDesignation`, `RecordReviewed`), so a reader asks the record
  review for its record's key, type, choice and edit.
  **`recordReviewFromParts(parts)`** builds one from parts taken as given,
  for a test (`testing/`'s `recordReviewWithReferrers`). It is a `Data`
  value: equal to another when its entry is the same object, its label and
  count the same, its possible merges and its other constituents equal, and its terminal entry the same object. So after a
  choice the record review of a record the choice changes nothing for is
  equal to the one before, and a memoised row or card handed it renders
  nothing again. It costs two map lookups, a search of the record's
  possible merges, a lookup of its other constituents and, for a
  record combined into an incoming record, a walk of its chain of
  combinations, so
  it is made where it is read, not held on the review. Its tests pin each
  part for a record suggested a merge and one that matches nothing, and an
  equal value after another record's choice and an unequal one after the
  record's own. `combined-records.test.ts` pins the other constituents of a
  record listed on its terminal one, and that one named on each of them.

#### `resolve/` — Resolve

Takes an `ImportPlan`; gives its `PlanResolution`, the `ImportWrite` the
Writing machine sends and the `PlanTotals`. A review resolves through its resolution
memo (`resolvePlanThrough`) and calls `countTotals`; the imports with no
reviewer call `resolvePlan`, which resolves once through a memo of its
own. `landReferences` is a step of resolving. What a reference names is
read through the import's record key index (`RecordKeyIndex`,
`domain/records/`).

- **`ResolutionMemo`** (`resolution-memo.ts`) — what resolving a plan
  found for each record, held by the objects it was found from. A review
  holds it. **`of(resolvesAt, plan)`** makes one, nothing found yet. It
  holds the instant it resolves at (`resolvesAt`). It holds `plan`'s
  record key index (`RecordKeyIndex.Type`), the one `plan`'s record
  references hold, made while the import was planned. Neither is part of any key. A
  plan resolved through the memo is `plan` with other choices or edits, so
  its records and instant are the memo's.

  **`Type`** holds nine kitchen-sink `WeakTupleMap`s, each named for what
  it holds:
  - `reachableRecordKeysFound`: by a resource, then the record that holds it, when one does, the keys of the records it
    can reach (**`reachableRecordKeysOf(memo, resource)`**).
  - `namedRecordKeysFound`: by a resource and the record that holds it, the key of the record each of
    its references names, by its path (`namedRecordKeysOf`, read by
    `landedRecordOf`).
  - `canonicalTargetsByRecord`: by an incoming record, its canonical
    targets. A record's **canonical target** is the one object the memo
    keeps for every target of that record that says the same thing
    (`ReferenceTarget.equivalence`). **`canonicalTargetOf(memo, plan,
    entry)`** builds the record's current target in `plan`
    (`ReferenceTarget.of`, at the memo's instant) and gives back the
    canonical target equivalent to it;
    when there is none, the current target becomes canonical. So a
    record's target is one object while it says the same thing, whatever
    its entry. It is the one table whose values grow.
  - `canonicalTargetsByEntry`: by an entry, then the terminal entry
    of its record when that is another one, its record's canonical target,
    so `canonicalTargetOf` asks an entry for its target and compares it
    once, and an entry a later plan holds again costs one lookup. A target
    is a function of the memo's instant, the entry and its terminal entry,
    and a record's canonical targets only grow, so the one
    held for them stays its canonical target. The terminal entry is in
    the key because what becomes of a combined record is read from that
    entry, which can change while the combined record's own stays the same
    object.
  - `landedRecordsFound`: by an entry, then the terminal entry of its
    record when that is another one, then the target of each record its
    resource as reviewed can reach, the record landed
    (`PlanResolution.LandedRecord`). An entry is never a target, so where
    one list ends is never in doubt.
  - `existingWritesFound`: by the contributions of one merge sequence,
    then the target of each record the existing record can reach, what is
    written for it (`ExistingWrites.Write`). A contribution is never a
    target, so where one list ends is never in doubt. Every record has a
    target, so this key past its contributions and `landedRecordsFound`'s
    past its entries have one part per reachable record.
  - `newRecordWritesFound`: by the landed record of a record saved as new,
    then those of the records combined into it in merge order, what is
    written for it when they add an identifier (`NewRecordWrites.Write`),
    `None` when they add none.
  - `resolvedRecordsFound`: by a landed record and what is written for the
    record it is written as, when something is, the `ResolvedRecord`: the
    server record it goes into, or its own new record carrying the
    identifiers of the records combined into it.
  - `unneededRecordsFound`: by a landed record, the record resolved as
    unneeded. It is a table of its own: a record left out as unneeded and
    one that links to its existing record with nothing written are both
    held by the landed record alone, so in one table they would share a
    key.

  Resolve reads the last five through the memo for one plan,
  **`ForPlan`**: the memo beside one plan and that plan's reference table,
  which reads the memo's record key index. The memo is made once per read;
  a `ForPlan` is made once per resolving, by
  **`forPlan(memo, plan, table)`**, for the plan with its choices and
  edits as they now stand. Resolve lands the references
  (`landReferences`, which reads each record's canonical target), and
  hands the plan and the table in. **`landedRecordOf(memoForPlan,
  entry)`**, **`writeOfMergeSequence(memoForPlan, mergeSequence)`**,
  **`newRecordWriteOf(memoForPlan, newRecord, combinedIn)`**,
  **`resolvedRecordOf(memoForPlan, landed, written)`** and
  **`unneededRecordOf(memoForPlan, landed)`** each give what the memo
  holds, found and held there when it holds none. So
  `resolve-plan.ts` holds Resolve's rules, and never a table or its key.

  What a caller may rely on: take two plans resolved through one memo. A
  record's `ResolvedRecord` is the same object in both when its entry is
  the same object in both, for a record combined into an incoming record its
  terminal entry too, and each record its resource as reviewed
  can reach has the same target in both: as it is, its stub, or the same
  literal. When it is saved as new and records are combined into it, their
  landed records must be the same objects too. When it merges into a
  server record that something is
  written for, these must be the same too: the contributions to that
  record, and where each record that record can reach lands. And it must
  be left out as unneeded in both or in neither: that is read from the
  whole plan's writes, and an unneeded record is another object than the
  same record when something names it. So a choice that changes only what
  a record's merge takes resolves again that record, the write of the
  server record it merges into and the other records merging there, and
  no other record that references it. A record's stub is made from the
  record and the memo's instant alone (`ReferenceTarget.of`), so it says
  one thing for one memo. A choice equal to the one an entry holds gives back
  the entry itself (`PlanEntry.withChoice`), so it resolves nothing again.

- **`ReferenceTarget`** (`reference-target.ts`) — what a reference to
  one record becomes for that record's choice. It is all of a record's
  choice that resolving another record reads. A **`Type`** is one of:
  **`AsIs`**, for a record nothing is decided for
  (`ImportPlan.isUndecided`), so the reference stays as it
  is; a name-only **`Stub`** `{ resourceType, keyIdentifier, display }`,
  for a record not added (its `type`, `identifier` and `display`, no
  literal; `keyIdentifier` is `None` for a record with no key identifier,
  and `display` is `None` when there is nothing to show); or
  **`Literal`** `{ literalReference }`, for a record that is added, the
  literal to it under the id it is added under (`ImportPlan.idIfAdded`).
  **`of(now, plan, entry)`** is the target of `entry`'s record by the
  choice that decides it in `plan` (`ImportPlan.terminalChoiceOf`), a
  function of `now`, `entry` and its terminal entry
  (`ImportPlan.terminalEntryOf`), and nothing else of `plan`. A record
  combined into an incoming record lands where that record lands, and has
  its own stub when that record is not added. **`stubOf(now, record)`** is
  the `StubTarget` it is
  when the record is not added, which a page reads to say what a record's
  referrers keep once it is not added. A stub is shown by the reference's own display, else, for
  a Patient or a Practitioner, the name the person goes by at `now`
  (`HumanName.displayName`; which records have a name to show is this
  module's, `stubDisplayOf`), else, for a record with no key identifier,
  its designation, else with no display (never that of a record keyed by
  identifier, which is the literal it would be written under). A stub
  names the record by `IncomingResource.resourceTypeOf` and
  `IncomingResource.keyIdentifierOf`. **`equivalence`** says when two
  targets say the same thing: the same literal, compared by its text
  alone, or the same case equal part for part (`Equal`).
  **`landsElsewhere({ now, before, after })`** is whether a reference to
  a record lands elsewhere once its plan changes from `before` to `after`,
  each a `{ plan, entry }`, the record's entry in that plan: its target
  after is not `equivalence`-equal to its target before. A move into, out
  of or between Don't add, Save as new, a merge and no choice lands it
  elsewhere, and so does a merge into another existing record; the same
  choice again, a merge into the same existing record taking other fields,
  and an edit do not. An entry that is the same object in both lands where
  it did, unless it is combined into an incoming record: its terminal record
  may have changed, so its target is compared. Its tests pin a
  combined record landing on the new record's literal, on the server
  record's, or on its own stub as the terminal record is saved as
  new, merges into a server record or is not added, and as it is while
  nothing is decided for that record. They pin a combined record landing
  elsewhere when the terminal record does, its own entry the same
  object; a record landing elsewhere once combined; and none when the
  terminal record is only edited.
  **`changesReference(target)`** is false for `AsIs` alone;
  **`literalReferenceIfLiteral(target)`** and **`displayIfStub(target)`**
  read one case's part.
- **`ReferenceTable`** (`reference-table.ts`) — where a reference to each
  record lands. **`Type`** `{ recordKeyIndex, targets,
  externalLinks }`: the plan's record key index, which says which record
  a reference names and is the same for every plan of one read; each
  record's target (`ReferenceTarget.Type`), one per record of the plan,
  found by the record's key (a `OnePerRecord`); and the literal of
  the one server record found for each external reference, by
  `LogicalReference.key`. `landReferences` builds one. Landing a reference
  is a read of the index, then of `targets`.
  **`literalReferenceFor(table, holder, heldReference)`** is the literal a
  logical reference lands on: the literal target of the record it names;
  for one of several records', the one literal they all land on, as they do
  once all go into one record;
  else its external link; `None` for a stub or a reference left as it is.
  **`resolve(table, holder, resource)`**, a plain function: a
  reference by a provisional literal lands on the target of the last
  record written under it whose target changes a reference, its literal, or a stub by the
  record's type and key identifier (by its type and display alone when it
  has none, so no literal to a record not written survives), the
  reference's own `type`, `identifier` and `display` kept, and nowhere
  else, though its identifier is another record's too; a logical
  reference to a stub gets the stub's display, when there is one, if it
  has none of its own; a logical reference, an `Attachment.url` or a
  literal that is a source URL is made literal where it lands on one
  (`ResourceAttachments.mapUrls`; a source URL whose
  records land on several literals stays); `meta.source`, read
  and stamped through `MetaSource` (`sourceOf`, `stamp`), follows its
  source file to a literal. Every other reference stays.
- **`ExistingWrites`** (`existing-writes.ts`) — what is written for the
  existing records an import contributes to. **`Type`** is the write of
  each existing record that is written, a `TextKeyedMap` keyed by the
  existing record as `MergeSequencesByExistingRecord.Type` is. An existing
  record nothing is written for is absent.
  **`writeOfOneExisting(table, mergeSequence)`** is what is written for
  one existing record, a **`Write`** `{ written, references }`: the record
  rebuilt with its contributions applied
  (`MergeSequence.rebuiltIfChanged`), the unlinked references the server
  record holds itself, and none a contribution brings, given their links,
  beside the references it holds. A field a contribution takes replaces the
  server record's, so none of its own references is in it.
  An unlinked reference names its target by a type and a qualified
  identifier, with no literal. Its link is the literal the table lands it
  on (`ReferenceTable.literalReferenceFor`). The reference keeps its
  `type`, `identifier` and `display`. Links are always added, as
  identifiers are, whatever fields are taken. Nothing the existing record
  says is replaced. It is `None` when no contribution takes a field, edits
  it or adds an identifier it lacks, and no reference gains its link. A
  display alone writes nothing. It holds no memo: resolving asks the
  resolution memo for each existing record's write.
  **`fromMergeSequences(mergeSequencesByExistingRecord, writeOf)`** makes
  a `Type` of what `writeOf` gives of each existing record's merge
  sequence, under that existing record. One `writeOf` gives `None` for is
  absent. **`writtenResourceFor(writes, existing)`** reads one's
  written resource, and **`toValues(writes)`** every write.
- **`NewRecordWrites`** (`new-record-writes.ts`) — what is written for the
  records saved as new that other incoming records are combined into.
  **`Type`** is a `HashMap` of a **`Write`** `{ written, references }` by
  the key of the record saved as new. One that gains no identifier is
  absent: its own new record is what is written.
  **`withIdentifiersOf(newRecord, combinedIn)`** is `newRecord`, a
  resource of any type, carrying as
  well each qualified identifier the resources `combinedIn` carry and it
  lacks, its own first (`IdentifierUnion.union`); `newRecord` itself, the
  same object, when they add none, and for a type with no `identifier`
  element. `combinedIn` are the resolved resources of the records
  combined into it, in merge order. That is all a combination into an incoming record
  writes: identity, and no content, the way Group adds the identifiers of
  a record's other file-set records to it
  (`IncomingRecord.withIdentifiersAdded`). The combine dialog's
  synthesized resource shows the identifiers by it too
  (`synthesizedCombinationOf`).
  **`writeOf(newRecord, combinedIn)`** is that resource beside the
  references it holds, `None` when they add no identifier. **`empty`**,
  **`writtenResourceFor(writes, key)`** and **`toValues(writes)`** make and
  read a `Type`. It holds no memo: resolving asks the resolution memo for
  each write (`ResolutionMemo.newRecordWriteOf`). Its tests pin the
  identifiers added, its own first, then the combined records' in merge
  order, once each; the new record itself when none is added and for a
  type with no `identifier` element; a write beside the references it
  holds, and none when nothing is added; and a write read by its key, and
  none for a key it holds no write for.
- **`PlanResolution`** (`plan-resolution.ts`) — **`Type`**, the resolved records, one
  **`ResolvedRecord`** per plan entry, in plan order, each found by its
  record's key: a `OnePerRecord` of them, so it holds no two of one record,
  `OnePerRecord.inOrder(resolution)` reads them in plan order and
  `OnePerRecord.get(resolution, key)` reads one. A resolved record holds its `entry`, its
  **`outcome`**, what becomes of it, and its `resolvedReferences` (every
  reference of the entry's resource as reviewed, once resolved, each a
  **`ResolvedReference`**: its path and reference beside the key of the
  record of the import it names as the record holds it,
  `namedRecordKey`, from `RecordKeyIndex.namedRecordKeysIn`). An
  **`Outcome`** holds only what its case has: **`Create`** `{ written }`,
  saved as new, its resolved resource under its id, carrying the
  identifiers of the records combined into it; **`Update`**
  `{ written }`, merged into a server record that something is written for
  (a taken field, an edit, an identifier or a link it gains), that
  record's one write, shared by every record merging into it;
  **`CombinedIntoNewRecord`** `{ id }`, combined into an incoming record whose
  terminal record is saved as new, `id` that record's id, whose `Create`
  holds the one write; **`LinkToExisting`** `{ existingId }`, merged into
  a server record that nothing is written for; **`DontAdd`**;
  **`CombinedIntoUndecidedRecord`**, a nonterminal constituent of a terminal
  record the plan holds that nothing is decided for, waiting on that
  record's decision; **`Open`**, nothing decided and the decision the
  record's own (the terminal record, or a record whose chain of
  combinations names a record the plan does not hold or comes back on
  itself, as `ImportPlan.keysToDecide` names it); and
  **`Unneeded`**: an implied record that nothing written names, whose
  choice would otherwise have written something (saved it as new, or added
  a field, an edit, an identifier or a link to the server record it merges
  into), so nothing is written for it. A record combined into an incoming
  record goes by the terminal record: `CombinedIntoNewRecord` where
  that one is saved as new, `Update` or `LinkToExisting` where it merges
  into a server record, as a merge there taking no field is, and `DontAdd`
  where it is not added, and `CombinedIntoUndecidedRecord` while it is
  undecided. A **`LandedRecord`** says which of the last two it is by
  `isNonterminalConstituent`, whether its terminal entry is another entry. Readers answer from it:
  **`labelOf(resolved)`**, its tag, how the plan counts it
  (**`Label`**, the type of the `as const` tuple **`labels`**, which lists
  every tag); **`isUndecided(resolved)`**, whether it is `Open` or
  `CombinedIntoUndecidedRecord`, which blocks the write; **`idIfWrittenOrLinked(resolved)`**, the id it is
  written under or links to, the new record's for `CombinedIntoNewRecord`,
  `None` for `DontAdd`, `CombinedIntoUndecidedRecord`, `Open` and
  `Unneeded`;
  **`writtenOf(resolved)`**, what is written for it, `None` but for
  `Create` and `Update`; **`createdOf(resolved)`**, the new record it
  is saved as, `None` but for `Create`; and
  **`createdUnderDerivedIdOf(resolved)`**, that record when its record's
  provisional id is derived, `None` when it is minted. Totals and the write map over that list; nothing
  joins it by key. **`makeResolvedRecord(landed, written)`** makes one by
  one exhaustive match on what the choice that decides its record makes
  of its resolved resource: nothing decided is `CombinedIntoUndecidedRecord`
  for a nonterminal constituent (`isNonterminalConstituent`), else `Open`; saved as new is
  `Create`, writing what `written` holds, else its new record; combined
  into a new record is `CombinedIntoNewRecord`; merged into existing is `Update`
  when `written` holds a write, and `LinkToExisting` when it holds none;
  not added is `DontAdd`. `written` is what is written for the record it
  is written as: its own new record carrying the identifiers of the
  records combined into it, or the server record it goes into.
  **`makeUnneededRecord(landed)`** makes it `Unneeded`. Each is made from
  a **`LandedRecord`**
  `{ entry, references, landedChoice }` (a class that answers `RecordKeyed`,
  `IncomingResource`, `FileSetMember` and `RecordReviewed` by asking its
  entry), a record of the plan once its
  references have landed, beside what its resolved resource gives: its
  references, and what the choice that decides the record makes of it,
  `None` while nothing is decided. That is a **`LandedChoice`**:
  - `MergedIntoExisting { contribution }`, what the record contributes. A
    record combined into an incoming record whose terminal record merges
    into an existing record contributes a `TakenFields` that takes no
    field.
  - `CombinedIntoNew { newRecordKey, newRecordId, resolvedResource }`: the
    record is combined into an incoming record, and the terminal record,
    the one under `newRecordKey`, is saved as new under
    `newRecordId`. It brings `resolvedResource` for its identifiers alone.
  - `SavedAsNew { newRecord }`, the resolved resource under its id if
    saved as new.
  - `NotAdded`, for don't add.

  **`makeLandedRecord(entry, terminal, namedRecordKeys,
  resolvedResource)`** makes one, `terminal` its terminal entry
  (`ImportPlan.terminalEntryOf`). Its landed choice is by one exhaustive
  match on that entry's effective choice: the entry's own when it is its
  own terminal entry, else that of its terminal record. Each
  reference of the resolved resource is beside the record
  `namedRecordKeys` holds under its path. Its landed choice is read by
  **`contributionIfMerged(landed)`**, what it contributes to the existing
  record it goes into; **`newRecordIfSavedAsNew(landed)`**, the new record
  it is saved as; **`combinationIntoNewOf(landed)`**, its `CombinedIntoNew`; and
  **`literalReferenceIfAdded(landed)`**, the literal reference it is
  written under when it is added: its new record's, that of the new record
  it is combined into, or that of the existing record it goes into, `None`
  when it is not added and while nothing is decided. A resolved record's
  id, when it is written or linked, is the one `ImportPlan.idIfAdded`
  gives. Its tests pin a combined record's landed choice for each choice of
  the terminal record, and none while that record has none or there is
  no terminal entry; no field of a combined record taken into the server record
  the terminal record takes fields into; and the readers of each
  landed choice: the new record combined into, the literal written under,
  and whether nothing is decided.

- **`ImportWrite`** (`import-write.ts`) — **`Ready`** `{ resources, derivedLiteralsCreated }`, one transaction, each
  resource once in plan order (records that merge into one server record
  share its one write), beside the literal references of the resources it
  creates under a derived id (`PlanResolution.createdUnderDerivedIdOf`),
  under which the server is to hold nothing (a record created under its
  minted id is not among them, since no other import writes under that id), or **`Blocked`** `{ undecided }`, the keys
  of the records nothing is decided for (`PlanResolution.isUndecided`), in
  plan order. **`of(resolution)`** is
  the one way to build one. It deduplicates by literal reference and
  throws on a reference collision
  (`deduplicateThrowingOnReferenceCollision`): two different objects
  (`!==`) under one literal reference, not two record keys under one, which
  is the merge it deduplicates. No record is saved as new under a server
  record's id (`PlanEntry.idIfSavedAsNew`),
  so that is a defect; **`isNothingToWrite`**, a ready write of
  nothing; **`match`**.
- **`PlanTotals`** (`plan-totals.ts`) — **`Counts`** `{ byLabel, needsDecision }`: the
  resolved records under each `PlanResolution.Label`, every label present,
  and those listed under Needs a decision; how many records there are is
  **`recordsOf`** (their sum) and how many are open the count under `Open`:
  the records waiting on a decision of their own, as many as
  `ImportPlan.keysToDecide` names. A nonterminal constituent of an undecided
  record counts under `CombinedIntoUndecidedRecord`, in its file set's
  counts and overall.
  A record nothing is written for though its choice would write something
  counts under `Unneeded`, never `Create` or `Update`. **`makeCounts`** holds
  a count under every label, in `PlanResolution.labels` order. **`FileSetCounts`** `{ fileSetId, counts }`,
  the counts of the file set of that id, built by **`makeFileSetCounts`**; **`Type`** `{ overall, fileSets }`,
  built by **`make`**.
- **`landReferences(memo, plan, entries)`**
  (`land-references.ts`) —
  where a reference lands for each choice, as a `ReferenceTable` over
  the resolution memo's record key index; a function of the memo's instant
  and the plan alone, given as the plan, its choices made, and its
  entries, one per record (`OnePerRecord.Type`). It builds what a
  choice changes: each record's
  canonical target in the plan (`ResolutionMemo.canonicalTargetOf`), a map of the
  entries, and each external reference's link. Each
  record's target is reached by a logical reference that names it
  (`RecordKeyIndex.recordKeyNamedByLogicalReference`), by the provisional literal of each of its file-set records, and by the
  URL a source served it at, so a `Binary` not added goes back to its
  source URL. An external reference lands on its certain match, the only
  server record that carries its identifier, read off the plan's
  external reference target matches (`ResourceMatch.onlyCertainMatchAmong`).
- **`resolvePlanThrough(memo, plan)`** (`resolve-plan.ts`) — the plan
  resolved through `memo`. It resolves at the memo's instant, the instant
  a stub's name is read at. What it gives depends on that instant and the
  plan alone: it is what a new memo gives. So one plan at one instant
  always gives the same resolution. **`resolvePlan(now, plan)`** resolves
  through a memo of its own, for a caller that resolves a plan once.
  It makes the plan's entries one per record (`OnePerRecord.fromValues`),
  and each step below that gives something of every record is a map of
  them (`OnePerRecord.map`), so the resolution is of the plan's records in
  plan order.
  In order:
  1. `landReferences` says where a reference to each record lands, by
     each record's target (`ReferenceTarget.of`). A record whose choice
     adds it lands on a literal under its id, even one later left out. One
     combined into another incoming record lands where its terminal record
     lands (`ImportPlan.terminalEntryOf`).
  2. Each entry's resource as reviewed (`RecordReviewed.reviewedResourceOf`),
     its edit or its record's resource, is resolved by that table (a
     `PlanResolution.LandedRecord`, the one the memo holds).
  3. The decoded records' writes are made alone: what is written for each
     server record they go into, and for each record saved as new that
     others are combined into. No merge a decoded record makes into a server
     record waits on an implied record (`IncomingRecord.mergeOrder`), so
     these writes can be read before any implied record is counted in.
  4. An implied record is kept while it is combined with a kept record,
     either way along the chain and whatever its own choice
     (`keysOfRecordsCombinedWith`, one combination a round, so straight or through
     another), or a kept record's write names it by literal reference, the
     decoded records' first (`withNamedKept`,
     `literalReferencesWrittenAmong`, `NeededByKept`). Incoming records
     combined together are one record, kept or left out together:
     what a kept record saves as new, its edit included, and the server
     record it merges into, linked by the table, can name another implied
     record, which is then kept too, until no kept record needs one not yet
     kept. An implied record no kept record needs is left out. The records
     kept so far travel beside their writes as one value (`KeptRecords`:
     `existingWrites` and `newRecordWrites`), and `withAlsoKept` makes the
     writes for server records again, of every kept record, only when a
     newly kept implied record goes into a server record: with no new
     contribution every merge sequence is as it was. One function makes
     them (`existingWritesOf`), and it puts the records it is handed in
     merge order itself (`IncomingRecord.inMergeOrder`). The write of a
     server record no kept implied record goes into is the one step 3
     made, read from the memo. The writes for new records
     (`newRecordWritesOf`) are made again each time, read from the memo,
     the records combined into each in merge order.
  5. Each record is resolved, in plan order (the one the memo holds, an
     implied record left out as unneeded included), with what is written
     for the record it is written as (`writtenByMergesFor`): the server
     record it goes into, or its own new record when records combined into
     it add an identifier. A record combined into a new record is handed
     none: that record's `Create` holds the write.

  What each choice writes:
  - Save as new: the resolved resource under its id, carrying as well each
    identifier the records combined into it carry and it lacks
    (`NewRecordWrites.withIdentifiersOf`).
  - Combination into an incoming record: nothing of its own. It goes wherever
    the terminal record goes: its identifiers into that record's new
    record, or into the server record that one merges into, as a merge
    there taking no field; nowhere when that record is not added.
  - Merge into existing: its existing record's write, shared by every
    record merging into it. Their contributions are applied in merge order,
    as the suggestions assumed. An edit replaces its content whole. The
    incoming records' identifiers are always added. Its unlinked
    references are linked where the table lands them on a literal. Nothing
    is written when no merge writes anything.
  - Don't add, and nothing decided: nothing.

  A record that is left out has nothing written, and its choice is not
  made. It is `Unneeded` when the choice that decides it, made alone,
  would have written something (`writesSomethingAlone`; a record combined
  into a new record is left out only with that record, so it is unneeded
  exactly when that record is). Otherwise
  it is labelled by that choice: an implied record that merges into a
  server record and has nothing to add stays `LinkToExisting`
  (`leftOutRecordOf`).

- **`countTotals(resolution)`** (`count-totals.ts`) — the counts
  overall and per file set, grouping the resolved records by label; a
  record counts in the line of each set that holds or names it
  (`FileSetMember.memberOf`), once however many file-set records of it the set
  has, the sets in the order a record is first in them. Its tests pin
  a nonterminal constituent of an undecided record counted under
  `CombinedIntoUndecidedRecord` and its terminal record alone under
  `Open`, in each file set and overall, as many open as
  `ImportPlan.keysToDecide` names.
- `import-write-links.test.ts` runs two imports through `fileSetsOf`,
  `planImport`, `resolvePlan` and `ImportWrite.of`, the second against the
  server the first wrote: a server record's reference the first left
  unlinked (a stub for a record not added, or a reference to a record in no
  file) is linked when the second brings its target, and the referrer reads
  `Update`.

### `src/writing/` — the Writing machine

The Writing machine sends the write as one FHIR `transaction`, with
`fhir-r4`'s `persistTransactionBundle`. Every entry lands, or none, so a
`2xx` answer is every entry landed, but for a `202 Accepted`, which says
only that the server will carry it out later. The send never fails: a
transaction never sent is an outcome of `HttpStatus.NOT_SENT_STATUS`,
and a round trip with no readable answer one of
`HttpStatus.NO_RESPONSE_STATUS`. `WriteFailure` reads the answer. It
takes every entry's `EntryOutcome.Type` and gives why a
write did not end in an import. The folder imports no other folder of the package. Exports
`WriteFailure`, and `WritingMachine` for `import-machine/`.

#### `WritingMachine` (`writing-machine.ts`)

Its state is `{ waitingOn }`, the `WriteResources` it waits on. Its start
is **`startWritingResources(write)`**, of a **`Write`**
`{ resources, derivedLiteralsCreated }`. Its side effect is
`WriteResources { resources, derivedLiteralsCreated }`, which runs Write.

Its events:

- `ResourcesWereWritten`: finish.
- `WritingResourcesFailed { failure }`: fail with why the write did not
  end in an import.

Its handler, **`handleWriteResourcesSideEffect(writeResources)`**, first
reads the derived literals the write creates, in one batch (`readInBatch`). A
record saved as new is written with a PUT, which replaces what the server
holds under its id, and that id was only free when Find on server read it.
When the server holds a record under any of them, it sends nothing and
answers `WritingResourcesFailed` as `WouldReplaceStoredRecords`, naming
them; nothing has been sent while it reads, so a read that fails, dies
or outlasts **`READING_LITERALS_CREATED_TIME_LIMIT`** (five minutes) is
answered as `NotSent`. Else it sends the
resources as one transaction (`persistTransactionBundle`) and answers
`ResourcesWereWritten` when the server accepted every entry, else
`WritingResourcesFailed` with why (`WriteFailure.fromOutcomes`). The read
and the transaction are two requests, so a record stored between them is
still replaced: the read narrows that window from the whole review to the
time between the two (#2068 makes the transaction the guard).
**`failedAnswerTo`** answers `WritingResourcesFailed` as `Unanswered`: the
write may have landed. A transaction that outlasts
**`WRITING_RESOURCES_TIME_LIMIT`** (ten minutes) is answered so too, never
`Refused`: the server may still commit it. The limit is the most generous
of the flow's, since a write given up leaves the reviewer not knowing
whether the records were imported.

- **`WriteFailure`** (`write-failure.ts`) — **`Type`**, `NotSent` when
  the transaction never left for the server (a resource that does not
  encode), so nothing was written, `WouldReplaceStoredRecords
  { literalReferences }` when it was not sent because the server holds a
  record under each of those literal references, which the write creates,
  so nothing was written, `Refused { outcomes }` when the server
  answered and refused it, so nothing was written, or `Unanswered` when no
  answer came back that says whether it was written, so it may have been.
  **`fromOutcomes(outcomes)`** reads a write's outcomes: `None` when every
  one is ok, `NotSent` when any is `HttpStatus.NOT_SENT_STATUS`, `Refused` when every
  one that is not ok is a `4xx`, else `Unanswered`: a `5xx`, which a
  gateway answers for a transaction it gave up waiting on, or
  `HttpStatus.NO_RESPONSE_STATUS`; **`match`**, **`NotSent`**, **`WouldReplaceStoredRecords`** and **`Unanswered`**.

### `src/import-machine/` — the import

The import is a machine too, the parent of the other three. It is the one
place that knows the phases and more than one machine. It owns what is
between and beyond the machines: each file set's requested settings,
starting over, the read again beside a review, and the failures of the
last read again and the last write. It holds no list of picks: they ride
in `FilesPicked` and in the Planning machine's `ReadFiles`, and once read,
each file set holds its picks (its `pickedFiles`).

The package exports it as one namespace, **`ImportMachine`**, which names
its parts as every machine names its own. `import-machine.ts` gathers them
from the files below. `index.ts` exports the namespace, and beside it
`SettingsStatus` and `settingsStatusOf`. The folder
imports `formats/`, `domain/` and the three machines' folders.
From Reviewing to Done it holds the Review machine's state, under
`reviewing` at each of the three phases.

- `import-state.ts` — what the import holds. **`State`** is its phase:
  `Picking`, `Planning { planning }`, `Failed { failure }` (why, a
  `PlanningFailure`),
  `Reviewing { reviewing, requestedSettings, readAgain, lastReadAgainFailure, lastWriteFailure }`,
  `Writing { reviewing, writing, requestedSettings, lastReadAgainFailure }` or
  `Done { reviewing }`. `reviewing` is the Review machine's state, kept at
  Writing and Done as it was when the write was asked, and
  `requestedSettings` each file set's requested
  settings (`RequestedSettings`), empty when the batch is first
  reviewed. **`initial`** is a new import at Picking. A
  **`Transition`** is what an event does to it: the state it leads to
  and the side effects to run.
- `apply.ts` — **`apply({ state, event })`**, the one function an event
  changes an import through. Its transition's destination is `state`
  itself when nothing changes. It routes by event first, exhaustively,
  then by the phases that event acts at (`Match.tag`), every other
  phase changing nothing (`Match.orElse`): an event acts the same at most
  phases, so a new event must be decided but a new phase need not be.
- `apply-import-event.ts` — the import's own events, at a phase that
  takes them: `applyFilesPicked`, `applySettingsChangedAtReviewing`,
  `applySettingsChangedAtWriting`, `applyReadAgainAsked` and
  `applyStartedOver`. Each that replaces or drops a read or a plan under
  way, at Planning or as the read again at Reviewing, gives
  `Machine.AbortRunning` beside its own side effects
  (`abortingReadOrPlan`); none is given at Writing. A settings change at Reviewing sets its file sets'
  settings (`RequestedSettings.withSettingsChanged`), then starts the read
  again an ask starts while a file set's settings are not those it was
  read under; when every file set's are, as when a setting is put back,
  it starts none, drops a read again under way and its failure, and the
  settings status is `Applied`. At Writing it sets them for the review a
  failed write goes back to.
- `apply-machine-event.ts` — a machine's event, where the import runs
  that machine: `applyPlanningEventAtPlanning`,
  `applyPlanningEventAtReviewing` (to the read again under way, if any),
  `applyReviewEventAtReviewing` and `applyWritingEventAtWriting`. Each
  takes the import's state, its phase narrowed, and the event, and hands
  the machine's outcome to `applyMachineOutcome`. Unchanged and
  continuing are its own: it puts a continuing machine's state back with
  the apply's `destinationWhenContinues`, which builds the phase through
  its constructor, and makes the machine's side effects the import's
  with the apply's `sideEffectWrapper`. Finishing and failing are the
  apply's: `transitionWhenFinished` and `transitionWhenFailed` each give
  the whole transition.
- `import-event.ts` — **`Event`**: the import's own events,
  `FilesPicked { picks }`, `SettingsChanged { format, fileSetIds,
  formatSettings }` (the settings of the file sets of `fileSetIds`, each
  of `format`: one id from a file set's picker; built by its generic
  constructor alone, so the ids and the settings are of one format),
  `ReadAgainAsked` and `StartedOver`, beside each machine's events as
  they are, each case named for its machine: `PlanningMachine { event }`,
  `ReviewMachine { event }` and `WritingMachine { event }`.
- `import-side-effect.ts` — **`SideEffect`** (exported as a type only):
  each machine's side effects as they are, each case named for its
  machine: `PlanningMachine { sideEffect }` and
  `WritingMachine { sideEffect }`.

A `SettingsChanged` sets its file sets' settings at Reviewing and Writing,
the phases that hold them; at any other phase there is no file set to set,
and it changes nothing. The movement between phases:

- `StartedOver`: Picking, from any phase, with nothing kept. A read or a
  plan under way is aborted.
- `FilesPicked`: Planning, from any phase, the Planning machine giving
  its read. A read or a plan under way is aborted. No files changes
  nothing.
- `PlanningMachine` at Planning: to the Planning machine. When it hands on the
  planned batch, Reviewing. When it fails, Failed, with why.
- `SettingsChanged` at Reviewing: a read again starts while a file set's
  settings are not those it was read under; otherwise none, and a read
  again under way is dropped. Either way, a read again under way is
  aborted.
- `ReadAgainAsked` at Reviewing: a read again starts, and one under way
  is aborted.
- `PlanningMachine` at Reviewing: to the read again under way, if any.
- `ReviewMachine` at Reviewing: to the Review machine. When it hands on its
  ready write, Writing, keeping the Review machine's state, the
  Writing machine giving its write.
  `WriteAsked` while a read again is under way changes nothing.
- `WritingMachine` at Writing: to the Writing machine. When it finishes, Done.
  When it fails, Reviewing, at the review it left, with the failure
  (`ReviewMachine.resumeReviewing`).
- Any other event: nothing changes.

**The read again** is the Planning machine run a second time, at
Reviewing, beside the Review machine. The import holds it in
`readAgain`. It starts with `PlanningMachine.startReadingFilesAgain`,
under each file set's requested settings, and decodes again only the file
sets whose requested settings are not those they were read under. A later
change overtakes it. When it hands on
its planned batch, the Review machine takes it
(`ReviewMachine.applyReadAgainFinished`). When it fails, the review stays
as it was, so the status reads not applied, and the import holds the
side effect that failed.

**The last read again's failure** is `lastReadAgainFailure` at Reviewing
and Writing: the Planning machine's `SideEffectFailure`, the side effect
that failed, the read (`ReadFilesAgain`) or the plan (`PlanBatch`), and
why, its `PlanningFailure`. A read again that
fails sets it. It stays through choices, a write and a write's failure,
until the next read again starts. It is a fact about the settings that
read again ran under: the settings status says it only while those are
the requested settings.

**The last write's failure** is `lastWriteFailure` at Reviewing. A write
that fails sets it. It stays through choices and reads again, until the
next write.

- **`handleSideEffect(environment, sideEffect)`**
  (`handle-side-effect.ts`) — the event that answers a side effect, from
  its machine's handler. `environment` is the Planning machine's. It requires the
  decodes' and the finders' requirements, the FHIR client and
  `DateTime.CurrentTimeZone`. It never fails.
- **`failedAnswerTo(sideEffect)`** (`handle-side-effect.ts`) — the event
  that answers a side effect that failed or never ran, as its machine says.
  A page that runs side effects through a runner of its own answers with
  it when the runner's run of one is rejected: a read ends at Failed, a
  read again ends with the review as it was, and a write goes back to
  Reviewing as `Unanswered`.
- **`SettingsStatus`** (`settings-status.ts`) — `Applied`,
  `ReadingAgain` or `NotApplied { fileSetIds, readAgainFailure }`.
  **`settingsStatusOf({ requestedSettings, fileSets, isReadingAgain,
  lastReadAgainFailure })`** is `ReadingAgain` while the files are read
  again. Else it says whether each of the plan's file sets was read under
  its requested settings; `NotApplied` names the file sets that were not, by
  id. It says why the last
  read again failed, its `PlanningFailure`: a read's (`FilesNotRead`,
  `ReadingTimedOut`) when the files were not read again, any other when
  they were read again and the batch was not planned. It says so only when that read again ran under the requested
  settings. It is `None` when no read again failed under them: they were
  set while a write was sent, so none was tried under them.

### `src/import-with-suggestions/` — an import with no reviewer

The pipeline without the waits. It runs Planning's steps (`readPickedFiles`,
`planImport`) and Review's Resolve (`resolvePlan`) through their folders'
indexes, and names no machine. Exports `importWithSuggestions`,
`importFileSetRecordsWithSuggestions`, `SuggestedImport`, `SuggestedWrite`,
`UndecidedRecord`, `UndecidedRecords`, `AnswerSamePersonQuestion`,
`asTickedAtFirst` and `everyoneSeparate`.

- `import-with-suggestions.ts` — an import with no reviewer.
  **`importFileSetRecordsWithSuggestions(fileSetRecords, findCandidates,
  findExternalReferenceTargets, answerSamePersonQuestion)`** imports file-set records already read: it plans them
  with `planImport`, given candidates by `findCandidates` and external
  reference targets by `findExternalReferenceTargets`, takes every suggestion, answers its
  same-person questions as `answerSamePersonQuestion` says, resolves the plan
  (`resolvePlan`) at the clock's instant, read once, and writes it
  (`ImportWrite.of`), giving a
  **`SuggestedWrite`**, the resolution and the transaction's resources in
  plan order. **`importWithSuggestions(registry, picks, findCandidates,
  findExternalReferenceTargets, answerSamePersonQuestion)`** reads
  the batch first (`readPickedFiles`), each file set under its format's
  `defaultSettings` in `registry`, and imports its file-set records (`fileSetRecordsOf`)
  through it. Neither sends anything: a **`SuggestedImport`** is the batch
  it read (its file sets, the picks in none and the picks no format
  claimed) beside the `SuggestedWrite`, so its file sets' records are the
  file-set records the plan was built from, the same resources the resolution's
  records hold; the
  caller persists the resources. A plan with records only a reviewer can
  decide (`Suggestion.blocksImportWithNoReviewer`: those with server matches
  and none certain, and those that match others of the import) that have no
  choice fails either with **`UndecidedRecords`**, naming each
  **`UndecidedRecord`** by its key and designation. A second run against a server holding the first run's writes
  has nothing to import, but for a `Binary`, which has no key identifier
  and is new on every import; its tests pin that the second run's every
  record is `MatchCertain` with no difference (`possibleMergeIntoPicked`)
  from the server record it merges into. The import golden pin in
  `synthetic-data-core-js` runs `importWithSuggestions` with the two `nothingFound` finders,
  over a registry whose DICOM default time zone is fixed; the
  synthetic-data generators and their round-trip tests read one format's
  decode with `fileSetsOf` and run `importFileSetRecordsWithSuggestions` over its
  file-set records (`fileSetRecordsOf`) with the two `nothingFound` finders.

- `answer-same-person-question.ts` — who is one person when nobody is
  asked. **`AnswerSamePersonQuestion`** takes a question and gives the keys
  of the records to combine, none of them to keep every one separate, or
  `None` when it cannot say. Left out, it says so of every question, so an
  import that meets one writes nothing. **`asTickedAtFirst`** combines the
  records ticked at first, and cannot say for a question with none ticked;
  **`everyoneSeparate`** says no two are one.
  Records are combined as new with what a reviewer would be shown, unedited
  (`synthesizedCombinationOf`, `editOfTerminalFrom`); an answer whose records
  cannot be combined, or make no resource together, leaves the question
  unanswered, and so does one of whose records the server may hold one
  (`SamePersonQuestion.hasUncertainServerMatch`): saving them as new says
  they are none of what it holds, which is a reviewer's to say. Those it leaves out that match each other stay undecided, so
  the import fails naming them. The import goldens and
  `DicomImage.importWithSubject` pass `asTickedAtFirst`; the synthetic-data
  tests of generated accounts, in which two people can share a name, pass
  `everyoneSeparate`.

### `src/testing/` and the tests

`testing/` holds the test helpers several folders' tests share, and
production never imports it. Its index is the `importer-core/testing`
sub-path, the builders a test of another package (importer-react's) needs:
the one incoming record of some file-set records
(`incomingRecordOfFileSetRecords`), a record with candidates as its record
with matches, graded (`recordWithMatches`), a plan of file-set records as
`planImport` suggests it (`planOf`), a plan holding entries a test made
(`planHolding`), and a record review counted as
referenced by a given number of records (`recordReviewWithReferrers`).
The package's own tests import the helper files directly.

- `import-plan.test-helpers.ts` — the sample wires, file-set records (each
  under the provisional id Place gives it, `ProvisionalId.make`), server
  records and plan, built from models alone but for a plan's record
  references (`groupFileSetRecords`).
- `resolve-plan.test-helpers.ts` — a plan with choices made, and its
  resolution at one instant (`NOW`).
- `plan-import.test-helpers.ts` — an in-memory server, which reads each
  `POST /` bundle's type and entry methods, answers a batch of reads and a
  write apart, can refuse a kind of request at a given status with an
  OperationOutcome, or hold an answer, and holds stored resources or, through
  `exitAgainstWires`, wire JSON the client may not be able to read; and
  decoded file sets.
- `planned-batch.test-helpers.ts` — a batch as read and a planned batch.
- `record-review.test-helpers.ts` — a record review counted as referenced
  by a given number of records.
- `read-picked-files.test-helpers.ts` — fake registries for the tests of
  reading and planning a batch: one of what a test says of the formats it
  picks (`fakeRegistryOf`), every other format claiming nothing.
- `claim-picks.test-helpers.ts` — generated picks and batches for the
  properties of claiming and reading a batch (`pickArbitrary`,
  `batchArbitrary`), and a fake registry (`fakeRegistry`, made with
  `fakeRegistryOf`) whose formats claim picks by name prefix.
- `plan-at-scale.test-helpers.ts` — imports as large as asked: a
  prescribing import of one Patient, 20 Practitioners and n prescriptions,
  imported first or again over what the first import wrote, and k records
  merging into one server record or each into its own.
- `combined-records.test-helpers.ts` — three files' Patients of one Tyra,
  each under its own identifier, a result of hers named by each of two of
  them, a plan with one combined into another (`withCombination`,
  `pharmacyIntoLab`), and what a plan writes and labels.
- `same-person.test-helpers.ts` — a person as one file brings them
  (`personIn`), and four files' Patients called Tyra Banks, three of them one
  person and the fourth her namesake.

Each machine's tests sit beside its file. `planning-machine.test.ts` pins its
starts, its apply event by event, and its handlers over a fake registry
(`testing/read-picked-files.test-helpers.ts`) and an in-memory server.
`writing-machine.test.ts` runs the Writing machine's handler against an in-memory
server. Each pins a failure, a defect or an interruption raised inside
the run logged and answered as failed, a run that outlasts its time limit
(on `TestClock`) answered so too (the Planning machine's as timed out),
and `failedAnswerTo`. `planning-failure.test.ts` pins why a read and a
plan failed, from their causes. `review-machine.test.ts` pins
the Review machine's starts and apply event by event, an edit put on the
plan and removed, a merge into the existing record
an edited record already merges into made as chosen with the edit kept,
and a read again keeping no edit
and giving the keys of the records edited. It pins `editsRemovedBy`
through the machine: an edited record's key for a choice into another
merge or out of its merge, for a reset back into its merge and for a pick
of another existing record, and none for a merge into the same existing
record, a move between Save as new and Don't add, a pick of the record it
merges into, an event the machine is unchanged by and Write asked. It
pins a later record's key, into the same existing record as an earlier
one, for a choice, a reset and a pick of the earlier one that change what
it contributes, and none for one that does not. It pins a record a
choice does not touch kept as the same object, so a review after a choice
shares its memo. It pins Import handing on the resources of the write the
review holds, and a review resumed as it was. It pins `referrersRetargetedBy`:
a record's referrers for Don't add, Save as new, a merge into another
existing record and a pick of one, and for a reset back from Don't add;
none for a merge into the same existing record taking other fields, a
pick of the record it merges into, a reset to the suggestion it holds, an
edit, a choice of a record no one references and Write asked; and at
scale, each referrer once across the records a choice names. It pins
`IncomingRecordsCombined` combining one record into the other and making the
edit, the choices and edits not carried over cleared, and the machine unchanged
by a combination into an incoming record made as a choice, an edit of a
combined record and a record combined into itself. It pins `referrersRetargetedBy`
giving the referrers of a record and of its other constituents when its
choice lands it elsewhere, none for its edit, and a combined record's own
referrers once a choice takes it out of the combination.

`review/resolve/resolution-memo.test.ts` pins resolving through one
resolution memo. Each part of what a record is held by has a test that
fails when that part is left out:

- the record's own choice, and its edit;
- a record it names by identifier, by provisional literal, by a literal
  that is a source URL, by an attachment's URL and by `meta.source`;
- a record of another type that a reference landing on a stub is linked
  to by the stub's key identifier;
- a later record taking a field from the server record it merges into;
- a record the server record's unlinked reference names;
- the terminal entry of a record combined into an incoming record, and
  the other constituents of a record saved as new: a chain of combinations made,
  changed and undone, and a property over three Tyras and a result of two
  of them, whose reviewer steps combine incoming records three times in
  seven.

Each test of a record it can reach has a twin: a change of that record's
entry that leaves where it lands (a merge into the same server record
taking other fields, or an edit) leaves the record the same object. The
property's oracle states the guarantee: what a record is resolved from is
its entry, its terminal entry, and where each record it can
reach lands. It holds the
guarantee over every two steps, not only neighbours, so a record that
lands somewhere and back (Don't add, Save as new, Don't add) keeps its
referrers' objects; its generated server records include one read twice
(`p-1` as two objects), so a merge can move between them.

`domain/records/record-key-index.test.ts` pins which records a resource
can reach, one test per thing `RecordKeyIndex.reachableFrom`'s rule names:
a provisional literal, the records its record's key identifier names, a
source URL however it is spelt, a qualified identifier whatever type the
reference states, an attachment's URL and `meta.source`. It pins that an
identifier with no system and a resource naming no record of the plan
reach nothing, and that a record reached several ways is given once. It
pins which record each reference names (`namedRecordKeysIn`): the record
written under a provisional literal and none its key identifier names,
the record read from a source URL however it is spelt, by a logical
reference the one record of its type the plan names, a literal before an
identifier the reference also states, and nothing by an identifier no
record of its type carries, one the plan names no record by, or a literal
no record is under, and that `make` throws on two records written under
one provisional literal. `domain/records/one-per-record.test.ts` pins that
a `OnePerRecord` gives its values back in the order given, finds each by a
key equal to its record's and none for another record, and refuses two
values of one record, and that a map of one holds what is made of each
value, in the same order, found by the same record's key. `review/resolve/resolve-plan.test.ts` pins each
resolved reference carrying the key of the record it names, and none for
one that names none, read off the record as reviewed: an edit's reference
outside the import names none, and a reference to a record merged into an
existing one names that record though it resolves to the existing one's
literal.

A property over reviewer steps
(`review/resolve/generated-import.test-helpers.ts`: a choice, a
combination into another incoming record as the Review machine makes it, a
reset or an edit, an edit of a combined record changing nothing) pins each plan
resolved through one memo as a new memo resolves it, deeply and as JSON.
It pins every record resolved from the same objects as before, as the
memo's guarantee states them, as the same object it was, an implied record
left out as unneeded included. A direct test pins that such an implied record
is the same object after another record's choice and a new one after its
own. The property takes up to 12 steps, the longest sequence fast-check
makes at its default size. A property over the same imports and up to 6
steps (`review/resolve/resolve-plan.test.ts`) pins that a plan holds each
record key once and resolves to one resolved record per entry, in plan
order. The package's tests run in the CPU-bound group
(`cpuBoundTest` in `vite.config.ts`), after the rest of the workspace.

The import's tests fold events through `apply` over the sample plan,
each answer built by hand for the side effect the state waits on
(`import-machine/import-state.test-helpers.ts`), and sit beside the file whose
behaviour they pin. `apply-import-event.test.ts` pins the import's own
events at each phase that takes them. `apply-machine-event.test.ts` pins
each machine's event where the import runs it: the movement between
phases, the side effects each gives, the read again, and an answer taken
only for the side effect waited on. `apply.test.ts` pins an event for a
phase the import is not at changing nothing. `apply.reads-again.test.ts`
pins a property over choices, resets, existing records picked and reads
again finished, in any order. Every query on the state they leave, and
the review of its planned batch, answers what it answers on a state
rebuilt from the last plan read with the choices in force made. A model
follows the choices and carries them over across each read again as
`carryChoicesOver` does. The choices not carried over are the model's. A second
property over the same moves pins that the plan under review holds each
record key once and its resolution one resolved record per entry, in plan
order.
`handle-side-effect.test.ts` pins `ImportMachine.failedAnswerTo` as the
import takes it. `apply.end-to-end.test.ts` runs the import in a
`Machine` end to end with the real handlers over a fake registry and an
in-memory server.

`folder-order.test.ts`, at the root of `src/`, pins the folder rules under
Shape: over the package's own files, and over a broken import for each
rule.

`import-plan.bench.ts`, at the root of `src/`, times the import plan's
model at the sizes of a large import (`testing/plan-at-scale.test-helpers.ts`):
a plan built, its review started, a choice on a prescription and on the
Patient everything references, a plan resolved once, and the possible
merges and a choice where k records merge into one server record or each
into its own. Each timing prints its median, minimum and maximum over
seven runs after two warm-up runs. A choice is timed as a reviewer's
first such choice on a newly started review: before each run, untimed, a
new plan is built and its review started, so no run finds what an earlier
run left in a memo; a choice made again is the second of two on that
review. Like a test, it may reach any file of any folder. `vp run bench`
in this package runs it (`vp test bench`, Vitest's benchmark mode);
`vp test` never does, as it takes only `*.test.ts`. A full run takes about fifty minutes, most of it
the k = 200 merges into one server record; `vp run bench -t <pattern>` runs
only the tests whose name matches.

## Layering

Depends on `importer-fundamentals` (the contract, `PickedFile`, a file set's
decode and its placing, and `ProvisionalId.randomResourceId` for Place's minted
ids and the ids `planImport` and the Review machine's `chooseExisting` draw
for records saved as new), the three `*-importer-core` bindings (the importers the
registry lists), `fhir-r4` (the `FhirResource` types, and from `fhir-r4/resources`
`LogicalReference`, `ResourceReferences` and `literalReferenceOf`, which the
import plan keys, walks and names records by, and `ReferenceRewrite` and
`ResourceAttachments`, by which the reference table makes references and
attachment URLs literal),
`decode-diagnostics` (`DecodeDiagnosticQuestion`, the answers a file set holds and
the batch's decode diagnostics sum),
`kitchen-sink` (`onlyElement`, `groupInOrder`, `dedupeInOrderBy`, `WeakTupleMap`, `TextKeyedMap`, `Machine`, and its test helpers), and
`effect`. The import plan reads `fhir-r4/clients` for its match and diff
vocabulary (`ResourceMatch`, `MatchGrade`, `MatchQuery`, `IdentifierUnion`,
`diffJson`) and `fhir-r4/data-types`' `HumanName` for the name its stubs show
a person by; of the whole package, only Find on server (its
`findCandidatesOnServer` and `findExternalReferenceTargetsOnServer`) and the Writing machine's handler (`fhir-r4/clients`'
`persistTransactionBundle`) send a request. Depended on by
`importer-react` and by `slices/synthetic-data`, which imports what it generates
through `importWithSuggestions` (the import golden) and
`importFileSetRecordsWithSuggestions` (the DICOM generator and the round-trip tests). Imports no `*-importer-react` and no `web-trace-core`.

Inside the package, imports go one way, in the folder order under Shape.
`formats/`, `domain/` and `merging/` import no machine. A machine imports
those shared values, never another machine or `import-machine/`.
`import-machine/` imports the machines. `import-with-suggestions/` imports
Planning's and Review's steps and names no machine.

## Guardrails

- **Source files are minted here, and decided by each format.** What a source
  file is, which resources point at it, and what happens to those links when
  the reviewer excludes it are each format's decisions, stated on its importer
  (`sourceFileFormat`, `linkSourceFile`, `linkToSourceFiles`); Place only runs
  them. The import plan treats a source file as any other record. Do not
  reintroduce a shell-side mint, a side map of source files, or a "primary
  file".
- **Ids are deterministic via `FileSetId.make`.** An id is derived from
  the format tag and the picked files' own ids — which `claimPicks` mints
  from each file's position in the batch and its name, so two picks of the same
  name stay distinct — and a read again decodes the file set's own picked files
  (`readFileSetAgain`), which keep the ids `claimPicks` gave them, so the same ids come out and every batch-scoped key,
  and every record key built on one, comes out as before.
- **`decode` never fails.** A set its decode rejects is an `unreadableFileSets` entry
  and a pick `groupBy` puts in no set an `unreadableFiles` entry, folded by
  `DecodeFunction.make`. A set Place cannot finish becomes an unreadable file set
  (`finishedFileSetOf`'s `catchAll`), and a
  format that raised would be a contract bug, not a case to handle here.
- **Nothing here is exported twice.** A symbol has one route: one
  folder's `index.ts` exports it, a model as its namespace, and a flat
  re-export beside it would give the same symbol a second spelling.
  Everything else (an operation, a type beside it, the registry) exports
  flat, once. No index re-exports another folder's names, and there is no
  root index, so a name has one sub-path.
- **Dispatch generically, not by `Match`.** Indexing the registry by a
  `FormatKind` union loses the per-format correlation; a generic
  `<K extends FormatKind>(kind: K)` helper keeps it. Add formats to the
  registry, never a branch to this package.

## Known gaps

- **A reference by a number several people kept separate share, in a file
  that holds none of them, stays logical,** and nobody is asked which of
  them it means. `SamePersonQuestion.referrersLeftUnlinkedOf` gives the
  records that hold one.
- **A referrer is counted by the record its reference names, not by where it
  lands.** A reference that lands only because the records that share it are
  one record is none's in `RecordReferences`' `referrers`, and has no
  `namedRecordKey` (`PlanResolution`), so the page counts and titles it by
  neither.
- **Server-record matching across imports has three gaps.** A
  DICOM source file's `gridfsFileId` extension does not follow the source
  file to another id; a `Binary`, which has no key identifier, is minted new
  on every import, so its referrer reads as differing on a re-import; and a
  reference to a source file that is not added dangles, as does a
  `meta.source` naming it.

## References

- [Pipeline Explanation](../docs/Pipeline%20Explanation.md) — the phases,
  machines and steps these folders hold, drawn.
- [slices/importer AGENTS.md](../../../slices/importer/AGENTS.md) — package roles and layering.
- [importer-fundamentals AGENTS.md](../../../slices/importer/importer-fundamentals/AGENTS.md) — the
  `FileImporter` contract and the source file seam.
- [importer-react AGENTS.md](../importer-react/AGENTS.md) — the shell that
  runs these functions from its hooks.
- [Adding a File-Format Importer How-To](../../../slices/importer/docs/Adding%20a%20File-Format%20Importer%20How-To.md)
  — the registry edit a new format makes here.
