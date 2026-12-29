# Merging Imported Records Sketch

A model sketch for the first half of #1470, to replace the model built on #1872. Nothing here is built, the code does not compile, and the PR that builds it deletes this file. Changes are at their real paths, marked `SKETCH`.

## The model

**Two imported records merged together are one record, as two files' copies of one record already are.** One of them prevails. Nothing is written for the other: a reference to it lands where a reference to the prevailing one lands, and its identifiers are added wherever the prevailing one's go. That is what Group does when one record arrives in several files (`IncomingRecord`): one copy prevails, and the others give their identifiers and nothing else.

Two rules follow, and there are no others.

1. **A merge into an imported record merges identity only.** It takes no field. The prevailing record's content is its own, and it changes only when the reviewer edits it.
2. **A merged record goes wherever the prevailing one goes.**

   | The prevailing record is | The merged record |
   | --- | --- |
   | Saved as new | Is merged into it: one record is written, with the identifiers of both |
   | Merged into a server record | Goes into that server record too, adding its identifiers and taking no field |
   | Not added | Is not added |
   | Not decided | Is not decided, and its card links to the prevailing one |

A record merged into one that is itself merged follows the chain to its end. The page offers only records at the end of a chain, so a person is one option, and no chain can come back on itself.

## Names

| Name | What it is | What it is not |
| --- | --- | --- |
| `RecordChoice.MergeIntoIncomingRecord { recordMergedInto }` | The choice that says this record is the same thing as the imported record under that key | A merge that takes fields. It holds no `fieldsTaken` |
| The record that **prevails** (`ImportPlan.prevailingEntryOf`) | The record at the end of a chain of such merges: its content, its id and its choice stand for all of them. Group's word for the copy of a record that stands for the others | The record a choice names, which may be merged on into another. Nor "canonical", which the importer uses for one object standing for equal ones (`canonicalTargetOf`), or "kept", which Resolve uses for records not left out |
| `ImportPlan.entriesMergedInto` | Every record a prevailing record stands for | Stored. It is read from the choices |
| `mergeIncomingRecords` | One choice and at most one edit, made together | A new kind of plan change |
| `Outcome.MergedIntoNewRecord` | How the plan counts a record merged into one saved as new | Used when the prevailing record goes into a server record: the merged one is then `Update` or `LinkToExisting` |

## On the page

The page calls the prevailing record the kept one.

- Picking an imported record for a record to merge into opens a dialog with the two side by side: **which one is kept?** The one that comes first in the import is selected.
- In the dialog the kept record's JSON can be edited in place, with the other shown beside it to move things over from. Confirming makes the merge and the edit together (`IncomingRecordsMerged`).
- The kept record's card lists the records merged into it. A merged record's card names the kept one and says where it goes. The same dialog opens from either to change which is kept.
- Undoing a merge is a choice like any other on the merged record: save it as new, don't add it, or pick another record.

## What does not change

- `ImportPlan.choose`, `reset` and `setEdit`, and which edits a choice removes. A merge into an imported record brings no content, so it moves the start of no other record's edit.
- Contributions, merge sequences, the contributions memo and the walk in merge order. They stay about existing records, and so do their names.
- Possible merges and differences. An imported record to merge into has no differences to show.

A merged record's fate is read through another entry in three places: its reference target, what its choice makes of it once landed, and the identifiers a new record gains. Two resolution memo tables take a second entry in their key for it.

## What it gives up

- **No ticking of the other record's fields.** The ticket promises it. What the reviewer wants from the merged record they move by hand, in the dialog or later in the kept record's editor.
- **What is moved by hand is an edit.** It stays if the merge is undone, and a read again drops it, as it drops every edit.
- **The reviewer is not asked again about merged records when the kept one's choice changes.** They go where it goes. In #1872 they became undecided.
- **Nothing else of a merged record is written:** not its fields, and not what its own references name. An implied record only it named is left out.

## Kept from #1872

The picker listing imported records beside server records, one option per person naming every file they come from; the cards' lists of merged records; the rule that a record with an identity match on the server that may be its own is never merged into an imported one; the rules for a read again; the generated-import checks that no two resources share an id and nothing written names a record that is not; the tests and goldens that still apply.

## What follows

Suggesting these merges (the second half of #1470) is sketched again on this model: a prevailing record ahead is matched as if the server held it, carrying the identifiers of the records merged into it so far.

## To decide

1. **Is editing by hand in the dialog enough to move content over,** in place of ticking fields?
2. **The names above,** "prevails" first: it is Group's word, used here one level up.
