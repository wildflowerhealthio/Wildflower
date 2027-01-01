# Pipeline Explanation

The importer turns files a person picked into FHIR records on the server. An import does that in nine pipeline steps: **Batch**, **Decode**, **Place**, **Group**, **Find on server**, **Grade**, **Suggest**, **Resolve** and **Write**. The steps run inside three machines: the Planning machine, the Review machine and the Writing machine. The import itself is a fourth machine, their parent.

This page draws how those pieces fit. It names each value the steps hand each other, and says which machine runs each step and which folder holds it. The [importer-core AGENTS.md](../importer-core/AGENTS.md) is the reference for each file and export.

**The server** is the FHIR server the web app is SMART-authorized against. An import reads from it and writes to it.

## The import's phases

An import is always at one phase. Each phase exists because the import waits on something outside it: a person, the files, or the server.

```mermaid
flowchart LR
    picking["<b>Picking</b><br/>no machine<br/>waits on a person to pick files"]
    planning["<b>Planning</b><br/>the Planning machine<br/>waits on the files,<br/>then on the server's searches"]
    failed["<b>Failed</b><br/>no machine<br/>waits on a person to start over"]
    reviewing["<b>Reviewing</b><br/>the Review machine<br/>waits on a person"]
    writing["<b>Writing</b><br/>the Writing machine<br/>waits on the server's write"]
    done["<b>Done</b><br/>no machine<br/>waits on a person to start over"]

    picking -- "files picked" --> planning
    planning -- "hands on the planned batch" --> reviewing
    planning -- "fails" --> failed
    reviewing -- "a read again" --> reviewing
    reviewing -- "Write asked" --> writing
    writing -- "every entry written" --> done
    writing -- "a write failure" --> reviewing
    failed -- "start over" --> picking
    done -- "start over" --> picking
```

- **Picking**: the person chooses files.
- **Planning**: the Planning machine reads the files, then plans them against the server. It hands on a planned batch, and the import moves to Reviewing. If it fails, the import moves to Failed.
- **Failed**: the files could not be planned. It holds why (`PlanningFailure`): the files could not be read, their records could not be matched against the server, a search has more matches than the client can ask the server for, or the server holds a stored record the client cannot read, named by its literal reference. Nothing else is held.
- **Reviewing**: the Review machine waits on the reviewer's choices. Beside it, a read again may be under way. When a write is asked and it is ready, the import moves to Writing.
- **Writing**: the Writing machine sends the review's write and waits on the server's answer. The import keeps the Review machine's state. If every entry is written, the import moves to Done. If the write fails, the import goes back to Reviewing, at the same review, with the failure.
- **Done**: the review's write is written. The import keeps the Review machine's state.

The diagram leaves out two moves that every phase takes:

- Picking files moves the import to Planning, from any phase. A pick of no files changes nothing.
- Starting over moves the import to Picking, from any phase but Picking. Nothing is kept.

The import's own machine, `ImportMachine`, owns what is between and beyond the three machines:

- each file set's requested settings, at Reviewing and Writing;
- the read again beside a review;
- starting over;
- the last read again's failure, and the last write's failure.

Its state is its phase (`ImportMachine.State`). Each phase holds its machine's state, and Reviewing and Writing hold each file set's requested settings (`RequestedSettings`). So the import holds no list of picks: they ride in `FilesPicked` and in the Planning machine's `ReadFiles`, and after the read each file set holds its own picks (its `pickedFiles`). Reviewing, Writing and Done hold the review alike: the Review machine's state, as `reviewing`, kept at Writing and Done as it was when the write was asked.

## Words

