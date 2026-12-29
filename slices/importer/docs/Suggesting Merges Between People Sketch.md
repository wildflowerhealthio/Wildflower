# Suggesting Merges Between People Sketch

A model sketch for the second half of #1470, with #1567 and #1614 answered where they meet it. It replaces the code on #1873. Nothing here is built, the code does not compile, and the PR that builds it deletes this file. Changes are at their real paths, marked `SKETCH`.

## The model

**A record this import saves as new is matched as if the server already held it.** Two files imported together are then suggested what importing them one after the other would suggest.

Such a record already has an id and a resource under it (`ContributionsMemo.newRecordOf`), which is all the matcher asks of a stored one. Suggest already takes the people in merge order, and already knows what has gone into each record by a person's turn. So nothing new is modelled:

| Asked for | What does it today |
| --- | --- |
| Another person of the import, as a match | `ResourceMatch.Type`: a resource under an id, and its `MatchBasis` |
| Which people to compare with | The records ahead, each with what has gone into it applied (`MergeSequencesByRecordMergedInto.applyTo`) |
| How alike two are | `gradeCandidates`, the matcher's own rules |
| Two born on different days | `EvidenceOfDifferentEntities.BornOnDifferentDays` |
| Several who answer to one identifier | `ResourceMatch.onlyCertainMatchAmong`: with several certain matches, none is taken |
| Merged unasked, or asked | `MatchCertain` and `MatchNotCertain` |
| The merge itself | `RecordChoice.MergeIntoIncomingRecord` |

There is one new function, `matchesAheadOf`, one lookup to tell a record of the import from a server record, one new field on `MatchBasis.ByIdentifier`, and no new type.

## What is suggested

| A person, and one ahead of them | Suggested |
| --- | --- |
| Share an identifier, with a name in common or none stated | Merged, decided automatically |
| Share an identifier, no name in common | Asked |
| Share an identifier, whole birth dates differ | Asked |
| Share an identifier with two who are not one person | Asked |
| Share an identifier, and the later one has a server record of its own | Asked, so the earlier one is not saved as new unnoticed |
| Share an identifier that only another imported record brings to a server record | Asked, with that server record offered |
| Names agree, birth dates are the same or one is missing | Asked |
| Whole birth dates differ, or only a phone or address is shared | Left alone |

A name match is never selected (#2082).

## Decided

- **A record tied to a server record only through another imported one is asked about.** This is the one place where importing together differs from importing in turn: in turn, the server record would carry the identifier by then.
- **A partial birth date is kept as written, and matching reads it as none** (`Patient.wholeBirthDateOf`). Today such a date does not decode, so the function is the birth date when there is one. #2072 changes that one line, after the epic is on `main`.
- **With no whole birth date, a match by name alone is offered and never selected.** An identifier keeps its own certainty.
- **Two people who share an identifier and have no name in common are asked about,** on the server and in the import: Ann Lee and Zoe Lee, on one card. The epic merges them unasked today. For Patients a name in common is the family name and the given names of one, all of them among the other's, either way round. For doctors any agreement is one, since they are often printed by initial or surname. Someone who states no name is not asked about for it.
- **They are asked about on every import until the record holds a name in common.** Nothing records that the reviewer said yes, and a person whose only number is the shared one looks the same before and after. A merge that also added the name to the record's list would settle it (#1644).

## To decide

**Is the trade under "What it gives up" right?** In return for it, no new type is needed.

## What it gives up

- **File order can change who is asked about, not only how many questions there are.** Of two people who conflict, the one that comes later is asked, as when importing in turn.
- **Two people born on different days who both match one stored Patient with no birth date:** the second is asked about, since the first has filled in the date by then. The second's results are not, when they match that Patient's results by number. That belongs with the open question of whether results follow their Patient, which is a PR of its own.

**Not reached by any of this: two files whose Patients have the same key identifier.** Group makes them one record before anything is matched. If Ann's and Zoe's files both know them by the card alone, the import holds one Patient, Zoe, and says nothing of Ann. That is so on the epic today, and #1852 is the ticket for it.

## Kept from #1873

Its tests and goldens, adjusted to the table above, and the landing of a reference by an identifier several records carry, once they all go into one record. One test is new: for generated imports, planning two files together suggests what planning the second after writing the first does, but for the case under Decided.
