# Source Identity Explanation

Why an imported resource is not stored under the id its source gave it, what
replaces that id, and how an import decides which of the records already on
the server each record its sources name is. The derivation
(`fhir-r4/identity`) is `fhir-r4`'s; detaching a FHIR server's record
(`ServerRecord.withServerIdsAsKeys`) is `fhir-r4-source`'s; giving each
record of a file set its provisional id and adding its implied records is
`importer-fundamentals`'; the import plan is `importer-core`'s, stated here as
a model.

## Why a source's id is not the store's id

The FHIR server is keyed by resource id: every write is a
`PUT /{Type}/{id}` (one per resource from `upsertResource`, or one per
entry of `persistBatchBundle`'s batch Bundle), so the id _is_ the upsert key.
Writing the id a source uses would make that key mean whatever each source means
by it:

- Two servers that both number their first patient `1` clobber each other.
- Rexall's carebook dialect gives a `MedicationRequest` and its
  `MedicationDispense` the **same** id, so anything keying on id alone collapses
  the pair.
- A source id is not required to be a legal FHIR id. `web-trace`'s session label
  is an arbitrary string, and one carrying a space yields an id no conformant
  server accepts.
- The source's own id has nowhere structured to live, so "what does the server
  call this?" is unanswerable.
- Cross-resource references resolve only where a source happens to agree with
  itself: an `Observation.subject` of `Patient/abc` lands because the Patient
  response kind also writes `abc`.

## The derivation

Every imported resource with a key is stored under a **derived local id**:

```text
localResourceId(system, resourceType, sourceId) → "wf-<32 lowercase hex>"
```

It lives in `fhir-r4/identity` and is two 64-bit FNV-1a lanes over the three
components, concatenated. The lane itself is `kitchen-sink`'s `fnv1a64` — the
standard algorithm, pinned in `fnv1a.test.ts` against the published FNV test
vectors, so "it is the standard implementation" is a checked fact rather than a
claim. What stays in `fhir-r4/identity` is what is _not_ standard FNV: the second
lane's displaced offset basis, the 128-bit concatenation, and the `wf-`
rendering.

Properties that matter:

- **Synchronous.** Placing, and a review title computed from a key, stay
  runnable with `Effect.runSync`; Web Crypto's digest is async and would force
  every decode path to be async too.
- **Non-cryptographic is fine.** Nothing here defends against an adversary
  choosing colliding ids; the derivation only has to be stable and
  collision-resistant against ordinary source ids.
- **Always a legal FHIR id.** `wf-` plus 32 hex is 35 characters of
  `[A-Za-z0-9\-.]`, whatever went in.
- **The resource type is an input**, which is what separates Rexall's
  request/dispense pair.
- **The system is an input**, which is what keeps two servers apart.

The `wf-` prefix is fixed rather than per-source. Source attribution lives in the
identifier, not in the id.

### The components are length-prefixed, not delimiter-joined

`joinIdComponents` renders the three components as `${length}:${value}`
concatenated — `1:a7:Patient3:abc` — rather than joining them on a separator.

A separator is only unambiguous if no component can contain it, which is a
precondition on every caller rather than a property of the function: with a
`\n` join, `('a', 'b\nc', 'x')` and `('a\nb', 'c', 'x')` would both spell
`a\nb\nc\nx` and collide outright. Nothing on a production path reaches such a
pair — the system is a regex-validated root URL plus a type or a minted constant, and
`resourceType` is a union literal or an R4 resource type — but
the function whose job is to make ids unambiguous should not depend on its
callers to be.

`joinIdComponents` is exported because a caller that has to fold more than one
value into a single `originalId` must fold it the same way rather than inventing
a separator. `web-trace`'s `(sessionId, requestId)` pair is one such caller;
nesting is safe, since a joined component is delimited by its own length prefix.

**The function is persisted wire format.** Its output is the primary key a
resource is stored under, so changing the prime, either offset basis, the
component encoding, the field order, or the prefix orphans everything already
stored. `local-resource-id.test.ts` pins exact outputs so that change fails
loudly.

## Detached resources

A decoder hands Place **detached resources**: FHIR resources as
they stand outside any server (each a `fhir-r4` `FhirResourceWithoutId`).

- **`id` is `null`.** FHIR's logical id only means something within the
  server that assigned it, so a record read out of a source carries none.
- **Its own identifier comes first.** A record is named by
  `(identifier[0].system, resourceType, identifier[0].value)`, its **first
  identifier**: the system is FHIR's `Identifier.system`, the namespace the
  value is unique in, an absolute URI. A record with no identifier, an
  unqualified first one (no `system` or no `value`), or no `identifier`
  element at all (`Binary`, `Provenance`) has no first identifier.
- **Every reference to another decoded record is a logical reference**:
  `{ reference: null, type: '<TargetType>', identifier: { system, value } }`,
  the target named by an identifier it carries, most often its first.
- **Except a record of a type that cannot hold identifiers (`Binary`,
  `Provenance`), which has no identifier to be named by.** A FHIR server's
  record of such a type is named by the server's absolute URL for it,
  `<baseUrl>/<Type>/<id>`: its decoder gives its record that URL as its
  source URL (`DecodedRecord.sourceUrl`), and a reference or an
  `Attachment.url` naming it is that URL, as a FHIR transaction bundle names
  an entry with no identifier by its `fullUrl`.

`importer-fundamentals`' `DecodedResource.firstIdentifierOf` reads it.
Which record of its source a record is, its **source record id**, is stated
beside it by its decoder (`importer-fundamentals`' `DecodedRecord`'s
`sourceRecordId`), never read off its identifiers: a detached server or
pharmacy record's is its first identifier, a LifeLabs report's its `Lab No`; a number or a
name that says who a person is (a health card number, a DICOM Patient ID whose
issuer is not named by a URI, a printed name and birth date) is never one.

## Writing a record detached

A decoder that builds its records itself (a portal's synthesis, a file
format's) writes them detached directly, keyed in its own system:
the key, a `system` and a `value`
(`IdentifierAndReference.QualifiedIdentifierEncoded`), is a record's
`identifier[0]`, `LogicalReference.makeEncodedReference(Type, key)` a
reference to another record it decodes, and decoding with `withForbiddenId(schema)` gives the
wire as a resource with no `id`, failing one that carries one. Shoppers keys each type in the
portal's own namespace for it (`patient-id`, `prescription-id`,
`dispense-id`); Rexall's profile keys its Patient by the profile `uid` in
carebook's Patient system, `<REXALL_STU3_BASE_URL>/Patient`, the key
carebook's searchset names it by. LifeLabs keys each record by a real
identifier in a specific system, never a digest (`LifeLabsIdentifierSystem`):
the Patient by its health card number in the
province's health card system the import's settings name (`fhir-ca-infoway`'s
`HealthCardIdentifier.FromPrinted`, spaces and hyphens stripped: Ontario's ten
digits less its version code, British Columbia's ten-digit PHN, any other
province's number in a Wildflower-minted system); a Patient printing no health
card number carries no identifier, and its reports and results name it by its
file-set-scoped key; the `DiagnosticReport` by its
`Lab No` (a page printing none is skipped, and of two reports printing one
only the latest is kept); each result row and each provider in a
Wildflower-minted system over the printed facts. Where a record has no
printed identifier but must be referenced, the system is a fictitious
Wildflower one with a readable value. DICOM keys each record by the
identifier its file carries (`DicomIdentifierSystem`): the Patient by its
Patient ID and the ServiceRequest by its Accession Number, each under the URI
its issuer's Universal Entity ID names (as IHE ITI TF-2 Appendix Z maps an
assigning authority) or, since Wildflower keeps no identifier-domain
registry, a Wildflower-minted system for an issuer naming no URI, and the ImagingStudy by its Study Instance UID in
`urn:dicom:uid`. A Patient the files state no Patient ID for has no
identifier, whatever name and birth date they state, and the study's records
name it by its file-set-scoped key.

## Detaching a server's record

Only a record that really was a FHIR server's, with that server's ids and
literal references, is detached, with
`fhir-r4-source`'s `ServerRecord.withServerIdsAsKeys(baseUrl)`: the server's id becomes the key
identifier in `<baseUrl>/<Type>` (`https://example.com/fhir/Patient`), since a
FHIR server's ids are unique per type, and references to the server's own
records become logical. The server may also spell a reference to its own
record absolutely, `<baseUrl>/Type/id`, which reads as the relative
`Type/id`. Carebook is such a server, rooted at its STU3 base
`REXALL_STU3_BASE_URL`. `withServerIdsAsKeys(baseUrl)` turns one resource into a
detached one of the same type:

1. **Drops the `id`.**
2. **Keys it by that id.** When the `id` was set and the type has an
   `identifier` element, `{ system: <baseUrl>/<Type>, value: id }` is
   prepended as `identifier[0]`. Every identifier the source already wrote is
   kept behind it. There is deliberately no "already keyed?" guard: a source
   that publishes its own ids as identifiers in the same system yields a
   benign duplicate.
   A `Binary`, a `Provenance`, and a record with no `id`, keep only what
   they had, so they have no first identifier unless the source wrote one.
3. **Turns each literal reference logical**, at any depth
   ([the reference walk](#the-reference-walk), below), except one to a type
   that cannot hold identifiers (`Binary/<id>`, `Provenance/<id>`), which
   becomes the server's absolute URL for the record.
4. **Makes each `Attachment.url` naming such a record (a `Binary/<id>`)
   absolute**, the same URL, at any depth.

### The detach reference rule

A reference's target is named in the system of **its own type**, not the
referring record's: a FHIR server's `Observation.subject` of `Patient/abc`
names `(<baseUrl>/Patient, Patient, abc)`. For one `Reference`:

```text
reference.reference is null                                        → unchanged
the literal, less a leading `<baseUrl>/`, matches
  `^Binary/([^/?#]+)$`                                             → reference  := <baseUrl>/Binary/<id>
                                                                     (type and identifier kept)
the literal, less a leading `<baseUrl>/`, does not match
  `^[A-Za-z]+/[A-Za-z0-9\-.]{1,64}$`                               → unchanged
the type token is not an R4 resource type                          → unchanged
otherwise → reference  := null
            type       := Type
            identifier := { system: <baseUrl>/<Type>, value: id }
```

`Binary` and `Provenance` have no `identifier` element
(`fhir-r4`'s `resourceTypeCannotHoldIdentifiers`), so nothing could
resolve a logical reference to one: the server's absolute URL names it
instead. It is absolute, not relative, because nothing on the import side
takes a base URL to resolve a relative literal against. Its id is any one URL path segment, not
R4's id grammar: such a record is named by its URL and stored under a minted id,
so an id past 64 characters still names it, as the read kinds claim a
`Binary/<id>` URL by any segment. An `Attachment.url` follows the same rule:
`Binary/<id>`, relative or under the base, becomes `<baseUrl>/Binary/<id>`,
and every other URL (a foreign absolute URL, a `data:` URL, a `#fragment`,
another type's `Type/id`) is kept.

The grammar and type checks are what leave alone, and an unchanged reference
keeps its original spelling, absolute or relative, its `identifier` included:
`#fragment` contained references,
`urn:uuid:`, foreign absolute URLs, version-specific `Type/id/_history/v`
(relative or under the base), search URLs, ids over 64 characters or carrying
a space, a base that is only a prefix of the server's (`https://h/fhir`
against `https://h/fhir/R4/Patient/1`), hyphenated pseudo-types like
carebook's `rexall-pharmacy-location/pharmacy-4821`, and a token that is no
R4 resource type (`fhir-r4`'s `ResourceType`, the whole R4 value set, not the
types this package models), like carebook's `PrescriptionOrder/<id>`: nothing
says which namespace such an id is in, and the identifier the source put on
it is what says what it links to. An R4 type this package does not model
(`Encounter/1`) is detached like any other. A reference that is
already identifier-only (Shoppers' `priorPrescription`, a prescription
number in no system) is kept exactly as the source wrote it.

**An identifier the source also put on a literal reference it detaches is
replaced** by the target's key. `Reference.identifier` is 0..1 and the logical
reference needs it; the target carries its own identifiers, so what it knows
of itself is not lost when it is decoded too.

## Resolving a detached resource's references

A detached record's references are resolved with no base URL or system:
everything needed is on the records.

A file set is placed as one: before any of its records is written Place
(`importer-fundamentals`' `DecodedFileSet.recordsWithProvisionalIdsOf`) decides where each
one is written: its **provisional id** (`importer-fundamentals`' `ProvisionalId`),
kept beside its record.

- **A record with a source record id** is `Derived`: stored under
  `localResourceId(id.system, resourceType, id.value)`, the derivation
  above, so a re-import of the same record lands on the same id. Its provisional
  id derives it once.
- **Any other record** is `Minted`: stored under an id minted for it, a random
  UUID (`ProvisionalId.randomResourceId`, injected so a test can count). A
  re-import of it is found again by its identifiers, when it has any; a
  `Binary` or a `Provenance` is a second record.

It then adds the records the set's references name and none of its records
is, each given its provisional id from the reference that calls for it ([Implied records](#implied-records), below).
Place resolves no reference between the set's records. The import plan lands
each one where the record it names is written or linked, through its own
reference table (`importer-core`'s `ReferenceTable`), over every file set of
the batch at once: a literal reference or an `Attachment.url` that spells a
record's source URL (matched on the URL's `href`, so two spellings of one URL
match), and a logical reference by its type and its identifier's `system` and
`value`, as a FHIR conditional reference matches a record by any of its
identifiers. `use`, `type`, `period` and the rest do not name what an
identifier identifies. A decoded record is taken over an implied one that
carries the same identifier, but for a Patient or a Practitioner, where
whether the person one file only names is the one another file holds is the
reviewer's to say. An identifier is **ambiguous** when several of the records
left carry it: a FHIR conditional reference that matches several records is
an error, but here the reference lands on the one its own file set means
(`importer-core`'s `settleSharedIdentifierReferences`), else stays logical
rather than failing the import. A logical
reference names a record by any of its identifiers, whatever the record is
keyed by: a Patient with no source record id is still named by its health
card number. A reference to a `Binary` the source never served
keeps the source's absolute URL for it: it points at the server's real record
rather than at a local id nothing is stored under.

### Who a fill is for

A source can know who a prescription is for and not who one of its fills was
for: Shoppers' history feed names only the account, so its fills have no
`subject`. The import plan's Group step (`importer-core`'s `settleMedicationDispenseSubjects`)
puts each `MedicationDispense` on the person the import says it is for,
reading every file set of the batch:

1. The one the fill's own copies name. A fill in Shoppers' status feed names
   the person, and its copy in the history feed, in another file, takes the
   name from it. A fill's own statement comes before its prescription's.
2. When no copy names anyone, the one its prescriptions agree on, as the
   prescription spells it: every `authorizingPrescription` naming a
   `MedicationRequest` of the import has a copy naming someone, and all of
   those name the same Patient. A prescription the import does not hold is left
   out, and so is a copy that names no one. A prescription named by an
   ambiguous identifier is not left out: it could be anyone's, so they do not
   agree.
3. When they do not agree, whatever a copy does state, such as a `display`
   alone.

A fill whose copy names a contained resource, and no one else, is left as it
is: that resource may be someone other than the prescription's Patient.

Copies that name different people give the fill no `subject`, and prescriptions
that disagree put it on no one: an account can manage several people, so nothing
chooses between them. Two references name one person when they name one record
of the import, however each spells it, or, when the import holds no such
record, when their type and identifier or their literal are the same. Which
file is picked first never decides the person.

### Implied records

A reference can name a record its source never sends: a provider a pharmacy
label or a lab report knows only by a printed name, or a Rexall prescriber
carebook names as `Practitioner/<id>` and never serves. The reference says
what the record is (its type), who it is (its identifier) and what it is
called (its `display`), which for a person or a provider is a record. So
before any reference is resolved, Place adds that record as an
implied record
(`DecodedFileSet.recordsWithProvisionalIdsOf`'s `impliedSectionOf`):

- Every logical reference of the set (`ResourceReferences.collect`, then
  `LogicalReference.tryFromReference`: typed, by a qualified identifier and
  with no literal) that carries a `display` and whose target no record of
  the set holds by any of its identifiers calls for
  one implied record per distinct logical reference, built from the first reference
  to name it.
- `importer-fundamentals`' `ImpliedRecord.tryFromLogicalReference` reads an
  exhaustive per-type table of `ImpliedRecordMaker`s: a `Patient` or
  `Practitioner` is the reference's identifier and one `name` whose `text` is
  the display, a `Practitioner`'s name with the `family`, `given`, `prefix`
  and `suffix` the display reads as (`HumanName.partsOfText`; "OSEI DR.
  KWAME MD" is family `OSEI`, given `KWAME`, prefix `DR.`, suffix `MD`), so the importer's `name` search for its family finds
  it once stored; every other type has none,
  since R4 requires elements a reference cannot carry (a
  `MedicationRequest`'s `subject`, `status`, `intent` and `medication[x]`,
  for one). So a Shoppers history fill's `authorizingPrescription` by a
  prescription the set lacks stays logical.
- The implied record's file-set-scoped key is
  `<referencing file-set-scoped key>#placeholder:<Type>|<system>|<value>`, a stable key and
  nothing more. The implied records come in a section of their own,
  `Implied records`, after the set's decoded sections, and each record with its provisional id
  says it is implied by its `isImplied` (`DecodedFileSet.RecordWithProvisionalId`).

It is keyed by the identifier of the reference that calls for it, so its provisional id
is `Derived` (`ProvisionalId.derived`) and every reference to it resolves to
it as a literal, as if the source had sent it. The import plan holds it as a
record of its own; a decoded file-set record under the same key, from any file of the
batch, is the record over it (`IncomingRecord`).

### The reference walk

`ServerRecord.withServerIdsAsKeys` rewrites a resource's references with `fhir-r4`'s
`ResourceReferences.mapReferences`. Place reads them
with `ResourceReferences.collect`. It is a structural walk: it finds every
decoded `Reference` by `fhir-r4`'s own `Reference` schema, at any depth, so
`note[].authorReference` (`Annotation.author[x]`, one level down inside an
array), a nested `PlanDefinition.action[].subjectReference`, an
`Identifier.assigner` and an extension's `valueReference` are all reached, and a
`Reference` field added to a resource schema is walked with no edit here.
`ResourceAttachments.mapUrls` walks every `Attachment` the same way, by
`fhir-r4`'s `Attachment` schema, so `DocumentReference.content[].attachment`,
`DiagnosticReport.presentedForm[]` and `Patient.photo[]` are all reached.

The walk rebuilds only what a rewrite changed and replaces a `Reference` only
with what the rewrite returns for it, so a resource keeps its own shape; the
type system cannot follow that, so `withServerIdsAsKeys` casts back to the
resource's own type once. `server-record.detaching.test.ts` diffs every field that
holds no reference on generated resources, through `withServerIdsAsKeys`, so a
field touched outside the references and attachments
fails, and walks each resource schema's AST so the lists of reference and
attachment fields it diffs around stay complete.

### Never touched

`contained` (raw passthrough JSON, in which the walk finds no decoded
`Reference`; a decoded `Identifier` injected there would write `null`s onto
the wire) and `meta.source`.

`meta.source` is not a rewrite site because the importer's Place step
(`importer-core`'s `linkAndStamp`) sets it to a reference to the source-file
`DocumentReference` once a set is placed, whatever the source wrote there.

## Where a record becomes detached

Every response kind yields detached records, so a record is detached inside
the decoder that read it, and nothing downstream carries a source's base URL
or systems:

- **HAR sources.** The source packages' kinds are
  `HttpResponseKind<FhirResourceWithoutId>`; `har-importer-core`'s preview
  routes and parses, and holds what the kind yields.
  - **FHIR** — `fhir-r4-source`'s kinds are `FhirServerResponseKind.make`
    declarations, whose `parse` detaches each record under the root the
    kind's own `UrlMatch` captures off the response's URL, so a record keys
    in `<baseUrl>/<Type>` of the URL it arrived on.
  - **Rexall** — the medication-list kind detaches carebook's searchset from
    `REXALL_STU3_BASE_URL`; the profile kind writes its Patient detached in
    `REXALL_STU3_PATIENT_SYSTEM`, the system the searchset's subjects name.
  - **Shoppers** — every kind writes its records detached, in the portal's
    own systems (`ShoppersIdentifierSystem`).
- **File formats.** `lifelabs-pdf-importer-core` and `dicom-importer-core`
  synthesize their records detached, keyed by what the file prints and naming
  one another by logical reference.

`importer-core`'s Place step then places every record of a file set
(`DecodedFileSet.recordsWithProvisionalIdsOf`), knowing nothing of any source.

## web-trace mints its own ids, at its codec

A trace's id is minted by `web-trace-core`'s `traceResourceId`, the single
definition of that encoding:

```ts
traceResourceId({ sessionId, requestId }) = localResourceId(
  WEB_TRACE_SESSION_IDENTIFIER_SYSTEM,
  'DocumentReference',
  joinIdComponents([sessionId, requestId])
)
```

`(sessionId, requestId)` is the identity of an exchange, and both halves stay
readable as `Identifier` entries the decode side reads. Going through the
derivation also makes an illegal id unrepresentable.

The pair goes through `joinIdComponents` rather than a `-` join for the reason
given above: both halves are arbitrary non-empty strings, so `('s-req', '77')`
and `('s', 'req-77')` would be the same exchange, one silently upserting over the
other.

**The derivation is not free, and a render must not pay it per row.** It is two
hash lanes over the encoded pair. A list keys its rows and its selection with
the same encoded pair, unhashed, because a React `key` and a selection key need
identity within one list, not the resource id. Calling `traceResourceId` in a
render body costs ~24 ms per keystroke over a thousand-exchange session.

## Two id shapes, no guards

A stored resource's id is either the derivation over its source record id
(`wf-` and 32 hex) or, for a record with none, a random UUID. Nothing reads
an id to learn which: a record's source record id, when it has one, is
stated beside it. Detaching and placing each run exactly once per record, at
one choke point each, so there is deliberately no "already detached?" or
"already placed?" guard: such a guard has to guess, and the type says it
instead (a `FhirResourceWithoutId` has no id).

## The import plan

A record's key is its source's identifier for it, so placing cannot tell
that two sources name one person. One human with a Shoppers account, a Rexall account
and a LifeLabs report arrives as three Patients, each source's `subject`
pointing at its own; a provider a lab report names and the same provider on a
prescription are two. The importer's **import plan** decides, once per batch
and before anything is written, which record each one is. It lives in
`importer-core` (see its
[AGENTS.md](../../../importer/importer-core/AGENTS.md)) and is planned
against the server by its `planImport`; this section is the
model.

### File-set records and the records they make

Every file set of a batch is read as **file-set records**: its source files,
then its records, placed but with no reference between them resolved
(`importer-core`'s `fileSetsOf`). Each file-set record is keyed (`RecordKey`): by its
source record id under its type, so the file-set records read from one source
record, in however many files, are one record of the plan; else, for a record a source served at a
URL, by that URL; else by a key the importer gives that file-set record
alone. Records that only share a number, a name or a birth date are records
of their own, and the plan asks whether they are one person. What the record says is what the newest of its decoded file-set records says, an
implied one's only when no file decoded it (the Group rule of the
[Pipeline Explanation](../../../importer/docs/Pipeline%20Explanation.md#group)).

How a source names a person or a provider is the reference's own business. A
logical reference states its `type`; an identifier-only reference that states
none names nothing the plan can tell apart from an account number, and a
`display`-only reference names no record. The one exception is the field a
record names its patient in: the field says the identifier names a Patient,
so Place holds an untyped reference there as typed `Patient`
(`withPatientReferenceTyped`). A source that knows a provider
only by a printed name therefore writes
`Practitioner.tryReferenceFromName(<system>, <name>)`
(`tryReferenceWireFromName` when it builds wire): `type` Practitioner,
`Practitioner.nameIdentifier(<system>, <name>)` as the `identifier`, the name
as `display`, and no reference at all for a blank name. Place
adds an implied record for the Practitioner it names ([Implied records](#implied-records)). The
Shoppers prescriber, the Rexall prescriber, LifeLabs' ordering and CC'd
providers and the DICOM referring physician all do. DICOM builds the name
from the parsed PN, given names first and then family, because the PN text
prints the family name first and would not read as a prescription's "Jane
Smith".

### Finding candidates on the server

The plan's records have their candidates found once on the server
(`importer-core`'s `planImport` with `FindCandidates.findCandidatesOnServer`),
in three parts: the queries are built, one search per record and one read per
record whose id is derived; the server answers them, one `fhir-r4/clients`
`ResourceMatch` search over every query and one batch of reads under the
derived ids, sent at once; and each answer is assigned to the record that
asked it, so every record comes out a **record with candidates**, which
planning grades into a **record with matches**. The
references that name a record outside the import are found apart, by
identifier alone
(`FindExternalReferenceTargets.findExternalReferenceTargetsOnServer`). A server record found by identifier, an
**exact match**, or one sitting under the id the record's key derives, is an **identity match** of it.

No identifier is minted from a person's name and birth date. A record with
no identifier the server already holds is matched by name instead
(`ResourceMatch`, FHIR `$match`'s grades): a server Patient with the same
birth date, family name and every given name is `probable`, one sharing less
of the name `possible`; a server Practitioner with the same family name and
given names is `probable`. Such a server record is a **fuzzy match**: it only
resembles the record. A `possible` fuzzy match counts as none.

A practitioner-name system is each source's own, persisted wire format like
any key: `ShoppersIdentifierSystem.PractitionerName`,
`REXALL_PRACTITIONER_NAME_SYSTEM`
(`https://wildflowerhealth.io/fhir/sid/rexall-be-well/practitioner-name`),
`LifeLabsIdentifierSystem.PractitionerName` and
`DICOM_PRACTITIONER_NAME_SYSTEM`. Its value is the printed name, trimmed,
whitespace collapsed, case kept (`Practitioner.nameIdentifier`). The same
name from two sources is two Practitioners, two records of the plan.

### Choices

Each record has one **choice**: **merge** it into an existing record,
taking the fields the reviewer takes from the import; **save** it as a new
record; or **don't add** it. A merge keeps the existing record's id, adds
the incoming record's identifiers to it and lands every reference to the
incoming record on it; a merge that takes no field links to the existing
record. Each record's suggestion comes from what the server holds of it:

- exactly one match graded `certain`, the only server record that answers
  to its identifiers with nothing telling the two apart: merge into it,
  taking the fields that fill a gap. A source file is merged whoever it is
  filed under;
- matches, and none certain: it needs a decision. Sources reuse numbers, so
  one shared identifier can match a stranger's record: several server
  records answer to its identifiers, its one is a record of another patient,
  or a person born on another day or whose names are at odds with its own, or it is matched by name only. Its only
  match graded `certain` or `probable` is chosen, nothing when there are
  several or only `possible` ones;
- no match, for a clinical record that names no patient (no `subject` or
  `patient`, or one that is neither a literal reference nor a logical one):
  it needs a decision, don't add chosen;
- no match otherwise: save as new.

Resolving the plan (`resolvePlan`) gives every record the id it is written
under and lands every reference to it where its choice puts it: on the
record written, on the existing record it merges into, or, for a record not
added, a name-only stub. The plan is written as one transaction
(`ImportWrite`), every record once.

Resources already on the server from earlier imports are not re-linked: the
Patients earlier imports wrote stay separate records, and the resources filed
on them keep pointing at them. Merging a record into one of them adds
identifiers to it, so the next import of the same source finds it by that
identifier.

## References

- [http-extraction AGENTS.md](../../../http-extraction/AGENTS.md) — the
  response-kind / source-descriptor vocabulary the per-source packages build on.
- [har-importer-core AGENTS.md](../../../importer/har-importer-core/AGENTS.md) —
  the importer that runs the source kinds over a HAR and detaches what they
  parse.
- [web-trace-core AGENTS.md](../../../web-trace-core/AGENTS.md) — the codec that
  mints trace ids.
- [importer-core AGENTS.md](../../../importer/importer-core/AGENTS.md)
  — the import plan's models and operations.
