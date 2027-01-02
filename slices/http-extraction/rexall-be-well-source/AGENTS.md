# AGENTS.md — slices/http-extraction/rexall-be-well-source

The **Rexall Be Well source**: the single definition of how the Rexall Be Well
portal's carebook STU3 dialect decodes into FHIR R4 resources, exported as one
`SourceDescriptor` value — `rexallBeWellSource`, whose `responseKinds` an
archive import (`har-importer-core`) extracts with.

It also exports the dialect itself — the carebook catalogue, the wire schemas
and the tunnel URLs — so a producer of carebook traffic
(`synthetic-data`'s Rexall renderer) spells the dialect from this package
rather than a copy, and what it writes is what the response kinds read.

## Shape

- `src/response-kinds/profile-response-kind.ts` —
  `https://rexall-prd-tunnel.letsbewell.ca/enduser/profile/v2/me` → one R4
  `Patient`.
- `src/response-kinds/medication-list-response-kind.ts` —
  `https://rexall-prd-tunnel.letsbewell.ca/enduser/health/v1/fhir/stu3/pharmacy/Location?…`
  → R4 `MedicationRequest` + `MedicationDispense` resources.
- `src/tunnel-url.ts` — the tunnel's URLs: `REXALL_PROFILE_URL`,
  `REXALL_STU3_BASE_URL` (the root of every searchset `fullUrl`, and the base
  carebook's records are keyed under, `<base>/<Type>`),
  `REXALL_STU3_PATIENT_SYSTEM` (`<base>/Patient`, the system carebook's
  Patients are keyed in: the list is fetched with
  `subject=Patient/<profileUid>`, so carebook's Patient id is the profile's
  `uid`) and `medicationListUrlOf`, the prescriptions-page searchset URL for
  an account.
  Both response kinds build their matchers from these, through
  `tunnelGetMatcher` (no known verb but `GET` — the SPA's CORS preflight
  `OPTIONS` to the same URL is not claimed, while the Recorder's `UNKNOWN`
  method is), so a built URL is one a kind recognizes
  (`tunnel-url.test.ts` pins that, and pins the built list URL to the
  capture's).
- `src/carebook.ts` — the carebook STU3 dialect's extension, identifier and
  coding-system catalogue (`CarebookExtension`, `CarebookIdentifierSystem`,
  `CarebookCodingSystem`, `RequestTypeCode`, `REXALL_SYSTEM_SOURCE`).
- `src/carebook-profile.ts` — `CarebookProfile`, the wire schema of the
  profile body. Lenient: only `data.identifiers.uid` is required and unmodelled
  keys are ignored. `ProfileResponseKind` decodes only the fields its `Patient`
  reads, so no other field fails a profile.
- `src/carebook-timestamp.ts` — `CarebookTimestamp`, the dialect's
  `2024-03-11T16:54:30+00:00` form ⇄ `DateTime.Utc`, and `carebookTimestampOf`,
  its encoder. `CarebookProfile` keeps `createdOn` / `updatedOn` as plain
  strings, so a timestamp in another form never fails a profile.
- `src/promote/` — extension promotion (see "Extension Promotion" below).
- `src/bundle.ts` — the carebook STU3 searchset Bundle schemas. `MedicationBundle`
  and `MedicationResource` are exported, for a producer to type its searchset as
  `typeof MedicationBundle.Encoded`.
- `src/response-kinds.ts` — `rexallBeWellResponseKinds` (internal): the kinds,
  as `HttpResponseKind<FhirResourceWithoutId>`, stable by identity at module
  scope. Carebook is a FHIR server rooted at `REXALL_STU3_BASE_URL`. The
  profile kind writes its Patient detached, keyed by its `uid` in
  `REXALL_STU3_PATIENT_SYSTEM`; the medication-list kind's searchset is
  carebook's own server response, so it detaches each promoted medication
  with `fhir-r4-source`'s
  `ServerRecord.withServerIdsAsKeys(REXALL_STU3_BASE_URL)`: a
  `MedicationRequest` keyed in `<base>/MedicationRequest`, its
  `Patient/<uid>` subject naming the profile's Patient by key. Carebook's
  external ids stay behind the key, in no system (see
  [Extension Promotion](#extension-promotion)).
- `src/rexall-decode-diagnostics.ts` — the source's decode diagnostic questions (see
  [Decode diagnostic questions](#decode-diagnostic-questions)): `ofMedicationListBodies`,
  the medication list kind's `bodyQuestions`; `ofRexallRecords`,
  `rexallBeWellSource.questions`; and `fieldsNotRead`, which the profile
  kind answers too.
- `src/source.ts` — `rexallBeWellSource`, the package's primary export.
- `src/fixtures/` — anonymized `web-trace` capture fixtures the bundle,
  promotion, and response-kind suites decode against (`prescriptions-searchset.json`,
  `profile-me.json`, `detail-bundle.json`, `list-bundle.json`).

## Layering

Pure like a `-core`: no DOM, no `fs`, no React. Depends on
`http-extraction-fundamentals`, `fhir-r4` (resources), `fhir-r4-source`
(`ServerRecord.withServerIdsAsKeys`, for carebook's own server responses, and
`FhirJson`, for the body questions), `fhir-stu3-as-r4` (the STU3⇄R4
schemas the bundles decode with), `decode-diagnostics` (the questions),
`effect`, and `kitchen-sink`. Never imports from
`slices/importer` or `slices/synthetic-data` — those consume this package, never
the reverse.

## Extension Promotion

The dialect is extension-heavy, and several of those extensions carry values R4
has a conventional field for. `src/promote/` moves them, running on the R4
output of the `fhir-stu3-as-r4` transform.

**It is deliberately a post-step in this package, not part of that transform.**
`R4FromStu3Schema` is bidirectional, and its encode side rejects by name most of
what gets written here (`category`, `doNotPerform`, `dispenseRequest.performer`,
`MedicationDispense.location`, `dispenseRequest.extension`) because STU3 has no
slot for them. Promoting inside it would turn each promotion into a round-trip
invariant on a slice whose job is _generic_ STU3⇄R4. These are Rexall-specific readings of a vendor
dialect, so they live beside the rest of the carebook knowledge.

**How it is built.** Each resource is promoted by a `pipe` of small
`(resource) => resource` steps — one per promotion, over the
`MedicationRequest`, its `dispenseRequest`, the `MedicationDispense`, and each
contained `Medication`. A step decodes what it reads with an Effect Schema
first (the carebook extension shapes decode straight to the value they carry;
`fhir-r4`'s `CodeableConcept` / `Reference` type schemas re-read the `any`-typed
`value[x]` / `medication[x]` slots), then — only if the value lands — writes the
target slot **and** drops the source extension in the same edit. Nothing is
remembered between steps. Add a promotion by adding a step to the pipe, not by
threading state through one.

The tools each step is written with, so a step reads as its rule rather than
its plumbing:

- **Reading an extension is a `Lift`** (`kitchen-sink`'s `Lift`, with the
  FHIR-specific `atUrl` in `extension-lift.ts`): a parser over the list that
  returns the value and the list minus exactly that entry. Compose lifts with
  `zipRight` ("this **and** that", e.g. the store pair), `orElse` (the `v1`
  repeats copy, else `v2`), `filter` (only a copy carrying the promoted count)
  and `map`, instead of passing what is left of the list by hand.
  `promoteExtension(lift, land)` commits one: `land` writes the value onto the
  resource with the entry already gone, and the drop sticks only when `land`
  returns `Some`. `land` returning `None` is how a step stands down — no slot
  to hold the value — on decoded resources and raw `contained` Medications
  alike.
- **Match a raw extension by its whole schema, `url` included.** Never
  `Schema.pluck` one: its encoded side keeps only the plucked key, so it would
  match any entry that has a `valueString`. Decode the struct and `Lift.map` to
  the value.
- **A one-field edit is `Struct.evolve`.** It maps `contained`, the
  `medicationCodeableConcept` slot, `daysSupply`, `category` and
  `dispenseRequest`. `Struct.evolve` leaves a key the object does not carry
  untouched, so a step that _creates_ an absent field (the narrative,
  `ingredient`) still spreads.
- **A nullable field is edited through an `Option`.** The wire schemas in
  `wire.ts` and `contained-medication.ts` decode a missing-or-`null` key
  straight to one (`Schema.optionalWith(…, { nullable: true, as: 'Option' })`),
  so a step maps it with `Option.map`; a `fhir-r4` field, which decodes to
  `null`, is lifted with `Option.fromNullable` and put back with
  `Option.getOrNull`. An untyped slot (a `contained` entry,
  `medicationCodeableConcept`) is edited with `kitchen-sink/schema`'s
  `modifyIfDecodes`, which decodes, edits and encodes back what decodes and
  passes anything else through untouched.
- **A conditional step is one `Option` pipeline**: gate with
  `Option.liftPredicate` / `Option.filter`, `Option.map` the edit,
  `Option.getOrElse` back to the input. Don't wrap a `pipe` in a ternary.
- **Order that matters is composed, not commented.** Where one step must run
  before another, the module that knows why exports them already composed
  (`promoteRequestPharmacy`, `promoteDispensePharmacy`).

**Where each piece lives.** `promote/medication-request.ts` and
`promote/medication-dispense.ts` own the two pipelines and are the only entry
points. Every other module is one concern that exports only its pipeline steps
(whole-resource steps, or field-level ones for `Struct.evolve`) and keeps its
schemas and helpers private: `pharmacy-location.ts` (processor
and store link), `contained-medication.ts` (the contained Medication's own
promotions and its link from `medication[x]`), `din.ts`, `prescriber.ts`,
`repeats-available.ts`, `supply-days.ts`, `authorizing-prescription.ts` (a
dispense's link to its request) and `external-ids.ts` (carebook's
external ids, labelled and in no system). The shared plumbing underneath
them is `extension-lift.ts` (`atUrl` and `promoteExtension`), `decoded-r4.ts`,
`wire.ts` and `strength-ratio.ts`. Knowledge a reader needs too lives in
`fhir-r4`, not here: the narrative codec (`Narrative.TextFromDiv`), `#fragment`
references (`IdentifierAndReference.fragmentIdOf` / `fragmentReferenceTo`)
and a concept's label (`CodeableConcept.label`). The Rexall store-locator base
is this package's own, in `pharmacy-location.ts`: a reader follows the link
without knowing which chain wrote it. Each concern has a `*.test.ts` beside it that
exercises it through the public pipelines, never its internals.

A promotion module also exports the readers the decode diagnostic questions share
with it, so a question reads what the promotion read and by the same rule:
`contained-medication.ts` decodes contained Medications in one place
(`linkedMedicationOf`, `containedMedicationCodesOf`, `strengthsReadOf`),
`din.ts` reads a record's DINs from its concept and those codes
(`canonicalDinsOf`), `pharmacy-location.ts` says whether a reference is a
store link (`linksToRexallStore`), and `supply-days.ts` whether a quantity
is bare (`isBareQuantity`).

What moves (lift-and-drop — the extension is removed once the value lands):

| Extension                                                                                        | Conventional home                                                                                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `medicationrequest/…/do-not-perform`                                                             | `MedicationRequest.doNotPerform` — an exact 1:1; the extension exists only because the source is STU3                                                                                                                                       |
| `medicationrequest/…/request-type` (`fill` \| `refill`)                                          | `MedicationRequest.category` — `intent` is a constant `order` and carries no signal                                                                                                                                                         |
| `medicationrequest/…/medication-processor`                                                       | `dispenseRequest.performer`                                                                                                                                                                                                                 |
| `medicationdispense/…/medication-processor`                                                      | `MedicationDispense.location`                                                                                                                                                                                                               |
| `common/…/external-system-source` (`RexallPharmacy`) + `medicationrequest/…/external-store-id`   | `dispenseRequest.performer.reference` = `https://www.rexall.ca/storelocator/store/<id>`, **only when both** are present; `performer.identifier` (carebook's pharmacy id) and any `display` are kept, else `display` = `Rexall (store <id>)` |
| `common/…/external-system-source` (`RexallPharmacy`) + `medicationdispense/…/external-store-id`  | `MedicationDispense.location.reference`, the same URL — mirroring the request                                                                                                                                                               |
| `medicationrequest/…/number-of-repeats-available`, `v1` (`positiveInt`) **and** `v2` (`decimal`) | one `dispenseRequest.extension` under `fhir-r4`'s `WildflowerExtension.RepeatsAvailable`, as `valueInteger`; `v1` preferred, `v2` the fallback; each copy consumed only if it carries that number                                           |
| `medication/…/description`                                                                       | the contained `Medication`'s narrative (`text.div`) when it is absent or the `code.text` copy; otherwise `fhir-r4`'s `WildflowerExtension.MedicationDescription` on the Medication                                                          |
| `medication/…/strength`                                                                          | merged into `Medication.ingredient[0].strength`, **only when it parses** as `<number> <unit>`                                                                                                                                               |

The DIN is not an extension, but it is lifted the same way: every
`medication-din-code` (vendor) coding — on a contained `Medication.code` and on
either resource's `medicationCodeableConcept` — gains exactly one twin under
`fhir-r4`'s `CanadianCodingSystem.Din` (`http://hl7.org/fhir/NamingSystem/ca-hc-din`)
carrying the same `code`. Additive: the vendor coding stays, first.

The same contained-Medication promotions run on `MedicationDispense.contained`.
No dispense in the capture inlines a Medication, but the slot is identical, and
one that did would otherwise be stored differently from the same drug on the
request beside it.

These ride along, none of them moving an extension:

- **A contained `Medication` loses its version stamps.** Carebook restamps
  `meta.lastUpdated` on every read of the list, the contained Medication's
  included, and the import plan compares `contained` whole, so a kept stamp
  would make every prescription read as changed on the next import. R4 allows
  neither `versionId` nor `lastUpdated` there (`dom-4`). The rest of its `meta`
  stays.
- **The contained `Medication` is linked.** The dialect populates
  `medicationCodeableConcept` and leaves `contained[0]` unreferenced, so its
  `form`, `manufacturer`, strength and description are unreachable.
  `medicationReference: '#id'` replaces the inline concept (`medication[x]` is a
  choice, and the contained `code` is byte-identical to it) — **carrying the
  concept's label onto `Reference.display`**, so a reader that only renders
  `medication[x]` still has a name. A `medicationReference` already pointing
  somewhere that is not a `#fragment` is left alone: that is an external
  Medication, not an orphan to adopt.
- **Supply durations get their unit.** `dispenseRequest.expectedSupplyDuration`
  and `MedicationDispense.daysSupply` both arrive as a bare `{ value }`. They
  are days; the UCUM `d` is spelled out.
- **The prescriber names their identity.** `requester.agent` arrives with an
  empty `reference` and the prescriber's printed name, so the R4 `requester`
  is `display` only. It becomes `fhir-r4`'s `Practitioner.tryReferenceFromName`
  of that name in `REXALL_PRACTITIONER_NAME_SYSTEM`
  (`https://wildflowerhealth.io/fhir/sid/rexall-be-well/practitioner-name`;
  a logical reference: `type` Practitioner, the name identifier, and the name
  as `display`), so Place adds one implied Practitioner per name,
  named by that display, which the import plan matches by name against the
  server's records. The system is Rexall's own: the same name from another
  source is another record of the plan. A `display`-only requester with a blank
  or absent name is dropped; one carrying a literal or an identifier is left
  alone.
- **A dispense links to the request it fills.** Carebook writes the link as
  two `authorizingPrescription` entries holding the same
  `PrescriptionOrder/<id>`, a type it never serves and R4 does not define,
  marked `medication-request-type-order` and `…-type-refill`, each with the
  request's carebook id as its value. Every dispense carries both marks, so
  they say nothing about the dispense. `authorizing-prescription.ts` makes
  each marked entry the literal `MedicationRequest/<that id>` and keeps one
  copy, so detaching turns it into the logical reference by the request's
  key, which Place resolves to the request in the same import. An entry
  without either mark is left as it is.
- **The external ids are labelled and lose their system.** A request and its
  dispense both carry `medicationrequest-external-id` and
  `medicationrequest-external-authorizing-id` behind the key. The authorizing
  id is the authorizing prescription's, so an original and its refill can
  share it; nothing says the external id is unique across people or stores. Any
  `system` and `value` two records share makes the import plan take them for
  one, with nobody asked, so each is kept as a `type.text` ("External id",
  "External authorizing id") and a `value`, which nothing matches on. A
  carebook record with no `id` is therefore keyless.

### Traps

- **A promotion that fails leaves its extension alone.** An unparseable
  strength, a value that will not decode, a contained Medication with no
  `code` (**including an explicit `"code": null` — `contained` is raw
  passthrough JSON, so nothing filters those upstream**), a
  `medication-processor` on a request that carries no `dispenseRequest` to hold
  it — each is a no-op, never a silent drop. A narrative already holding real
  content is not overwritten: the description goes to the Wildflower extension
  instead.
- **A step drops exactly the entry it read, never every entry at its url.**
  The dialect writes several urls twice and promotion reads only the first,
  so dropping by url would delete a second copy nobody examined. Inside a
  contained Medication the rule is "the first entry that decodes": each
  extension entry is decoded on its own, so one malformed entry disables only
  itself instead of switching off every promotion on the drug that carries it.
- **`contained` is decoded at the boundary, and all-or-nothing per entry.**
  `contained` is untyped passthrough in `fhir-r4`, so each entry is decoded
  once against a local `ContainedMedication` wire schema (string `Coding.system`,
  explicit `null`s tolerated on read and dropped on write, since FHIR JSON has
  no `null` values, every unmodelled key carried through untouched).
  An entry that does not decode — another resource type, or a Medication whose
  `code`, `text`, `ingredient` or `id` has the wrong shape — is returned exactly
  as it went in: no DIN twin, no narrative, no strength, and it is not linked.
- **`StrengthRatioFromString` takes `.` as the only decimal separator.** Rexall is an
  English-Canadian pharmacy, so `"1,000 mg"` is one thousand milligrams written
  with a thousands separator. Reading that comma as a decimal point would write
  a 1 mg strength and drop the extension holding the truth — a silent 1000×
  dosage error in the clinical record. The string simply fails to match instead.
- **The promoted narrative is XHTML, not the bare description.** R4 types
  `Narrative.div` as `xhtml` and requires a single `<div>` in the XHTML
  namespace; a conformant server rejects anything else on write. Promotion
  writes it with `fhir-r4`'s `Narrative.TextFromDiv` (encode), and
  `medication-core` reads the text back out with the same codec (decode).
- **The store number lands on `Reference.reference`, never
  `Reference.identifier`.** `identifier` is 0..1 and the dialect already fills
  it on the processor reference with carebook's own pharmacy id; giving the
  store number that slot would discard a vendor identifier. The store-locator
  URL goes on `reference` instead — a literal reference to a public, non-FHIR
  page, the convention the Shoppers source shares. It **replaces** the
  processor's own `reference` (`rexall-pharmacy-location/<id>`), which resolves
  to nothing and repeats the id `identifier` already holds. An absolute URL is
  also left as it is when the kind detaches the record, so the vendor
  identifier stays. The reference's
  `display` names the store, `Rexall (store <id>)`, unless the processor
  reference already carried one.
- **Every reference to the pharmacy location names the store, from one
  place.** Before anything is promoted, the store pair is read (not
  consumed) and every `medication-processor` and `medicationrecord-processor`
  reference without a `display` gets `Rexall (store <id>)`
  (`pharmacy-location.ts`' `storeNameOf`, the same name the store link writes
  on the performer or location). So the duplicate that stays an extension,
  and a processor kept for want of a `dispenseRequest`, read as the store
  does. With no store pair the store's name is not known, and every such
  reference stays without a `display`. The `prescription-order` stub keeps
  its captured `display: 'todo'`.
- **The store pair is all-or-nothing.** `external-system-source` must read
  `RexallPharmacy` **and** a non-blank `external-store-id` must be present;
  either one alone is not a store link, so both stay. On a request, the pair is
  consumed only when `dispenseRequest` exists to hold the link (a fresh
  `performer` is created when no `medication-processor` supplied one — the
  capture's `mr-0002`); a dispense always has a `location` slot.
- **The two repeats copies are consumed by value, not by url.** Each is dropped
  only if it decodes to the same whole, non-negative number that was promoted.
  A copy that disagrees, is fractional or negative, or does not decode stays in
  `modifierExtension` — a value nobody promoted is never silently lost.
- **The other redundant extensions are kept, deliberately.** `when-requested`
  (equals `whenPrepared`), both `estimated-pick-up`s (equal `whenHandedOver`),
  `medicationrecord-processor` (equal to `medication-processor`, both named
  after the store as above) and the
  `prescription-order` stub (`display: 'todo'`) are all redundant with something
  that already carries the value. Dropping them is a separate decision from
  promoting misplaced ones, so promotion leaves them. The `v2` repeats copy is
  not on this list: its value lands in the Wildflower extension alongside
  `v1`'s, so it is consumed like any promoted extension.
- **`medication-processor-timezone` cannot be applied.** Every dialect timestamp
  arrives `+00:00` and this extension is their real offset, but both schemas
  type `dateTime` as `Schema.DateTimeUtc`, which normalizes to UTC on decode —
  so a pick-up at 20:09 local can render on the wrong day and there is nowhere
  for the offset to survive. Fixing it means changing the `dateTime` handling in
  `fhir-r4`, not this package.
- **`medication-core` reads what this package writes**, off the same decoded
  resources, from the conventional slots: the DIN under
  `CanadianCodingSystem.Din` only, the remaining repeats from
  `WildflowerExtension.RepeatsAvailable`, the store link from any `http(s)`
  `performer.reference` (read as its `display`), and the description
  from `WildflowerExtension.MedicationDescription`, else the narrative. It
  spells no carebook url at all. Changing what this package emits can break
  that view — check it.
- **`valuePositiveInt` takes 0.** carebook sends `sort-order` and the `v1`
  `number-of-repeats-available` as `valuePositiveInt` (the `v2` copy of the
  repeats as `valueDecimal`). `fhir-r4`'s datatype registry holds `positiveInt`
  **without** the spec's `> 0` refinement, and that is deliberate: carebook
  sends `valuePositiveInt: 0` for a prescription with no repeats left, and a
  refinement failure inside an extension fails the whole resource — and with it the whole prescriptions list, since
  `MedicationListResponseKind` drops only entries that are not medications. See the deviation note in
  [fhir-r4's Client Capabilities Reference](../../fhir/fhir-r4/docs/Client%20Capabilities%20Reference.md).

## Decode diagnostic questions

Each question asks one thing the kinds assume of carebook, and is answered
with counts (`decode-diagnostics`). The maintainer's own captures are where
the answers matter, so each word is written in code or taken from a list the
code already knows (`RexallPharmacy`, `fill` / `refill`, the STU3
`MedicationRequest` statuses the schema admits), with anything else under
`other`. An expectation states only what a promotion rests on; the rest
count.

- **Of a medication list's body**, before the STU3 schemas drop what they do
  not read and the promotions change it: whether the list has a `next` page
  (`rexall/lists-are-whole`, the one question with a reviewer's note: the
  list is fetched as one page), how its `total` compares with its entries
  (what carebook's `total` counts is not known; the capture's was 91 against
  12 entries), its entries' types, the fields the STU3 schemas do not read
  (`unreadFieldsOf`, under the resource's type; `contained` is read whole),
  whether each supply duration is bare as `supply-days.ts` reads it, whether
  the contained Medication the link points at has every inline code, and
  whether a prescription with a note also states a `dosageInstruction`.
- **Of a profile's body**: the fields `PatientProfile` does not read, under
  `profile`, summed with the list's as one `rexall/fields-not-read`.
- **Of the source's records**: do-not-perform prescriptions with a fill, how
  often each link between a fill and a prescription holds, hand-over times
  equal to the kept `estimated-pick-up`, the UTC hour bands of fills'
  prepared and hand-over times, subjects that are the profile's person
  (asked only when the files hold a profile), DINs of eight digits, the
  source system of each store a record names, strengths read (of contained
  Medications with a `code`), request types, and prescription statuses with
  and without a fill. Where a promotion leaves its extension behind when it
  does not land, the question counts that extension rather than running the
  promotion's rule again.

**A fill is a fill of a prescription** when its `authorizingPrescription`
names the prescription by its key, as `authorizing-prescription.ts` links it,
or when the fill's own carebook id is the prescription's (see the
data-quality notes below: a request and its dispense share one in the
capture). One entered in error is a fill of none. A record's carebook id is
the id its key holds, `fhir-r4-source`'s `ServerRecord.serverIdOf`. The
questions about prescriptions with and without a fill use this one rule;
`rexall/fills-name-their-prescription` and
`rexall/fills-share-their-prescriptions-id` count how often each link holds,
of every fill, one entered in error included.

## Fixtures & the capture

The `carebook.ts` constants and the **structure** of `src/fixtures/` are
reconciled against a real (anonymized) `web-trace` capture of the prescriptions
page and the profile endpoint. The fixture _values_ are readable stand-ins; the
shapes, URLs and coding systems are the capture's. What that capture settled:

- **Every extension URL and coding system.** The shape is
  `{base}/{resource}/extension/{name}` with a `common/` namespace, not the flat
  `{base}/{name}` this package asserted before. `RequestType` is
  `fill | refill`, not `order | refill`. See `carebook.ts` for the two
  `schemas`/`schema` host spellings and which side each system falls on.
- **Profile field names.** `ProfileResponseKind` reads `data.identifiers.uid` /
  `data.identifiers.email` / `data.names.firstName` / `data.names.lastName` /
  `data.birthDate` / `data.zipPostalCode`. The name and postal-code paths are
  **not** flat — reading them as `data.firstName` / `data.address.postalCode`
  (which this package did) silently yields a nameless, address-less Patient,
  because the decode is lenient by design. Blank strings are treated as absent;
  the payload sends `""` for a name it has no value for.
- **The `_revinclude` parameters.** `MedicationRequest` /
  `MedicationDispense` / `DocumentReference` / `Immunization`, each on
  `extension.medicationrecord-processor`.

**Still open — whether the searchset really carries non-medication entries.**
The capture's bundle held only `MedicationRequest` + `MedicationDispense` — no
`Location`, `DocumentReference` or `Immunization` — despite `total: 91` against
12 entries and all four `_revinclude`s being present. Whether the anonymizer
stripped them or the server omits them is not determinable from that file, so the
fixture keeps one of each and `MedicationListResponseKind` keeps its
drop-and-count path. `rexall/list-entries-by-type` counts them on a real
capture.

## Data-quality notes from the capture

Observed, not acted on — worth knowing before trusting a field:

- A `MedicationRequest` and its `MedicationDispense` **share the same `id`** and
  the same identifier pair. Anything keying on id alone rather than
  (resourceType, id) collapses the two; detached, each is keyed in its own
  type's system, `<base>/MedicationRequest` and `<base>/MedicationDispense`.
- `whenPrepared` / `whenHandedOver` are byte-equal to the `when-requested` /
  `estimated-pick-up` extensions — so for a `completed` dispense,
  `whenHandedOver` may be an _estimate_, not an actual hand-over.
- `note[0].text` is the **sig** (`"TAKE 1 TABLET (=20MG) BY MOUTH ONCE DAILY"`),
  not an annotation. Its conventional home is `dosageInstruction[0].text`; it is
  left in `note` for now.
- A request's `requester` can be a literal `Practitioner/<id>` to a
  practitioner carebook does not serve. It detaches to the logical reference by
  that id's key in `<base>/Practitioner`, keeping its `display`, and since no
  record of the import holds that key Place adds an
  implied Practitioner, keyed by it and named by the display: a record of the import
  plan like any other.
- `requester.agent.reference` and `subject.display` arrive as empty strings
  where the field should simply be absent.

## References

- [slices/http-extraction/AGENTS.md](../AGENTS.md) — the slice this package
  belongs to.
- [har-importer-core AGENTS.md](../../importer/har-importer-core/AGENTS.md)
  — the archive importer that runs these kinds.
- [Source Identity Explanation](../../fhir/fhir-r4/docs/Source%20Identity%20Explanation.md)
  — why a resource is re-keyed under a derived local id.
