# Merging Incoming People Sketch

A model sketch for #1470, with #1567 and #1614 answered where they meet it. Nothing here is built, the code does not compile, and the first PR that builds it deletes this file. Changes are at their real paths, marked `SKETCH`.

## The model

A merge puts one incoming record into a record that has an id. Today that is always a server record. **A record this import saves as new also has its id decided before anything is written** (`PlanEntry.idIfSavedAsNew`), so its resource under that id is the same shape (`FhirResourceWithId`), and the merge that exists today can go into it.

So there is one new choice, `RecordChoice.MergeIntoIncomingRecord { into, fieldsTaken }`, and no new layer. Merge sequences, differences, fields taken, identifiers added and the merge-order walk do the rest.

| Asked for | What does it |
| --- | --- |
| One resource from both records | `MergeSequence`: the new record with its contributions applied |
| Which fields to take, gaps ticked | `Difference`s and `fieldsTaken` |
| Every identifier kept | `IdentifierUnion`, as in any merge |
| Which records go into one | `MergeSequencesByExistingRecord`, keyed by `Type/id` |
| References to either land on one | The merged record's target in `landReferences` is the other's |
| Who might be the same person | The server matcher's grade, asked of the import's own people too |

## Rules

- **A server record comes first.** A record with an identity match on the server is never merged into an incoming one. When A goes into server record C, a record B like A is offered C, by today's merge into an existing record.
- **A merge into an incoming record is in force only while that record is saved as new.** If A becomes server record C, is not added, or is itself merged elsewhere, B is disconnected: undecided, listed as open, and Import waits. This is read from the plan (`ImportPlan.recordMergedIntoOf`), not stored, so putting A back as new puts B's merge back.
- **A merge goes into a record saved as new, so there are no chains.** When B is in A, a third record C is offered A, not B. If A then changes, B and C each ask again.
- **An edit of A leaves B merged.** It removes an edit of B, which started from A as it was.

## Who is asked about whom

A person is compared with the people already passed in the merge-order walk, and with every person that has an identity match on the server, wherever they are in the import. Each pair is graded both ways round and the better grade kept: "Dr. Smith" matches "Dr. Jonathan Smith", but asked the other way it does not. Only Patients and Practitioners have a name rule.

| Two people of one import | Grade | Suggested |
| --- | --- | --- |
| Share an identifier | identity match | Merged automatically |
| Same name, same birth date | `probable` | Asked, merge pre-selected |
| Same name, a birth date missing | `possible` | Asked, nothing pre-selected |
| Same surname and birth date, different given name | `possible`, as today | Asked, nothing pre-selected |
| Same given name and birth date, different surname | `possible`, as today | Asked, nothing pre-selected |
| Same name, different birth dates | none | Left alone |
| "DR S BHATT" and "BHATT DR. SUNITA" | `possible`, as today | Asked, nothing pre-selected |

Phone numbers and addresses are not counted. A look-alike is asked about whether or not anything references it (#1614).

The record that comes first is the one the others are offered.

## Picking when some records are already linked

**Linked records are one option.** A card and the picker list a person once, as the record saved as new, with every file it now comes from. A record already merged into it is not an option of its own.

| Where | What it shows |
| --- | --- |
| Card option | Kicker "Imported · `lifelabs.pdf` and `rexall.har` · possible match", label "Merge into this imported record" |
| Picker | A group "Other imported records" after "Similar records", before "Other existing records" |
| Search | Finds the option by any linked record's name, birth date or identifier, so searching for the one already merged finds where it went |
| Differences | Measured against the person with the linked records' fields taken, so a gap another record already fills is not offered again (`PossibleMerge.existingWithContributionsApplied`) |

**The record others went into says so.** Its card and sheet list "Merged into this record": each record's name and file, a link to its card or row.

**Changing that record.** Its choice changes at once, with no dialog. Each record that was merged into it:

- stays where it is on the page and reads "Select…", so nothing moves under the reviewer's hand;
- is offered where the other went first: when A became server record C, C is the first option, marked "Tyra Ashford from `lifelabs.pdf` was merged into this". Nothing is pre-selected;
- is named on the changed record: "1 record that was merged into this one needs a decision", a link to it.

Import waits. The write bar's "1 record needs a decision" button goes to the first undecided card. A record picked by hand can be a row under Decided automatically, so the button has to reach rows too, opening their section when it is folded.

**No control to swap which is kept.** The record merged into decides only whose fields stand unless ticked. Ticking a field in the differences does the same, one field at a time.

## What has to change

Six places assume that the record merged into is on the server:

1. `Contribution.fromMerge` reads it off the choice. It is handed it, and `ContributionsMemo` keys by it too.
2. A new record has two forms: as reviewed, and with its references resolved. In Resolve, B contributes to A's resolved one, so A lands first.
3. `Create` ignores what is written for a merge sequence. It writes the record with its contributions applied. Without this, `ImportWrite` throws on two resources under one id.
4. An implied record is written only when a kept record names it. A kept record that merges into it counts too.
5. A merged record would be counted as an update of a server record. It has an outcome of its own, `MergedIntoNewRecord`.
6. Edits, and the check for references that move, look at one entry. They look at the record merged into as well.

"Existing" means on the server, so the shared mechanism's names change to "the record merged into" (`into`). That is about ten names, in a rename PR of its own. `ExistingRecord`, `MergeIntoExistingRecord` and `LinkToExisting` stay.

**The cost.** Server records never change during a review, and the memos of #1566 rely on that. A new record can be edited, so each memo that reads one needs it in its key. A missed key gives an old answer, not a compile error. Those keys get a property test: a plan resolved through its memo equals the same plan resolved afresh, over imports with these merges.

## PRs

1. The rename. No behaviour changes.
2. The choice, through Resolve, with no suggestion and no screen.
3. The option on the page, picked by hand, and what a change to the record merged into shows.
4. Suggestions among the import's people, with #1567's grade and shared identifiers.
5. The same rules for people on the server: #1614, `possible` matches asked, and finding a Patient with no birth date.

## Open questions

1. When A is put back as new, does B's merge come back, or does B still wait for a choice?
2. The first record is the one kept, so its name is the one written unless another is ticked. Should the record that says more come first instead?
