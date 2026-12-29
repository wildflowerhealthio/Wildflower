# Suggesting Merges Between People Sketch

A model sketch for the second half of #1470, with #1567 and #1614 answered where they meet it. It replaces the code on #1873, whose rules and tests are kept. Nothing here is built, the code does not compile, and the PR that builds it deletes this file. Changes are at their real paths, marked `SKETCH`.

## Decided

1. **A record tied to a server record only through another imported one is asked about,** with that server record offered. Say the pharmacy's Tyra and the lab's Tyra share a health card, and only the lab's Tyra is on the server. If the reviewer then saves the lab's Tyra as new, nothing is left behind on the server record by mistake.
2. **A partial birth date (`1980`, `1980-05`) is kept in the data as written, and matching reads it as none.** It neither confirms nor rules out, even beside one of another year.
3. **With no whole birth date, a match by name alone is offered and never selected.** An identifier keeps its own certainty: someone with no birth date who shares an identifier and a name still merges unasked.

## The model

Today Grade answers "is this server record the same person?" once, and Suggest reads only the grade. The same is now asked of the import's own people, in the same step, and answered with the same `MatchBasis`. Suggest gains one rule.

| New name | What it is | What it is not |
| --- | --- | --- |
| `IncomingMatch` | Another person of the import matched to this one, and on what basis | A choice. It says nothing of where either one goes |
| `IdentifierGroup` | The people of the import, and the server records matched to them by identifier, joined by the identifiers they share | People alike by name. A name never joins a group |
| `EvidenceOfDifferentEntities.UnderDifferentNames` | Two people who share an identifier and have no name in common | A reason to leave them apart. They are asked about |
| `Suggestion.SameAsIncomingRecord` | The reason a record is merged into another incoming one unasked | The reason for a merge the reviewer picks |

## One rule for a group

**A group with evidence of two people in it is asked about, every member of it. A group with none is one person.**

The evidence is looked for between any two members, server records included, so the order files are picked in never changes who is asked about. Three cases that were separate rules, or faults, are this one:

- Two people of one import share a card and were born on different days.
- Two people of one import were born on different days, and both match one stored Patient who states no birth date. Each looks right alone. This is the case moved here from #1870.
- A shares a card with B, and B shares another with C, but A and C have no name in common.

**A name counts as evidence only while the group brings an identifier its server record lacks.** So two people the reviewer has merged are not asked about on every later import.

## What is suggested

| Two people of one import | Grade | Suggested |
| --- | --- | --- |
| Share an identifier and a name | `certain` | Merged, decided automatically |
| Share an identifier, and one is on the server and the other is not | `certain` | Asked |
| Share an identifier, no name in common | `possible` | Asked |
| Share an identifier, two whole birth dates differ | `possible` | Asked |
| Same name and birth date, or a doctor's full name | `probable` | Asked |
| Same name, a birth date missing or partial | `possible` | Asked |
| Same birth date, and only the family name or only a given name agrees | `possible` | Asked |
| A doctor by initial or by surname alone | `possible` | Asked |
| Two whole birth dates differ, or only a phone or address is shared | none | Left alone |

Nothing is selected for any row that is asked (#2082).

- **The first record in the import is the one kept**, so a pair is asked about once, on the later one.
- **A name in common**, for two who share an identifier: for Patients, the family name and the given names, since twins can share an initial. For doctors, any agreement.
- **Graded both ways round, the better one kept.** "Dr. Smith" matches "Dr. Jonathan Smith", but not the other way.
- **References follow.** A reference by an identifier several records carry names none of them today. It lands once they all go into one record. This is kept from #1873 as it is.

## Whole birth dates

Matching reads a birth date through one function, `Patient.wholeBirthDateOf`, and nothing else. So this does not wait for #2072, and #2072 changes one line of it.

| | Today | With #2072 |
| --- | --- | --- |
| `birthDate: "1980"` | Does not decode | Decodes, kept as written |
| `wholeBirthDateOf` | The birth date, when there is one | The birth date, when its precision is a day |
| A file's Patient with one | Not imported. The import says it could not be parsed, and the Patient's results are read without them | Imported, and matched by name with nothing selected |
| A server Patient with one, once it is found | Stops the whole import: "The server holds a record this app cannot read" | Read like any other |

The two rows under "Today" were checked by running them, for a FHIR server's HAR archive.

## What stays true

- **The pairs asked about never depend on file order. How many questions they make can.** If "Tyra Ann" matches both Tyra and Ann, who do not match each other, that is two questions when she comes last and one each when she comes first.
- Two people of one name in one Shoppers account are asked about like any others. The portal lists them as two, which is not enough to say they are.
- A result keeps its own tie to a server record when its Patient is saved as new. That is its own question and its own PR.
- #2083 would leave LifeLabs and DICOM patients with no identifier when the file prints none. They then join no group and are matched by name, by these rules.

## Found in the old #1873

| Finding | Here |
| --- | --- |
| 1. Someone stays in a server record after their only tie to it is removed | Gone: the reviewer is asked |
| 2. A shared identifier can go unmentioned, by file order | Gone: evidence belongs to the group |
| 5. The number of questions can differ by file order | Stays, as above |