Each word below keeps one meaning on this page and in the code. The [slice's vocabulary](../AGENTS.md#vocabulary) uses the same words in the same sense.

### How the import runs

- A **phase** is where the import is: Picking, Planning, Failed, Reviewing, Writing or Done (`ImportMachine.State`, the import's state).
- A **machine** waits on something outside the import. It has its own state, its own events and its own side effects. The import runs at most one machine at a phase, but two at Reviewing during a read again.
- An **event** is something that happened, delivered to a machine. It is a person's act, such as `ChoiceMade`, or the answer to a side effect, such as `FilesWereRead`.
- A **side effect** is work a machine asks for outside itself, such as `ReadFiles` or `WriteResources`. A handler runs it and answers with an event. The answer names the side effect it answers (`answers`). A machine takes an answer only when that is the very side effect it waits on (`waitingOn`), compared by reference. Any other answer changes nothing.
- A **transition** is what applying an event gives: the state it leads to, and the side effects to run (`Machine.Transition`).
- An **outcome** is what one of the three machines gives the import when it applies an event (`Machine.Outcome`). The machine is `Unchanged`, `Continues`, is `Finished` and hands on a value, or `Failed`. The import decides what follows.
- A **pipeline step**, a step for short, transforms: it takes a value and gives another. Steps run inside machines. The page sees phases and machines, never steps.
- A **read again** is the Planning machine run a second time, at Reviewing, under changed settings. It reads again only the file sets whose settings changed.

### Files

- A **pick** is one file the person picked: its name and its bytes (`PickedFile.NamedBytes`). Batch gives it an id (`PickedFile.Type`).
- A **batch** is every pick of one go, across every format. It is planned together and written as one transaction.
- A **file set** is the picks one format decodes together (`DecodedFileSet`). It is one file for HAR and LifeLabs, and a study's files for DICOM. As Place gives it (`FileSet`), it is read, with its records and the notes its decode left, or unreadable, with why: its decode rejected it, or Place could not finish it. Either way it holds the settings it was read under, which are its own: two file sets of one format can be read under different settings. A file set is first read under its format's default settings (`defaultSettings`).
- A **source file** is the `DocumentReference` Place makes for one picked file. It holds the file, and it is written like any other record.
- An **unrecognized file** is a pick no format claimed; the batch holds the picked file itself. An **unreadable file** is a pick its format claimed but put in no file set, because its `groupBy` rejected it (`FormatDecode.UnreadableFile`). A pick in a file set that could not be read is in an unreadable file set, not an unreadable file.
- A **note** says one thing about a file set beside its records, by its job (`FileSetNote`). A file set holds the notes its own decode left. A note about several file sets, such as DICOM's that two file sets state one study, is held by none of them: it is made when asked for, from the batch's file sets as they stand (`notesAcrossFileSets`). `notesOf` gives every note of a file set, its decode's first.
- A **decode diagnostic question** asks one thing about the files a decode was given that no format promises, and its **answer** is counts under words (`DecodeDiagnosticQuestion`). A question may expect only some words; an answer that counts under another is **unexpected**. A file set holds its **answered questions**. Where an answer is unexpected and its question has a reviewer's note, `notesOf` gives that note, as `AttentionNeeded`, after the decode's own (`FileSetNote.fromUnexpectedAnswer`): it is made from the answer, never held. The batch's **decode diagnostics** are every file set's answers, by format, each question's summed (`DecodeDiagnostics`).

### Records

- An **entity** is the real thing: a person, a prescription, a result. A **record** is one system's account of an entity: a file set's, the import's, the server's. A **resource** is the FHIR data a record holds. The plan is about the import's records.
- A **decoded record** is one record as a format's decode gives it (`DecodedRecord`): its resource, detached, its file-set-scoped key and its source URL. Place gives it a provisional id (`RecordWithProvisionalId`), then finishes it as a file-set record.
- A **file-set record** is one file set's record of an entity, as Place finishes it (`FileSetRecord`): its resource, its file set and the time that set is as of, its batch-scoped key, its provisional id, its designation, and whether it is implied.
- A **provisional id** is the id Place gives a resource before it is written (`importer-fundamentals`' `ProvisionalId`). A `Derived` one comes from the record's key identifier, or from a source file's bytes and name, and is the same on every import. A `Minted` one is random, and new on every read.
- A record's **key identifier** is its first identifier, when that one has both a system and a value.
- A **file-set-scoped key** is the key a record has within its file set (`fileSetScopedKey`). A format's decode gives a decoded record its own, and Place builds an implied record's from the key of the record that references it. It is unique within the file set, and the same after a settings change.
- A **batch-scoped key** is a file-set record's key within the batch (`batchScopedKey`): its file set's prefix before its file-set-scoped key. It is unique within the batch and means nothing outside it.
- An **implied record** is one no file contains: a reference in a file's resources names it, and Place adds it to the file set from what the reference says of it. A file set **holds** its decoded records and **names** its implied ones.
- A **record key** is what file-set records are grouped by (`RecordKey`). File-set records with equal keys are taken to be about one entity, and become one incoming record. Two with the same type and key identifier have equal keys, and so do two with no key identifier, served at the same source URL. Any other file-set record is a record of its own, keyed by its batch-scoped key.
- An **incoming record** is what the import says of one record, however many file sets brought it (`IncomingRecord`). A fill's says who it is for from its prescription's records too.
- The **record references** say which records of the import name which (`RecordReferences`): each record's referrers, each identifier that names one record of the import, and the external references. Beside them they hold the import's **record key index** (`RecordKeyIndex`), which the referrers are read through: the keys of the import's records under each provisional literal, identifier and source URL that names them. It is made once per read. A record's **referrers** are the other records whose resource holds a reference that names it: by its provisional literal, by the source URL it was read from, or by an identifier that names it. A file means its own record by a number it writes on both, so an identifier several records carry names, in a file set that holds only one of them, or holds none and names only one, that one; in any other file set it names none (`RecordKeyIndex.recordKeyNamedByLogicalReference`). An **external reference** is a reference by an identifier no record of the import carries. Find external reference targets asks the server about it.
- **Plan order** is the order of the file-set records: format by format in registry order, file set by file set, each set's source files before its records. Records are in the order of their first file-set records. **Merge order** is the decoded records, then the implied records, each group in plan order (`IncomingRecord.mergeOrder`).
- A search's **result** is what it found for a record: **exact matches**, server records carrying one of its identifiers (the only one is certain; one of several is probable when its family and given names agree with the record's, else possible; a person born on another day or whose name is at odds with the record's, or a record of another patient, is possible; and a record is graded no better than its patient is matched); **fuzzy matches**, server records its name and birth date resemble, graded probable or possible (a Patient with no birth date to compare is possible at best); or nothing. Both kinds only when every exact match is evidently someone else: a record is searched by name when nothing was found by identifier, or when every server record carrying its number is a person born on another day or with a name at odds with the record's, so a person whose number is a stranger's on the server is still offered her own record there (`ResourceMatch.SearchResult`).
- A **candidate** is a server record Find on server found that may be of the same entity as an incoming record, or be the target of an external reference. A **match** is a candidate once the import has graded it. Nothing after grading reads a candidate.
- A **record with candidates** is an incoming record beside what Find candidates found for it (`RecordWithCandidates`): its search result, and the server record under its derived provisional id. A **record with matches** is the record beside its matches, each graded, and beside the other Patients or Practitioners of the import matched to it (`RecordWithMatches`).
- An **identity match** is a server record that says it is of the same entity as an incoming record: an exact match, or the server record under its derived provisional id (a match on `MatchBasis.ByIdentifier`). Sources reuse numbers, so one can be a stranger's. A fuzzy match is never one: it only resembles the record. A suggestion reads neither kind, only each match's grade. The plan page's word for an identity match is "identifier match" ([importer-react AGENTS.md](../importer-react/AGENTS.md#module-layout)).
- An **existing record** is a server record an incoming record could merge into, and how the plan knows of it (`ExistingRecord`): a search found it, it sits under the record's derived provisional id, or the reviewer chose it.

### The plan

- The **import plan** is one **plan entry** per incoming record, in plan order (`ImportPlan`, `PlanEntry`). It also holds the record references, the external reference target matches, each graded, and the plan's differences and contributions memos.
- A **choice** is what the import does with one entry's record (`RecordChoice`): merge it into an existing record, combine it into another incoming record, save it as a new record, or don't add it.
- A **suggestion** is the import's own choice for a record, or none, and the reason for it (`Suggestion`). The reason holds the record's matches, so an entry's matches are read off its suggestion (`PlanEntry.matchesOf`), and a record suggested for having no match holds none. The reviewer's choice, else the suggestion's, is the entry's **effective choice**.
- An **edit** is the reviewer's own resource for an entry, in place of the record's. The entry's **resource as reviewed** is its edit, else its record's resource.
- A **merge** is the choice to put an **incoming** record into an **existing** one. The existing record keeps its id and gains the incoming record's identifiers. References to the incoming record land on it.
- A **combination into an incoming record** says two records of the import are one (`RecordChoice.CombineIntoIncomingRecord`). It combines identity only and takes no field. Records combined together are the **constituents** of one record. One of them is **terminal**: the record at the end of the chain of such combinations (`ImportPlan.terminalEntryOf`), whose choice decides where they all go; the rest are its **other constituents**. Every constituent gives its identifiers, and the references to it, to that record. Content comes from the terminal constituent, plus whatever the reviewer's edit takes from the others. An other constituent goes wherever the terminal one goes: into its new record when it is saved as new, into the server record it merges into, or nowhere while it is not added. Its identifiers are added wherever the terminal record's go, and nothing else of it is written. A chain that comes back on itself, or names a record the plan no longer holds, has no terminal record.
- A **same-person question** asks whether several records of the import are one person, or one doctor (`SamePersonQuestion`). It holds the Patients or the Practitioners that match each other, straight or through others, at least one of which the server holds no match of. It is read off the plan's suggestions and stored nowhere; its answer is the choices its records have: those said to be one person combined into one saved as new, or each put into one server record the question offers, and the others saved as new. It offers every server record one of its records may be: each match of one whose server match is uncertain, and the one a record with the same identifier goes to. Those presumed to be one are ticked at first.
- A record is **undecided** while its terminal record has no choice, or there is none (`ImportPlan.isUndecided`). For a record combined into no incoming record, that is an entry with no choice. The records a decision is waited on are each undecided record's terminal record, once (`ImportPlan.keysToDecide`), and the records one same-person question asks about are one decision, as the constituents of one record are.
- A **difference** is one top-level field where the incoming record says something other than the existing record (`Difference`). It **fills a gap** when the existing record has no value, and **overwrites** one otherwise. `resourceType`, `id`, `meta`, `identifier` and `text` are never a difference. A merge's **fields taken** are the fields it takes from the incoming record.
- The plan's **differences memo** holds how references compare, and the differences found so far (`DifferencesMemo`). Two references that name one record compare equal, whatever literal each carries. The same two resources give back the same differences without being compared again.
- A **contribution** is what one incoming record brings to the existing record it merges into (`Contribution`): its resource, the fields taken from it, and whether that resource is an edit. A merge that takes no field still contributes the record's identifiers.
- A **merge sequence** is the contributions to one existing record, in merge order (`MergeSequence`). A later contribution's taken fields win over an earlier one's. An edit replaces the existing record's content whole.
- Records merge one at a time, in merge order. What has **accumulated into existing** when a record's turn comes is, for each existing record, the merge sequence of the records that merged into it first (`accumulatedIntoExisting`). The record's own contribution is in none of them.
- A **possible merge** is an existing record an entry could merge into, how the plan knows of it, that record with what has accumulated into it applied, and the differences from it of the resource the entry brings to that merge: its edit when the merge keeps it, else its record's resource, since merging anywhere else removes the edit (`PossibleMerge`, `PlanEntry.reviewedResourceIfChosen`).
- An edit **starts** from what its record writes (`resourceEditStartsFrom`): for a merge, the existing record with what has accumulated into it and the record's taken fields applied, under the existing record's id; with no choice, Save as new or Don't add, the record's own resource, which has no id. So an edit of a merge keeps every field only the existing record holds. An edit that decodes to where it started keeps nothing.
- A reviewer's choice is **carried over** across a read again when its record is still in the plan. A choice whose record is gone is not carried over. Nor is a combination into an incoming record, whose content is in an edit, nor Save as new for a record the new plan asks a same-person question about: those questions are asked afresh.
- A **batch as read** is the batch's file sets, the unreadable files, the unrecognized files, and when its files were first read (`BatchAsRead`). A **planned batch** is a batch as read and its plan (`PlannedBatch`).
- The **plan's resolution** is one resolved record per plan entry, in plan order, each found by its record's key: its label, its id, its references once resolved, and what is written for it (`PlanResolution`, a `OnePerRecord`). The **totals** count the resolved records by label, overall and per file set (`PlanTotals`).
- The **write** is what Import sends (`ImportWrite`). It is `Ready`, with the resources of one transaction, or `Blocked`, naming the undecided records.
- The **review** is a planned batch with its plan's resolution, its totals, its write, its possible merges and which of its records are combined into which (`Review`, `CombinedRecords`). It also holds its resolution memo (see [What resolving gives back after a choice](#what-resolving-gives-back-after-a-choice)). It is what the plan page shows.
- A **record review** is what the review says of one record (`RecordReview`, `recordReviewOf`): its plan entry, its resolved record's label, how many records of the import reference it, its possible merges, its other constituents, and, when it is combined into an incoming record, its terminal record.

## Planning

The Planning machine turns picks into a planned batch. It waits twice, so it has two states. In `ReadingFiles` it waits on the files: Batch, Decode and Place. In `PlanningBatch` it waits on the server's searches: Group, Find on server, Grade and Suggest.

```mermaid
flowchart TB
    picks[/"the picks"/]
    subgraph readingFiles ["ReadingFiles: waits on the files"]
        direction TB
        batch("<b>Batch</b>")
        decode("<b>Decode</b><br/>once per format")
        place("<b>Place</b><br/>once per file set")
        batch -- "each format's claimed picks" --> decode
        decode -- "the format's decoded file sets" --> place
    end
    unrecognized[/"unrecognized files"/]
    batchAsRead["<b>the batch as read</b><br/>its file sets, each read or unreadable,<br/>under the settings it was read under;<br/>the unreadable files; when the files were first read"]
    subgraph planningBatch ["PlanningBatch: waits on the server's searches"]
        direction TB
        group("<b>Group</b>")
        subgraph findOnServer ["Find on server"]
            findCandidates("<b>Find candidates</b>")
            findTargets("<b>Find external reference targets</b>")
        end
        grade("<b>Grade</b>")
        suggest("<b>Suggest</b>")
        group -- "incoming records" --> findCandidates
        group -- "external references" --> findTargets
        findCandidates -- "records with candidates" --> grade
        findTargets -- "external reference target candidates" --> grade
        grade -- "records with matches,<br/>external reference target matches" --> suggest
    end
    server{{"the server"}}
    planned["<b>the planned batch</b><br/>the batch as read, and the import plan:<br/>one plan entry per incoming record,<br/>each with its suggestion"]

    picks --> batch
    batch -.-> unrecognized
    place -- "FilesWereRead" --> batchAsRead
    batchAsRead -- "PlanBatch" --> group
    findCandidates -- "searches and reads" --> server
    server -- "candidates, and the server records<br/>under derived provisional ids" --> findCandidates
    findTargets -- "identifier searches" --> server
    server -- "the resources each target's<br/>identifier names" --> findTargets
    suggest -- "BatchWasPlanned" --> planned
```

Each state waits on one side effect:

| State           | Side effect      | Runs                                     | Answered with        | Or, when it fails     |
| --------------- | ---------------- | ---------------------------------------- | -------------------- | --------------------- |
| `ReadingFiles`  | `ReadFiles`      | Batch, Decode and Place                  | `FilesWereRead`      | `ReadingFilesFailed`  |
| `ReadingFiles`  | `ReadFilesAgain` | Decode and Place                         | `FilesWereReadAgain` | `ReadingFilesFailed`  |
| `PlanningBatch` | `PlanBatch`      | Group, Find on server, Grade and Suggest | `BatchWasPlanned`    | `PlanningBatchFailed` |

When the files are read, the machine continues with `PlanBatch` on the batch as read. When the batch is planned, the machine hands on the planned batch. On a failed answer the machine fails with the side effect that failed and why (`PlanningFailure`), which each failed answer carries: `ReadingFilesFailed` is `FilesNotRead` or `ReadingTimedOut`, and `PlanningBatchFailed` is `MatchingFailed`, `MatchingTimedOut`, `MatchesOutOfReach` or `StoredRecordUnreadable`. A handler never fails itself: it logs what went wrong and answers with the failed answer. Each handler reads why from what failed (`PlanningFailure.ofReadFilesCause`, `ofPlanBatchCause`): a run that outlasted its time limit gives `ReadingTimedOut` or `MatchingTimedOut`, a finder that names a stored record the client cannot read gives `StoredRecordUnreadable`, a search with more matches than the client can ask for gives `MatchesOutOfReach`, and anything else `FilesNotRead` or `MatchingFailed`. `PlanningMachine.failedAnswerTo` answers a side effect that never ran, a read as `FilesNotRead` and a plan as `MatchingFailed`. Each run has a time limit, so a server that takes a search and never answers ends the plan as timed out rather than holding it: a read or a read again gives up after `READING_FILES_TIME_LIMIT`, a plan after `PLANNING_BATCH_TIME_LIMIT`, five minutes each. A read runs on this device and a plan waits on the server, so the two time-outs are worded apart.

A stored record the client cannot read fails the plan rather than drop out of the candidates. Patients are searched by birth date alone, so such a record may be the same person as one of the files' Patients, and dropping it would suggest Save as new and write a second record of that person.

The handlers run with an environment: the formats to read with, and the two finders (`PlanningMachine.Environment`).

A read again starts with `ReadFilesAgain` instead of `ReadFiles`. It decodes and places again only the file sets whose requested settings are not those they were read under, each through its format's decode on its own picks (`readFileSetAgain`): a decode groups the picks it is given, so given one file set's picks it gives that file set back. Place mints its source files again under the content hashes the file set's picks carry, so no pick is hashed again. It keeps every other file set as it was, and the instant the files were first read. Then it plans the whole batch.

### Batch

- **Takes**: the picks.
- **Gives**: each format's claimed picks, each carrying its content hash (`PickedFile.WithContentHash`), the unrecognized files, and the duplicates (`ClaimedPicks`).
- **Folder**: `planning/read-files/`, `claimPicks`.
- **Rule**: Batch is the one place a pick gets its id: its position in the batch and its file name. So a read again of the same files gives the same ids. It is also the one place the read hashes a pick: the SHA-256 of its bytes, which its source file is minted under. A pick whose bytes are an earlier pick's is the same file, whatever its name: it goes to no format, and the batch reports it as a duplicate of the first. Every other pick goes to the first format, in registry order, whose `detect` claims it.

### Decode

- **Takes**: one format's claimed picks, and settings of that format: its default settings in a first read, one file set's settings in a read again.
- **Gives**: the format's decoded file sets, the file sets it rejected, and the picks its `groupBy` put in no file set (`FormatDecode.Decoded`).
- **Folder**: `planning/read-files/`, `readPickedFiles` and `readFileSetAgain`. Each format writes its own decode in its binding.
- **Rule**: what a file set decodes to depends on its bytes and its settings alone. Its file sets hold the picks it was given, as given, so each keeps its content hash. A decode never fails: a file set it cannot read is kept apart, with why. In a first read, formats decode concurrently.

Decode also answers the **decode diagnostic questions** about each file set it reads: its format's own, which its `decodeFileSet` answers from what it still holds, then the content questions about the file set's finished resources, which `DecodeFunction.make` answers for every format (`ContentDecodeDiagnostics`). The file set holds the answers (`answeredDecodeDiagnosticQuestions`), counts under words and never a value from a file, and Place keeps them on the file set it gives.

### Place

- **Takes**: one format's decode of hashed picks, and the settings it ran under.
- **Gives**: the format's file sets, in the order of their first picks, each read or unreadable and holding those settings and its hashed picks (`FileSet`). The formats' file sets, with the unreadable and unrecognized files, are the batch as read.
- **Folder**: `planning/read-files/`, `fileSetsOf`. The placing of one file set's records is `importer-fundamentals`' (`DecodedFileSet.recordsWithProvisionalIdsOf`): each a `RecordWithProvisionalId`, in sections. The rest is `importer-core`'s.
- **Rule**: Place finishes each file set without looking outside it. It makes the set's source files, each under its pick's content hash, gives every resource a provisional id, adds the implied records, runs the format's links over the resources under their provisional ids, and stamps every record's `meta.source`. It finishes each record as a file-set record (`FileSetRecord.fromRecordWithProvisionalId`): the time its file set is as of, the latest its files state, else the latest of their own modified times (`DecodedFileSet.asOf`); its batch-scoped key, the set's key prefix before the record's file-set-scoped key, and its designation, read off its provisional id. It resolves no reference between the set's records: where a reference lands is the reviewer's choice of the record it names. A set Place cannot finish is unreadable, and so is a set the decode rejected; the other sets keep their records.

### Group

- **Takes**: the batch's file-set records, in plan order (`fileSetRecordsOf`).
- **Gives**: the incoming records, and the record references between them.
- **Folder**: `planning/plan-batch/`, `groupFileSetRecords`, with `IncomingRecord.incomingRecordsOf`, `settleMedicationDispenseSubjects` and `locateReferences`.
- **Rule**: file-set records with equal keys become one incoming record (see **record key**). Group is the only place a record is made, and nothing after it sees which file-set records a record was made of. What a record says is what the newest of its decoded file-set records says, the one whose file set is as of the latest time, with the identifiers of its other decoded file-set records added. One whose file set is as of no known time comes behind every one that has one, and among equal ones the last in plan order is taken. When every file-set record is implied, it is the newest of those. Group also settles who each fill (`MedicationDispense`) is for, the one thing it reads from records under other keys: the person the fill's own file-set records name, else the one its prescriptions agree on, wherever in the batch they are; each reference to them read as the file set that states it means it; no one when they disagree, though a `display` a file-set record states is kept (see [Who a fill is for](../../fhir/fhir-r4/docs/Source%20Identity%20Explanation.md#who-a-fill-is-for)). So the same files give a fill the same person in any pick order. The record references are read off what each record says, so a reference only a file-set record that does not prevail holds is no record's.

### Find on server

Two independent finders, one for the records and one for the references that point outside the import. Each has the same shape: build its queries, have its `Type` answer them (`…OnServer` asks the server, `nothingFound` is an import with no server: nothing is found for any query), and assign each answer to the one whose query it answers, by position. They share no query, answer or request, and `planImport` runs them at once. A failed search or read fails the Planning machine: it is never read as "no match". A finder that gives more or fewer answers than it was asked queries is a defect, not a failure: its assigning dies naming the finder and the two counts.

- **Folder**: `planning/plan-batch/find-on-server/`.

#### Find candidates

- **Takes**: the incoming records.
- **Gives**: one record with candidates per incoming record (`RecordWithCandidates`).
- **Parts**: `buildCandidateQueries` builds the records' queries: a search for each record and a read of each derived provisional id. A `FindCandidates.Type` answers them (`CandidateAnswers`). `FindCandidates.findCandidatesOnServer` sends its searches and its reads at once. `assignCandidateAnswers` assigns each answer to its record.

#### Find external reference targets

- **Takes**: the external references.
- **Gives**: the server resources found for the target of each external reference, by identifier (`LogicalReferenceMap.Type<readonly FhirResourceWithId[]>`).
- **Parts**: `buildExternalReferenceTargetQueries` builds each external reference's query: the search for its target. A `FindExternalReferenceTargets.Type` answers them (`ExternalReferenceTargetAnswers`). `FindExternalReferenceTargets.findExternalReferenceTargetsOnServer` searches by identifier only (`ResourceMatch.searchExactly`). `assignExternalReferenceTargetAnswers` assigns each answer to its external reference.
- **Rule**: an external reference carries no resource to compare by name, so its target is only ever found exactly, by identifier.

### Grade

- **Takes**: the records with candidates, the external reference target candidates, and the record key index.
- **Gives**: one record with matches per incoming record (`RecordWithMatches`), its matches on the server and in the import, and the matches of each external reference's target (`LogicalReferenceMap.Type<readonly ResourceMatch.Type[]>`).
- **Folder**: `planning/plan-batch/`, `gradeCandidatesOfImport` (`grade-candidates.ts`).
- **Rule**: every candidate is graded once, here, and nothing after reads a candidate. Grade asks the server nothing and draws nothing: it is a function of what the two finders gave alone.
- **Rule**: records are graded in the order one depends on another: a record that names no patient first, then a record that names one, knowing what was found for that patient. Which records name a patient is one function's to say (`patientSubjectOfRecord`). An external reference carries no resource and names no patient, so nothing says a match of it is another entity's.

- **Rule**: the import's Patients and Practitioners are graded against each other as they are against the server's, pair by pair (`matchingPairsAmong`), and each pair is held by both its records. A record is compared though the server holds a match of it. No order of the files changes who matches whom.

Every match of a record, an identity match or a fuzzy one, is held with its **basis**, what it is a match on (`RecordWithMatches.Parts`' `matches`, `fhir-r4`'s `MatchBasis`): the one answer to how sure it is that the two are records of one entity, and why. The basis gives the grade (`MatchBasis.gradeOf`). Suggest and the reason read the grade; the plan page words the basis. Every rule that lowers a grade is the matcher's (`gradeCandidatesByIdentifier`), so nothing in the importer knows one.

Whose record an identity match is takes the rest of the import to tell, so the import hands the matcher what it knows of the patient the incoming record names (`gradeCandidatesByIdentifier`' `patientOfQuery`, a `PatientOfQuery`). For most records that is the server Patients matched to that patient (`MatchedTo`): those found for that Patient of the import or, when the import holds none, those carrying the identifier the record names it by. The matcher reads two things from them. When the record names its patient by a number several Patients of the import carry, and its own file set holds none of them or several, which of them it names is not known, and the import says so (`OneOfSeveral`): the match between the two patients is then `possible`, so the record is asked about, however the server record names its patient.

- **How sure it is that the two records' patients are one** (`MatchBasis`' `gradeOfPatientMatch`). When the server record names some of those Patients, it is the worst grade among the ones it names, and the record is graded no better than that. So a weight that carries the incoming weight's number, filed on a server Patient who only shares the incoming Patient's name and birth date, is `probable`, not `certain`: it is asked about beside its Patient, with that match pre-selected, and an import with no reviewer does not merge it.
- **Whether it is a record of another patient** (`EvidenceOfDifferentEntities.PatientsAtOdds`), which makes it `possible`. When the server record names some of those Patients, it is another patient's when each it names is evidently someone else, as a Patient born on another day is. One who is only a `possible` match, as a twin is, leaves whose record it is not known: it is `possible` too, and the page says that its patient is not a certain match, not that it is another's. When it names none of them (an identifier none carries, a literal of no match, an absolute URL), it is another patient's when the two references differ as written: by their identifiers when both give one, else by the resource their literals name (the same base, type and id, whatever version either pins).

A server record that names its patient by an identifier alone, with or without a `type`, names every match that carries it. A server record that shares a number with the incoming record still counts among those that answer to it when it is another patient's, so the incoming record's own server record beside it is not `certain`: one number on two people's records is for a reviewer to look at. Planning reads no patient of a source file, though it can name one, as DICOM's does: it is matched by the id derived from its bytes and name, so the server document there holds the same file. The Patient's choice is not read, so no order changes the answer, and a grade does not change when the reviewer chooses for the Patient.

### Suggest

- **Takes**: the records with matches, and the record references.
- **Gives**: the import plan, each entry with its suggestion. The plan holds the differences and contributions memos its suggestions were made with.
- **Folder**: `planning/plan-batch/`, `suggestPlan` and `suggestRecord`. `planImport` runs Group, Find on server, Grade and Suggest together.
- **Rule**: the id a record is saved as new under is read off its plan entry (`PlanEntry.idIfSavedAsNew`), never stored or drawn. It is the record's provisional id, unless one of its matches already sits under that id. Then it is the next id derived from it that no match sits under, so saving the record as new never replaces a stored record the plan matched it to.
- **Rule**: `suggestRecord` gives every record one reason, by what its matches say.
  - The server holds matches of it. Is exactly one of them certain?
    1. Yes: merge into it, taking the fields that fill a gap (`MatchCertain`, which holds the record's matches and what the merge changes).
    2. No: the reviewer is asked (`MatchNotCertain`, which holds the matches the reviewer is asked about). Nothing is pre-selected, whatever its matches' grades: picking one is how the reviewer confirms it, and the import waits until they do.
  - The server holds none. Do other records of the import match it?
    1. Yes: the reviewer is asked whether they are one person (`MatchesIncomingRecords`, which holds those matches). Nothing is pre-selected, however sure the matches are.
  - It has no match at all. Is it missing its patient (`patientSubjectOfRecord`)? A source file never is: the import makes it itself, and most formats name no subject on it.
    1. Yes: don't add (`NamesNoPatient`).
    2. No: save as new (`NoMatch`).

Suggest takes the records in merge order (`decideEntriesInMergeOrder`). Each record is compared with its existing record with what has accumulated into it applied. So two suggestions never take one field twice. Whether fields differ changes which fields a merge takes, never the reason.

A record suggested for `MatchNotCertain`, `MatchesIncomingRecords` or `NamesNoPatient` is listed under Needs a decision, whatever the reviewer chooses for it since.

## Review

The Review machine holds the review of the batch under review, the keys of the records whose choice the last read again could not carry over, and the keys of the records whose edit it did not carry over (`{ review, choicesNotCarriedOver, editsNotCarriedOver }`). The import holds that state in its Reviewing phase, as `reviewing`, and keeps it at Writing and Done. The machine waits on the reviewer. It gives no side effect and never fails.

```mermaid
flowchart TB
    planned["<b>the planned batch</b><br/>from Planning"]
    subgraph reviewMachine ["the Review machine: waits on a person"]
        direction TB
        resolve("<b>Resolve</b><br/>through the review's resolution memo")
        theReview["<b>the review</b><br/>the planned batch, the plan's resolution,<br/>its totals, its write, the possible merges,<br/>its resolution memo"]
        resolve --> theReview
    end
    reviewer(["the reviewer, on the plan page"])
    handedOn["<b>handed on</b><br/>the write's resources"]
    subgraph writingMachine ["the Writing machine: waits on the server's write"]
        write("<b>Write</b>")
    end
    server{{"the server"}}
    done["<b>Done</b><br/>the Review machine's state kept"]
    reviewingAgain["<b>Reviewing</b><br/>the same review,<br/>with the last write's failure"]

    planned -- "startReviewing" --> resolve
    theReview -- "shown" --> reviewer
    reviewer -- "ChoiceMade, ChoicesReset, ExistingRecordPicked, IncomingRecordsCombined, RecordEditSet:<br/>the plan with the choice or the edit" --> resolve
    reviewer -- "WriteAsked, the review's write Ready<br/>and not empty" --> handedOn
    handedOn --> write
    write -- "one transaction" --> server
    write -- "every entry written" --> done
    write -- "a write failure: resumeReviewing" --> reviewingAgain
```

The reviewer's events:

- `ChoiceMade`: a choice made for the records under some keys (`ImportPlan.choose`).
- `ChoicesReset`: the records under some keys back to their suggestions (`ImportPlan.reset`).
- `ExistingRecordPicked`: a server record picked for one record to merge into (`chooseExisting`). The merge takes the fields that fill a gap in the picked record, with what has accumulated into it applied, read off the resource the record brings to it. It changes nothing when the plan holds no entry for the record.
- `IncomingRecordsCombined`: several incoming records said to be one (`combineIncomingRecords`). The first of them in merge order is terminal (`recordsToCombineOf`) and the others, its other constituents, are combined into it; the terminal one's edit is set in the same step, or cleared when the reviewer made none. It is one choice for the other constituents and one edit, each made as any other is. Nothing is copied from the other constituents by the combination itself: the page starts the edit from one resource synthesized from them all (`synthesizedCombinationOf`: each field the terminal record lacks, and each list entry it does not hold, taken from the others in order; the variants of one choice element such as `deceased[x]` count as one field, an extension is taken only when none of its `url` is held, and identifiers, contained resources, modifier extensions, links, the narrative and `meta` are never taken), and the reviewer changes what they like. A reference taken this way is written with the terminal record, so a record it names is written too. The records that can be combined are those of one type that are combined into none (`combineCandidatesOfType`), so a chain never comes back on itself; one with an identity match on the server that may be its own can be in no combination, as the terminal record or as another constituent, since the server record is where it goes; and a record that is itself combined into another can be in none either until it is taken out of that combination by any other choice. The list of candidates and the combination read that one rule. It is all or nothing: one record refused changes nothing (`CombineRefusal` says which and why). A `ChoiceMade` never makes this combination.
- `SamePersonAnswered`: a same-person question answered (`applySamePersonAnswer`): what was said before of who its records are and where they go is taken back, then those said to be one person go where the answer says, and the others the answer covers are saved as new, in one step. The answer says where the one person goes: combined and saved as new, which says they are none of the server records the question offers, though the server may hold one of them by name; or each into one server record. A record combined by hand into one of them, which the question does not ask about, was offered no server record, so while the server may hold it, which server record they all are is asked at the kept record. Why an answer is refused is read without applying it (`answerRefusalOf`), and it is that refusal that `applySamePersonAnswer` gives.
- `SamePersonAnswerTakenBack`: every answer to a same-person question taken back (`takeBackSamePersonAnswer`), in one step, so the question is asked again as before any answer. Nothing holds which choices an answer made: a record of the question is taken back when the answer decides it, when it is combined with another record of the question, or when it goes into the server record such a record goes into, and the combined record's edit goes with it, an edit the reviewer made to the kept record before the answer included. A record of the question decided on its own card is left as it is.
- `RecordEditSet`: one record edited to the reviewer's own resource, or its edit removed (`ImportPlan.setEdit`). It changes nothing when the plan holds no entry for the record, and for a record combined into an incoming record, which writes nothing of its own.
- `WriteAsked`: Write asked.

A choice, a reset or a pick that moves where a record's edit starts removes its edit: the edit was made over where it started (`PlanEntry.withChoice`, `PlanEntry.keepsEdit`). An edit with no choice, Save as new or Don't add starts from the record's own resource, so a move among those keeps it; one of a merge starts from that merge's result, so a move into, out of or between merges into different existing records removes it. A record combined into an incoming record writes nothing of its own, so that combination removes its edit too, and it takes none while it is combined. An edit of a merge starts from the existing record with what the records ahead of it in merge order contribute applied, so a choice, a reset or a pick that changes what a record contributes to an existing record also removes the edit of every record after it that merges into that record (`ImportPlan.choose`); one that leaves its contribution as it was, such as Don't add to Save as new, removes none. The page asks the reviewer before any choice that removes an edit. It learns which edits an event removes from the machine itself (`editsRemovedBy`), which compares the plan before with the plan the event changes it to (`planChangedBy`, the one `apply` reviews; `ImportPlan.keysWithEditRemoved`) without resolving it, and then delivers that same event.

Each but `WriteAsked` gives a plan. The machine continues with the review of the same batch with that plan (`reviewWithPlan`), and clears the choices and edits not carried over.

In an import with a reviewer, Resolve runs only in the Review machine. It runs:

- when the review starts, on the planned batch from Planning (`startReviewing`, `reviewOf`);
- on each choice, reset or existing record picked, on the plan with that choice (`reviewWithPlan`);
- when a read again lands, on the planned batch read again (`applyReadAgainFinished`, `reviewOf`).

`WriteAsked` resolves nothing. When the review's write is `Ready` and writes something (`writeToSendOf`), the machine hands on the write's resources. The import keeps the review, as it holds the machine's state. Otherwise nothing changes. Write asked while a read again is under way changes nothing either: the import does not pass it to the machine.

### Resolve

- **Takes**: a plan of one read, and the instant its files were first read.
- **Gives**: the plan's resolution. From it come the totals (`countTotals`) and the write (`ImportWrite.of`). They are gathered, with the possible merges (`possibleMergesOf`), into the review.
- **Folder**: `review/resolve/`, `resolvePlanThrough`. The Review machine runs it through `reviewOf` and `reviewWithPlan`. `resolvePlan` resolves a plan once, for the import with no reviewer.
- **Rule**: Resolve is a pure function of the plan and the instant the files were first read. So one plan always resolves to the same write, and the plan the reviewer saw is the plan that is written.

Resolve works in this order. It first holds the plan's entries one per record (`OnePerRecord`); each record's target (step 2), landed record (step 3) and resolved record (step 6) is a map of them, so each is of the plan's records, in plan order, found by a record's key.

1. Every record gets its target (`ReferenceTarget`): what a reference to it becomes for its choice. A record whose choice adds it has a literal under its id: the existing record's id for a merge, its id if saved as new (`PlanEntry.idIfSavedAsNew`) for a record saved as new. A record combined into an incoming record has the target the choice of its terminal record gives: a literal under that record's id, or its own stub when that record is not added (`ImportPlan.idIfAdded`). A record later left out keeps it.
2. The targets say where a reference to each record lands (`landReferences`, a `ReferenceTable`). The table holds what a choice changes: each record's target and each external reference's link. Which record a reference names, it reads off the record key index (below).
3. Each record's resource as reviewed has its references resolved by that table. That is the record landed (`LandedRecord`).
4. The decoded records' writes are made alone.
5. An implied record is kept while it is combined with a kept record, either into the other, straight or through another, or a kept record's write names it, the decoded records' first. Incoming records combined are one record, so they are kept or left out together: what a kept record saves as new, its edit included, and the existing record it merges into can name another implied record, which is then kept too. The writes are made again, of every kept record, each time a newly kept implied record merges into an existing record; implied records contribute after every decoded record, so otherwise they stay as they were. An implied record no kept record's write names, combined with no kept record, is left out.
6. Each record is resolved, in plan order.

Where a reference lands, by the target of the record it names:

- `Literal`: a reference to a record whose choice adds it lands on that record's id. The reference may name the record by an identifier, by its provisional literal (`<Type>/<provisional id>`), or by the URL a source served it at.
- `Stub`: a reference to a record not added becomes a stub: the record's type, its key identifier when it has one, and a display.
- `AsIs`: a reference to an undecided record stays as it is.

A reference whose literal names a record of the import lands where that record does and never on another that shares its identifier. A reference that is one of several records', by an identifier they share and its own file set holds none or several of, lands once they all land on one literal, as they do when all are combined into one record. Until then it stays as written.

A target is all of a record's choice that resolving another record reads.

An external reference names no record of the import, so it has no target. It lands on its certain match, the only server record that carries its identifier (`ResourceMatch.onlyCertainMatchAmong`). With several or none, it stays as it is.

What is written for a record:

- Saved as new: its resolved resource, under its id, carrying as well each identifier the records combined into it carry and it lacks (`NewRecordWrites`).
- Combined into an incoming record: nothing of its own. Where the terminal record is saved as new, its identifiers go to that new record. Where the terminal record merges into an existing record, it contributes to that record as a merge taking no field does.
- Merged into existing: the existing record with its merge sequence applied, and each of its own unlinked references linked where the table lands it. Every record that merges into one existing record shares that one write. Nothing is written when no contribution takes a field, edits it or adds an identifier, and no reference gains its link.
- Not added, or undecided: nothing.

A resolved record holds what becomes of it (`PlanResolution.Outcome`), and its label, how the plan counts it (`PlanResolution.Label`), is that outcome's tag: `Create`, `Update`, `CombinedIntoNewRecord`, `LinkToExisting`, `DontAdd`, `Open` or `Unneeded`. Each outcome holds only what it has: `Create` and `Update` what is written, `LinkToExisting` the id of the server record it links to, `CombinedIntoNewRecord` the id of the new record it is combined into, the rest nothing. So a record has an id exactly when it is written or linked, and something written exactly when it is `Create` or `Update`. The outcome is read off the record's choice and what is written for it: save as new is `Create`; a merge is `Update` when something is written for its existing record, and `LinkToExisting` when nothing is; don't add is `DontAdd`; an undecided record is `Open`. A record combined into an incoming record has the outcome the terminal record's choice gives it: `CombinedIntoNewRecord` where that one is saved as new, `Update` or `LinkToExisting` where it merges into an existing record, `DontAdd` where it is not added. An implied record that is left out is `Unneeded` when its choice, made alone, would have written something.

The write is `Blocked` while any record is `Open`. Otherwise it is `Ready`, with each written resource once, in plan order.

## What resolving gives back after a choice

A choice changes one entry or a few. Most records of the plan resolve as they did before it. Resolving gives those records back as the same objects.

A review holds a **resolution memo** (`ResolutionMemo`). `reviewOf(plannedBatch)` makes it, for the plan and the instant the files were first read. `reviewWithPlan(review, plan)` resolves another plan of the same read through it (`resolvePlanThrough`). Every review made from one `reviewOf` shares the memo. A read again makes a new one.

The memo holds what resolving found, each answer by the objects it was found from. So an answer is reused only while those objects are the same. Beside its tables, the memo holds the instant it resolves at (`resolvesAt`), and the plan's **record key index** (`RecordKeyIndex`), the one the plan's record references hold. Neither changes with a choice. Resolve reads the index both for the record a reference names and for where it lands.

A resource **can reach** a record when resolving the resource reads where a reference to that record lands (`RecordKeyIndex.reachableFrom`). A resource reaches a record through its references, by a literal or by an identifier. It also reaches one through an attachment's URL or its `meta.source`. A resource can reach more records than it names: a provisional literal reaches its own record, and every record named by that record's key identifier.

The memo holds nine tables:

| Table                      | Holds                                                                | By                                                                                                                    |
| -------------------------- | -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `reachableRecordKeysFound` | the keys of the records a resource can reach                         | the resource                                                                                                          |
| `namedRecordKeysFound`     | the key of the record each of its references names                   | the resource                                                                                                          |
| `canonicalTargetsByRecord` | a record's canonical targets                                         | the incoming record                                                                                                   |
| `canonicalTargetsByEntry`  | a record's canonical target                                          | its entry, then its terminal entry when that is another                                                               |
| `landedRecordsFound`       | a record with its references landed (`LandedRecord`)                 | its entry, its terminal entry when that is another, then the target of each record its resource as reviewed can reach |
| `existingWritesFound`      | what is written for one existing record                              | its merge sequence, then the target of each record the existing record can reach                                      |
| `newRecordWritesFound`     | what is written for one record saved as new that gains an identifier | its landed record, then those of the records combined into it                                                         |
| `resolvedRecordsFound`     | a record resolved (`ResolvedRecord`)                                 | its landed record, then what is written for the record it is written as                                               |
| `unneededRecordsFound`     | a record resolved as `Unneeded`                                      | its landed record                                                                                                     |

A record's **canonical target** is the one object the memo keeps for every target of that record that says the same thing. Landing the references reads each record's canonical target (`ResolutionMemo.canonicalTargetOf`), held by the entry, so an entry a choice leaves as it was is not asked its target again. So a record's target is one object while it says the same thing, whatever its entry. A record's stub is made from the record and the memo's instant alone, so it says one thing for one memo.

Resolve reads the tables through the memo for one plan (`ResolutionMemo.ForPlan`): the memo and that plan's reference table (each record's target and each external reference's link, over the memo's record key index). One is made on each resolving.

A caller may rely on this. Take two plans resolved through one memo. A record's `ResolvedRecord` is the same object in both when these are the same in both:

- its entry, the same object, and for a record combined into an incoming record its terminal entry, the same object;
- where each record its resource as reviewed can reach lands;
- when it is saved as new and records are combined into it, their landed records, the same objects;
- when it merges into an existing record that something is written for, the contributions to that existing record, the same objects, and where each record that existing record can reach lands.

And it is left out as `Unneeded` in both, or in neither.

A record's contribution is part of its landed record. So it stays the same object while the record's landed record does.

One case is worth knowing. A choice that moves where a record every other record can reach lands resolves every record again: the Patient every record references saved as new in place of merged, or not added. A choice that leaves where she lands, a merge into the same existing record taking other fields, resolves again only her, that existing record's write, and the records merging into it. A choice equal to the one her entry holds gives back the entry itself (`PlanEntry.withChoice`), so it resolves nothing again.

The possible merges follow the same idea, through the plan's differences memo and contributions memo:

- A possible merge is a value (`Data`). It is equal to another of the same existing record, known the same way, when the existing record with what has accumulated into it applied, and the differences, are the same objects.
- A merge sequence that changes nothing gives the existing record back as the same object. So the possible merges of a record no choice touches are equal after the choice.
- A record with no existing record gets the same empty list each time (`possibleMergesOfRecord`).
- A record merging into an existing record that records before it in merge order contribute to gets back the same record with their merge sequence applied while their entries are the same objects (`ContributionsMemo`). So its possible merges are equal to the ones before until one of those records' entries changes.

## Writing

The Writing machine waits on the server's write. Its state is the write it waits on. It has one side effect, `WriteResources`.

### Write

- **Takes**: the write: its resources, and the literal references of those it creates under a derived id, the records saved as new whose id any import of the same record derives.
- **Gives**: nothing when the server took every entry (`ResourcesWereWritten`). Otherwise a write failure (`WritingResourcesFailed`, with a `WriteFailure`): `NotSent` when the write never left for the server, `WouldReplaceStoredRecords` when it was not sent because the server holds a record under a literal reference it creates, `Refused` when the server answered with a `4xx` and wrote nothing, `Unanswered` when a `5xx` or no readable answer came back and the write may have landed. Any `2xx` answer but a `202 Accepted`, read or not, is the write landed, since a transaction lands whole; a `202` says only that the server will carry it out later, so it is `Unanswered`.
- **Folder**: `writing/`, the Writing machine's handler (`handleWriteResourcesSideEffect`), with `persistTransactionBundle`.
- **Rule**: the write is one FHIR transaction. Every entry lands, or none. A record saved as new is written with a PUT, which replaces what the server holds under its id, and that id was only free when Find on server read it. So the handler first reads the derived literals the write creates, in one batch, and sends nothing when the server holds a record under any. A record with no identifier is saved under an id minted for this import alone, which no other import writes under, so it is not read: what the server holds there is what an earlier write of this import put there, and writing it again replaces that with the same record. The read and the transaction are two requests: a record stored between them is still replaced (#2068).

Nothing has been sent while the handler reads, so a read that fails, dies or outlasts `READING_LITERALS_CREATED_TIME_LIMIT`, five minutes, is answered as `NotSent`. From the send on, a write whose handler fails is answered as `Unanswered`, and so is one that never runs. So is a transaction that outlasts `WRITING_RESOURCES_TIME_LIMIT`, ten minutes: the server may still commit a write given up on, so it is never `Refused`.

A write failure takes the import back to Reviewing, at the review it left (`ReviewMachine.resumeReviewing`). Nothing is resolved again. The page says why the write did not end in an import, until the next write.

## A read again

A settings change at Reviewing sets the settings of the file sets it names (one, or every file set of the format with Apply to all) (`SettingsChanged`). It starts a read again when a file set's settings are then not those it was read under; when every file set is back under the settings it was read under, a read again under way is dropped, with the last read again's failure. Try again (`ReadAgainAsked`), which the page offers while the settings shown are not applied, starts a read again too. The Planning machine runs a second time, beside the Review machine. The reviewer can go on choosing while it runs, but Import waits.

```mermaid
flowchart TB
    asked(["a setting changed, or Try again"])
    subgraph reviewingPhase ["Reviewing"]
        direction TB
        readAgain["<b>the Planning machine</b><br/>reads the changed file sets again,<br/>then plans the whole batch"]
        underReview["<b>the Review machine</b><br/>the review of the batch read again,<br/>with a new resolution memo,<br/>the reviewer's choices carried over onto its plan"]
        failedReadAgain["<b>the review as it was</b><br/>the import holds<br/>the last read again's failure"]
    end
    asked --> readAgain
    readAgain -- "hands on a planned batch" --> underReview
    readAgain -- "fails" --> failedReadAgain
```

- When a read again starts, the choices and edits not carried over and the last read again's failure are cleared.
- When the read again hands on its planned batch, the Review machine reviews it, with a new resolution memo, as its plan has a new differences memo. The reviewer's choices are carried over onto its plan by record key (`carryChoicesOver`). A choice made while the read again ran is carried over too.
- When the read again fails, the review stays as it was. The import holds the side effect that failed, and why.
- A later settings change overtakes a read again under way, and aborts it.

Carrying choices over has five rules:

- Only a reviewer's choice is carried over, never a suggestion. A reviewer's edit is not carried over: it was made over the record as read under the settings before. The key of each record edited is among the edits not carried over, and the page says how many there are.
- Don't add is carried over as it is, and so is Save as new, with three exceptions. A record the new plan asks a same-person question about: which people the files hold can change with their settings, so who is one person is asked afresh. A record read again with a match it lacked, whatever its grade: the reviewer chose Save as new with that server record never offered, and it may be the record itself, landed by a write that got no answer. A record only the reviewer's edit names a patient of (`onlyEditNamesPatient`): the edit is not carried over, so saving it as new would write it on no patient. Each such choice is not carried over, the entry has the new plan's suggestion, and its key is among the choices not carried over.
- A combination into an incoming record is not carried over: its content is in the terminal record's edit. Its key is among the choices not carried over, and where its records still match they are asked about again.
- A merge carried over goes into its server record as the new plan found it. Of its fields taken, it keeps only those that still differ. It is not carried over when another record would now be saved as new under that server record's id, as when the server no longer holds it.
- A choice whose record is no longer in the plan is not carried over. Its key is among the choices not carried over, and the page says how many there are. A setting that changes a record's key makes it another record.

A settings change at Writing sets the named file sets' settings for the review a failed write goes back to, and reads nothing again. At any other phase there is no file set to set, and it changes nothing.

Whether the plan shown was read under the requested settings is derived, never held (`SettingsStatus`, `settingsStatusOf`):

- `Applied`: it was.
- `ReadingAgain`: a read again is under way.
- `NotApplied`: some file sets' requested settings are not those they were read under. It names those file sets. It carries why the last read again failed (its `PlanningFailure`), when that one ran under the requested settings. The page says the settings were not applied, and why: the files could not be read again, took too long to read again on this device, could not be matched against the server, the server did not answer in time, or it found more records than the client can read from it; and offers Try again.

## The page

`importer-react` holds the import in a kitchen-sink `Machine` over `ImportMachine`. `useImportMachine` gives `{ state, actions }`.

- `state` is the import's state: its phase.
- `actions` deliver events (`ImportActions`). The import's own are `pickFiles`, `changeSettings`, `askToReadAgain` and `startOver`. The reviewer's are `makeChoice`, `resetChoices` and `pickExistingRecord`, which each deliver a choice change through `changeChoices`, plus `setRecordEdit` (`RecordEditSet`) and `askToWrite`, all delivered to the Review machine.
- Each side effect runs through `ImportMachine.handleSideEffect`, and its answer goes back in as an event. When the run itself is rejected, the side effect is answered as failed (`ImportMachine.failedAnswerTo`).
- An event that replaces or drops a read or a plan under way aborts it: starting over, new picks, and a read again or a settings change at Reviewing while a read again runs. Its apply gives `Machine.AbortRunning`, and the `Machine` interrupts every handler still running, which aborts the run's requests to the server. Nothing aborts at Writing, and a write's run is uninterruptible, so no abort stops one: it may land whatever the page shows. An answer that comes in anyway changes nothing, as the import no longer waits on it.
- The hook makes one machine for as long as the screen is mounted. The actions are one object while the authed runner and the query client stay the same.
- After a write, however it ended, the source-file list and the server records the page queried are invalidated.

`ImporterScreen` shows the phase:

- **Picking**: the import file picker (`ImportFilePicker`).
- **Planning**: the import file picker, its Continue busy, with Cancel import before it. Cancel import starts over with the files staged still there, and aborts the read or the plan under way, so a read that does not answer can be left. Continue is busy from its press until the plan page shows: it sends the batch only once it is painted busy, and the review starts in the apply that ends Planning, so the page shows Planning until the review is made.
- **Failed**: the import file picker, a notice above its files, worded by why (`readFailedMessage`): they could not be read, took too long to read on this device, could not be matched against the server, the server did not answer in time, or it found more records than the client can read from it, and Continue to send them again. A stored record the client cannot read is named, so it can be corrected on the server.
- **Reviewing**, **Writing** and **Done**: the review (`ReviewedPlan`), at one place, so it stays mounted from Reviewing to Done. At Reviewing and Writing it is the plan page (`ImportPlanPage`). At Done it is the totals written, with Import more files.

The plan page shows the review. Its summary reads the totals. Below the records decided automatically, a folded card holds the batch's decode diagnostics as text (`DecodeDiagnosticsText`), with a Copy button, for the files' owner to share with Wildflower's developers; it holds counts and no record contents. Its cards, rows and record sheet read each record's record review. Its write bar reads the write. `ReviewedPlan` takes the phase, which holds the review as `reviewing` at each of the three phases, so the page resolves nothing. At Writing it says no choices or edits not kept, whatever the Review machine's state holds.

Whether the write is in flight is the phase's too: `ReviewedPlan` provides it (`WriteInFlightContext`), and each control that waits for the write reads it (`useWriteInFlight`). It changes only between Reviewing and Writing, so a choice renders nothing again by it.

After a choice, a row or a card renders again only when what it shows changes:

- A row is a value of what it shows (`AutomaticChoiceRecordRows.Row`). A record review, which a card takes, is a value too, and so is a possible merge.
- Rows and cards compare their props by value (`propsAreEffectTsEqual`).
- A record the choice leaves alone resolves to the same objects. So its row is equal, and it is left alone.
- A record whose possible merges are new on every review has a row or card that renders again on every choice.

A choice that lands many records' references elsewhere resolves each of them again (`ReviewMachine.referrersRetargetedBy`, `ReferenceTarget.landsElsewhere`): seconds at 10,000 records, on the main thread. Before delivering a choice change, the page counts them, and from 300 (`MANY_REFERRERS_RETARGETED`) it shows that it is updating their references, waits for that to be painted, and only then delivers the change. A choice that leaves every record where it lands, such as a merge into the same existing record taking other fields, is delivered at once.

A list of rows or cards holds which of its records the existing-record picker is open for (`useExistingRecordPicking`). So a row and a card take neither the picker nor the plan.

A row's detail shows each reference by the title of the record it names. Several incoming records can merge into one server record. A reference that lands there is titled by the first of them in plan order.

The [importer-react AGENTS.md](../importer-react/AGENTS.md#module-layout) lists each case.

## With no reviewer

`importWithSuggestions` runs every step but Write, with no machine and no waits. It reads a batch, plans it, takes every suggestion, and resolves the plan at the clock's instant. It gives back the batch as read, the plan's resolution and the resources of one transaction, and sends nothing. `importFileSetRecordsWithSuggestions` does the same for file-set records placed already. Both fail, naming the records, when a record has server matches and none is certain (`MatchNotCertain`), or may be one person with others of the import (`MatchesIncomingRecords`) and nobody says (`UndecidedRecords`). So with no reviewer a record merges only into its one certain match, and records are combined only as the caller says (`AnswerSamePersonQuestion`): `asTickedAtFirst` combines those ticked at first as new, with what the reviewer would be shown, and leaves a question unanswered when the server may hold one of them by name, since saving them as new would say it holds none of them. A record suggested not to be added (`NamesNoPatient`) writes nothing, so neither fails for it: the resolution lists it as `DontAdd`, and it is not among the resources.

## Where the code lives

`importer-core/src/` is grouped by the machine that runs each file. Each folder below but `merging/` is one sub-path of the package, through its `index.ts`. The folders are in an order, and a file imports only folders before its own:

1. `formats/`: which formats exist, and each format's settings type.
2. `domain/`: the values two or more machines know.
3. `merging/`: the walk in merge order: what accumulates into each existing record.
4. `planning/`, `review/` and `writing/`: one machine each, and the steps it runs.
5. `import-machine/` and `import-with-suggestions/`: the import, and the import with no reviewer.

Folders at one place in the order never import each other, so no machine imports another.

A folder's sub-folders are in an order too:

- `domain/`: `records/`, `batch/`, `candidates/`, `differences/`, `plan/`.
- `planning/`, as the pipeline runs: `read-files/`, then `plan-batch/find-on-server/`, then `plan-batch/`.
- `review/`: `resolve/`.

`folder-order.test.ts` holds the folders to that order. The [importer-core AGENTS.md](../importer-core/AGENTS.md#shape) states the rules in full.

The contract a format implements, and the placing of one file set, are in `importer-fundamentals`. The page is in `importer-react`. The `Machine` the machines are built on is in kitchen-sink.

## Known gaps

- **Minted ids are drawn again on every read.** A read again of its file set gives a resource with no key identifier a new provisional id.
- **A reference by a number several people kept separate share, in a file that holds none of them, stays as written.** Nobody is asked which of them it means, but the question can say which records those are (`SamePersonQuestion.referrersLeftUnlinkedOf`).
- **The server is read at Find on server and not checked again at Write.** A server that changes during the review is not noticed.

## Further Reading

- [Adding a File-Format Importer How-To](./Adding%20a%20File-Format%20Importer%20How-To.md): the steps a new format takes, and the contract Decode and Place run.
- [slices/importer AGENTS.md](../AGENTS.md): the slice's packages and vocabulary.
- [importer-core AGENTS.md](../importer-core/AGENTS.md): each folder, machine and step, file by file.
- [importer-fundamentals AGENTS.md](../importer-fundamentals/AGENTS.md): the contract a format implements, and the placing of one file set.
- [importer-react AGENTS.md](../importer-react/AGENTS.md): the page, `useImportMachine` and its actions.
