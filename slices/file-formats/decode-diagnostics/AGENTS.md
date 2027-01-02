# AGENTS.md — slices/file-formats/decode-diagnostics

The vocabulary for **decode diagnostics**: questions about the files a decode
was given, answered with counts. The decodes were written against anonymized
and synthetic samples, so each depends on things no file format promises. A
decode diagnostic question asks one such thing of the files a person picks, so the files'
owner can share the answers without sharing the files.

## Shape

- `src/decode-diagnostic-question.ts` — **`DecodeDiagnosticQuestion`**: `Type` (what is
  asked, what the answer tells, and the `Expectation` if any),
  `Answerable<Read>` (a question with how to answer it from what its format
  hands it), `Answered` (a question with its answer) and `Answer` (how many
  fall under each word, every count above zero, so an answer with no counts
  means nothing was looked at). `make` states a question, `answerable` gives
  it its `answerOf` and `ask` asks it of what its format hands it, giving
  the question with its answer. `countYesOrNo(things, isYes)`
  counts things under `yes` and `no`, `yes` first; `countByWord(things,
  wordOf)` counts them under the words `wordOf` gives, in the order each
  first appears. `sumById(answered)` gives each question once, by `id`, its
  answers from several file sets summed, and `sumOfAnswers` adds two answers. `unexpectedCountsOf` is the counts of an
  answer under words its question did not expect, and `hasUnexpectedAnswer` says an
  answer counts something under a word its question did not expect.
- `src/copied-name.ts` — **`CopiedName`**: the bound on a word copied
  from a file into an answer. `statusWordOf(word)` is a status or flag word
  when an answer may show it, else `other`; `fieldPathWordOf(steps)` is a
  field path, its keys joined and each array marked `[]` and each map `{}`,
  when an answer may show every key and the path, else `other`. The shapes
  and lengths are in `copied-name.ts`.
- `src/unread-fields.ts` — the one generic question's answer:
  **`unreadFieldsOf(schema, json)`**, the fields of a parsed JSON body that a
  schema does not read, each counted under its path (`dispenses[].din`) once
  per object holding it, or the body once under `every field read`. Effect
  finds them: a decode with
  `onExcessProperty: 'error'` reports each, and this counts the report. A
  union's value is taken as read by a member that names all its fields, else
  by the first that fails on unread fields alone. It names nothing under an
  unread field and no key of a map. A `Schema.declare` that wraps a schema
  must hand the parse options on (as `OrNullAsOptional` does), or the fields
  under it are taken as read. So are those under a schema that catches its
  own failure.
  Each path may start with given steps (`['Patient']` for
  `Patient.name[].x`).

## Layering

`effect` and `kitchen-sink` (`groupInOrder`). It knows nothing of FHIR,
HTTP or the import plan, and sits below both: `importer-fundamentals`
writes the content questions and a file set's answers in it, and
`importer-core` sums them into the batch's decode diagnostics. A format
binding states its own questions in its package (`dicom-importer-core`'s
`DicomDecodeDiagnostics`). `http-extraction-fundamentals` carries an HTTP source's
questions (a response kind's `bodyQuestions`, a source's `questions`),
`fhir-r4-source` states the FHIR server's, `rexall-be-well-source` Rexall's, and `har-importer-core` the archive's
and answers them all.

## An answer holds no value from a file

The decode diagnostics ship in the app and may be seen by anyone, so an
answer says as little about a file as it can: counts under words. Most
words are written in code: a question's own (`yes`, `date alone`) or an
element path a schema names. A word copied from a file, a status or flag
word or the key of an unread field, goes through `CopiedName`, which counts
under `other` a date, an id, a number, a URL, an address, a sentence, a
full name of two or more words, and anything not in ASCII letters.

It cannot tell a one-word personal name from a status word. So a question
copies a word only from a field whose values are the portal's or lab's own
vocabulary, and a key only from an object a schema reads as a struct.

One question goes past that, by the maintainer's choice:
`shoppers/fields-not-read` names the fields at the top of a body its kind
could not read, which no schema calls a struct. It is how a shape a portal
has changed to is learned. It shows only keys that start in lower case.

## An expectation is for what is believed true

Something a decode is known to get wrong, such as dating a refilled
prescription by its latest fill, is asked with no expectation and counts how
often. With one, its answer would be unexpected on every import, and its note
would tell a reviewer nothing about their files.
