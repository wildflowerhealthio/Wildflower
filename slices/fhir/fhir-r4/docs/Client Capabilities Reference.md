# FHIR R4 Client Capabilities (gaps and gotchas)

This is an **internal scratch doc** — not a published FHIR `CapabilityStatement` resource, and **not a description of the server**. It catalogues the capabilities and gaps of the **`fhir-r4` TypeScript client** in `slices/fhir/`: what its wire schemas validate and what its `HttpApi` description (and therefore the typed client) declares. Every entry is scoped to that client layer.

Server behaviour — validation, search, pagination, conformance — is **out of scope here**. The server is the off-the-shelf HFS Rust server embedded by `fhir-r4-rust` and served at the Wildflower server's root; it lives outside this slice's TypeScript surface and keeps no capability catalogue of its own (HFS implements standard FHIR R4). The client is hand-synchronized to what HFS serves — see "No drift guard against the HFS server" below.

Each entry is a place where the client deviates from, narrows, or postpones the FHIR R4 spec. None are blockers; they are simply not implemented in the client yet. When a deviation is fixed, delete or amend the entry. When a new gap is introduced (or noticed), add one.

## No drift guard against the HFS server

The `HttpApi` definition and the schemas here are hand-synchronized with what HFS actually serves at the server's root. There is no OpenAPI-snapshot or CapabilityStatement-based drift test (deliberate, for now): `fhir-r4-rust` mounts HFS's router wholesale, so there is nothing to annotate with `utoipa` on the Rust side. If the two sides diverge, nothing fails automatically — changes to either side need a manual cross-check.

## The `HttpApi` is base-relative; consumers name the base

The typed client emits **base-relative** paths (`/Patient`, `/DocumentReference/{id}`), so it can be pointed at any FHIR server — Wildflower's host, a SMART sandbox, an arbitrary open R4 base. Naming the base is the **consumer's** job:

- **The launcher** (`apps/launcher/launcher-web`'s `runtime-layer.ts`) sends the FHIR slice's requests through the same API transport as every other slice: a Wildflower server serves FHIR at its root, so `{origin}/Patient` is its FHIR API.
- **OpenAPI generation** (`http-api-definition/openapi-drift.test.ts`) writes the paths as the `HttpApi` declares them, so the committed `fhir-r4/openapi/fhir-r4.openapi.json` — the source of the FHIR R4 group in the published [server-docs console](../../../../apps/server-docs-web/README.md) — shows the root paths a Wildflower server serves.
- **SMART apps** (`fhir-r4-react/smart`'s `smartHttpClientLayer`) resolve the paths under the `iss`/picked server URL.

## Choice element at-most-one rule

These FHIR R4 choice elements allow at most one populated slot:

- `AllergyIntolerance.onset[x]`
- `CarePlan.activity.detail.product[x]`
- `CarePlan.activity.detail.scheduled[x]`
- `Condition.abatement[x]`
- `Condition.onset[x]`
- `Consent.source[x]`
- `DiagnosticReport.effective[x]`
- `Dosage.asNeeded[x]`
- `Extension.value[x]`
- `Goal.start[x]`
- `Goal.target.detail[x]`
- `Goal.target.due[x]`
- `Immunization.occurrence[x]`
- `Immunization.protocolApplied.doseNumber[x]`
- `Immunization.protocolApplied.seriesDoses[x]`
- `MedicationAdministration.effective[x]`
- `MedicationAdministration.medication[x]`
- `MedicationDispense.medication[x]`
- `MedicationDispense.statusReason[x]`
- `MedicationRequest.medication[x]`
- `MedicationRequest.reported[x]`
- `MedicationRequest.substitution.allowed[x]`
- `MedicationStatement.effective[x]`
- `MedicationStatement.medication[x]`
- `Observation.component.value[x]`
- `Observation.effective[x]`
- `Observation.value[x]`
- `Patient.deceased[x]`
- `Patient.multipleBirth[x]`
- `PlanDefinition.action.definition[x]`
- `PlanDefinition.action.subject[x]`
- `PlanDefinition.action.timing[x]`
- `PlanDefinition.subject[x]`
- `Procedure.performed[x]`
- `Provenance.occurred[x]`
- `ServiceRequest.asNeeded[x]`
- `ServiceRequest.occurrence[x]`
- `ServiceRequest.quantity[x]`

Each is modeled as one independent optional field per variant (`choiceElementSetPassthroughFields(prefix, variants)`), and the containing struct is piped through `filterForExclusiveChoiceElementSet(prefix, variants)` — a `Schema.filter` that counts the non-null `${prefix}*` slots and fails when there are two or more. The STU3-as-R4 `MedicationRequest.medication[x]` and `MedicationDispense.medication[x]` schemas in `fhir-stu3-as-r4` carry the same guard.

The rule is enforced on both sides of the wire:

- **Decode**: a payload setting both `valueString` and `valueInteger` (or `deceasedBoolean` and `deceasedDateTime`, …) fails with a `ParseResult.Type` issue naming every populated slot: `choice element value[x] allows at most one populated slot, but found 2: valueString, valueInteger`. The slots are listed in the choice element's variant order.
- **Encode**: a decoded value with two slots set fails with the same issue, so the client never emits the invalid wire JSON.

The per-slot field types are unchanged: the decoded resource still carries every `${prefix}*` key, with `null` for the unpopulated ones.

Remaining gaps:

- **Unregistered slots are invisible to the check.** A slot whose datatype has no fhir-r4 wire schema decodes to `null` (see [Unregistered choice-element datatypes](#unregistered-choice-element-datatypes-valuex--effectivex)), so a wire payload pairing, say, `valueMoney` with `valueString` decodes with only `valueString` set. Encoding a non-null unregistered slot still fails.
- **`Dosage.doseAndRate` `dose[x]` / `rate[x]` and `MedicationAdministration.dosage.rate[x]` are not guarded.** Their `SimpleQuantity` variant is named `…Quantity` on the wire, so they are modeled as explicit `doseRange`/`doseQuantity`/`rateRatio`/`rateRange`/`rateQuantity` fields (`rateRatio`/`rateQuantity` on `MedicationAdministration.dosage`) rather than through the choice-element helpers, and a payload setting two of them validates.
- **Required choice elements are not required.** With every variant optional, a payload with none of the element's slots set validates, including for these, which FHIR marks as 1..1:
  - `MedicationRequest.medication[x]`
  - `MedicationDispense.medication[x]`
  - `MedicationStatement.medication[x]`
  - `MedicationAdministration.medication[x]`
  - `MedicationAdministration.effective[x]`
  - `Immunization.occurrence[x]`
  - `Immunization.protocolApplied.doseNumber[x]`
- **`Schema.omit` / `Schema.pick` drop the guard.** Effect rebuilds the struct without its refinements. `withMandatoryId` — the `id`-narrowing wrapper the HTTP API definition applies to every resource — and `narrowFields`, which narrows any fields the same way, re-apply them; any other schema derived that way from a guarded resource has no guard.

## `string` / `markdown`: blank reads as absent

FHIR R4 forbids an empty value for every primitive, and a strict server rejects a resource holding a `''` or whitespace-only `string` or `markdown`. The spec calls such a value invalid; this client normalizes it instead. One module, `data-types/base/fhir-string.ts` (`FhirString`), holds the rule for both primitives, and every `string` / `markdown` element is built on it. A value is blank when it holds no non-whitespace character.

- **Optional element** (`FhirString.Optional`): a blank value decodes as absent (`null`), like a missing key. `null` encodes as absent.
- **Required element** (`FhirString.Schema`, e.g. `Annotation.text`): a blank value fails decode, since absent is not an option there.
- **Repeating element** (`FhirString.Array`, e.g. `HumanName.given`, `Address.line`): blank items are dropped on decode.
- **`Extension.valueString`**: the registry's `string` schema is `FhirString.BlankAsNull`, so a blank `valueString` decodes as no value instead of failing the enclosing resource.
- **Encoding never writes a blank value.** A decoded value holding a blank string, or a blank array item, fails encode.
- **Non-blank values are not trimmed.** `' a '` round-trips byte for byte.

Consequences:

- **Wire → decoded → wire drops blanks.** `{ "text": "" }` re-encodes as `{}`. Decoded → wire → decoded still holds, and a second pass over normalized wire JSON changes nothing.
- **Read-modify-write cleans the stored resource.** A resource read with a blank element and written back (an update) loses that element.
- **Only `string` and `markdown`.** The other primitives modelled as `Schema.String` (`uri`, `canonical`, `id`, `code`, `base64Binary`, `date`, `dateTime`, `xhtml`) keep their current schemas, and the Bundle envelope (`data-types/resources/bundle.ts`) and `PatientMinimal` are untouched.

## `Observation.status` defaulted to `unknown` when absent

FHIR R4 marks `Observation.status` as required (1..1). Real servers — notably HAPI's public sandbox — nonetheless return hand-entered Observations that omit it, and in a search `Bundle` a single such entry would otherwise fail the decode of the **entire page** (`Bundle.Schema(Observation.Schema)` types `entry.resource` as `Observation | undefined`, so a status-less resource matches neither arm). The client therefore models `status` as `Schema.optionalWith(StatusSchema, { default: () => 'unknown' })`: a **missing/undefined** status decodes to FHIR's own `unknown` sentinel, so the resource (and its Bundle page) survives.

This rescues **absence only**. A status that is present but not a valid code — an unrecognized string, or `null` — still fails decode with a `ParseError`; a bad value is never coerced.

Consequence on the types: because accepting a missing status on decode and the declared Encoded (wire) type are the same side, the schema's Encoded type now marks `status` **optional** (reflected in the `ObservationSchema` annotation, which `Omit`s `status` from `FhirR4.Observation` and re-adds it optional). The **published** contract is unchanged, though: the hand-written `observationJsonSchema` annotation still lists `status` in `required`, and it — not the derived struct — drives the OpenAPI snapshot, so the OpenAPI/drift guard sees no change.

## Medication resource (just-enough, added for the STU3 → R4 bridge)

`Medication` is modeled with its standard R4 fields (`code`, `status`,
`manufacturer`, `form`, `amount`, `ingredient[]`, `batch`) plus the
`DomainResource` extension array, primarily to give `fhir-stu3-as-r4`'s
STU3→R4 transforms a real R4 target.
`Medication.ingredient.item[x]` (CodeableConcept | Reference) is two explicit
optional fields without the at-most-one guard (see
[Choice element at-most-one rule](#choice-element-at-most-one-rule)), so setting
both validates. A `Medication.empty` all-absent default is
exported (alongside `.empty` on `MedicationRequest` / `MedicationDispense` /
`MedicationRequestDispenseRequest` and `IdentifierAndReference.emptyReference`)
for transforms that overlay populated fields onto it. `Quantity.fromSimpleQuantity`
widens a `SimpleQuantity` to a full `Quantity` (brands `code`, adds a null
`comparator`) for the same transforms.

## Reference target-type enforcement (none)

Per FHIR R4 § Reference, every `Reference` element is constrained to specific target types — e.g. `Patient.managingOrganization → Reference(Organization)`, `Observation.subject → Reference(Patient|Group|Device|Location)`. We currently use a single shared `ReferenceSchema` for every reference field, so a payload putting `"reference": "Practitioner/123"` into `Patient.managingOrganization` validates.

To fix: parameterise `Reference` by allowed target types and apply a regex on `reference`. The shared schema also leaves `Reference.type` typed as plain `string` rather than `uri` because conventional FHIR values are bare resource type names ("Patient", "Practitioner") that don't parse as URLs. Identifier.system/Coding.system are tightened to `Schema.URL` (always absolute URIs in the wild); `Attachment.url` stays a string, since R4 lets it be relative (`Binary/<id>`).

## Patient search parameters (subset declared)

Per FHIR R4 § Patient.search, the standard parameters include `_id`, `_lastUpdated`, `name`, `family`, `given`, `identifier`, `address`, `address-city/state/postalcode/country`, `telecom`, `email`, `phone`, `birthdate` (with date prefixes), `gender`, `active`, `deceased`, `general-practitioner`, `organization`, `link`. The `HttpApi` description (and therefore the typed client) declares only: `_count`, `_cursor`, `identifier` (a `token`, passed through as written — built with `TokenSearchParam`, which escapes the reserved characters and comma-joins alternatives; the importer finds the stored Patient an identity names with `identifier=system|value`), `name`, `family`, `given` (FHIR `string` parameters, passed through as written so `a,b` matches either — a literal value is escaped with `StringSearchParam.escape` first: `name` matched against any part of the patient's names, `family` and `given` against that part alone), `gender`, `active`, `birthdate` (one or more of the shared `DateSearchParam` values, comma-joined to match any of them: `DateSearchParam.AnyOf` — see "Date search parameter modelling" below). HFS may support more server-side, but the typed client can't express them.

Implication: a client that looks a patient up by `_id` through the typed client cannot; it reads `Patient/{id}` instead (`GetById`). The string parameters take no modifier (`:exact`, `:contains`), since a key carries its parameter name only.

The SMART apps do not hit this gap, because they do not use the typed client: `fhir-r4-react/smart`'s `fetchPatientPage` / `fetchPatient` issue raw SMART client requests (`Patient?_sort=family&_count=200`, `Patient/{id}`) and decode the answer with `Patient.Schema`. Anything they need beyond what the `HttpApi` declares — here `_sort` — is expressible there without touching this description. The gap above is still real for every consumer that does go through the typed client.

The typed client's search also decodes the whole searchset through `Patient.Schema`: one stored patient the schema refuses, or an `outcome` entry, fails the search for every patient. A page that lists patients for picking reads the search's answer with `fhir-r4/patient-minimal`'s `LoosePatientSearchset.Schema` instead, over its own transport: each entry is read on its own; a match (`search.mode` `match`, or absent) is decoded as a `PatientMinimal`; an `outcome` or `include` entry is left out; and a match that doesn't read, or an entry that is none, is left out and counted (`droppedEntryCount`).

## Observation search parameters (subset declared)

Per FHIR R4 § Observation.search, the standard parameters include `_id`, `_lastUpdated`, `code`, `subject`, `patient`, `encounter`, `date` (with prefixes), `status`, `category`, `identifier`, `performer`, `based-on`, `part-of`, `value-quantity`, `value-string`, `value-concept`, `code-value-quantity`, `component-code`, `component-value-quantity`, etc. The `HttpApi` description declares: `_count`, `_cursor`, `_id`, `identifier`, `status`, `category`, `code`, `subject`, `patient`, `date`, `based-on`, `part-of`.

`status` is narrowed to the `Observation.status` value set (`registered | preliminary | final | amended | corrected | cancelled | entered-in-error | unknown`). `date` is the shared **`DateSearchParam`** value (see "Date search parameter modelling" below), matched by the server against `Observation.effective[x]`. `identifier`, `category`, `code`, `subject`, `patient`, `based-on`, and `part-of` are plain strings passed through as written.

Notably absent: `encounter`, `performer`, and the `value-*` / `component-*` parameters. Every parameter is single-valued.

The SMART viewer reads Observations around the typed client rather than through it: `fhir-r4-react/smart`'s `fetchObservationPage` issues a raw SMART client `Observation?patient=<id>&_sort=date&_count=200` and decodes each entry with `Observation.Schema`, because `_sort` is not declared here. Its sibling `fetchObservationBasedOnOrPartOfPage` does the same narrowed by `based-on` and/or `part-of` (literal `Type/id` references the caller passes), for the observations made against one request or during one event.

## DocumentReference search parameters (subset declared)

Per FHIR R4 § DocumentReference.search, the standard parameters include `_id`, `_lastUpdated`, `patient`, `subject`, `type`, `category`, `status`, `date`, `period`, `author`, `custodian`, `encounter`, `facility`, `setting`, `identifier`, `relatesto`, `relation`, `security-label`, `format`, `contenttype`, `language`, `location`, etc. The `HttpApi` description (and therefore the typed client) declares: `_count`, `_cursor`, `_id`, `identifier`, `category`, `type`, `status`, `date`.

`status` is narrowed to the `DocumentReference.status` value set (`current | superseded | entered-in-error`), so an out-of-set code fails to typecheck. `date` is the shared **`DateSearchParam`** value (see "Date search parameter modelling" below).

Two narrowings remain:

- **No reference-typed parameters.** `patient`, `subject`, `author`, `custodian`, `encounter` are not declared, so the client still cannot ask "the discharge summaries for **this patient**" in one query — it filters by `category`/`type` and reads `subject` off the returned resources.
- **Single value per parameter.** Every `SearchParams` struct in this package is a flat one-value-per-key record, so FHIR's comma-separated OR (`category=a,b`) and repeated-key AND are not modelled.

HFS may support more server-side, but the typed client can't express them — and, per "No drift guard against the HFS server" above, nothing verifies that HFS honours the parameters declared here. That pairing stays hand-checked.

## Date search parameter modelling

`date`-typed search parameters (`DocumentReference.date`, `Patient.birthdate`) share one schema, `DateSearchParam` (`resources/search/date-search-param.ts`), rather than each declaring an ad-hoc string or a bare `DateTime.Utc`. Per FHIR R4 § search.html#date, a `date` search value targets resource elements of type `date`, `dateTime`, `instant`, `Period`, or `Timing`, and a date search is **intrinsically a match against a period** — whatever the precision of the value, and whatever the type of the element it is compared to.

The schema models exactly that. Every value — prefixed or not, complete or partial — decodes to one shape:

```ts
{
  prefix: Prefix
  value: string
  lowerBound: DateTime.Utc
  upperBound: DateTime.Utc
}
```

- `prefix` is the comparison (`eq`/`ne`/`gt`/`lt`/`ge`/`le`/`sa`/`eb`/`ap`), accepted at **any** precision — `ge2026` means "on or after the start of 2026", as the spec intends.
- `value` is the literal exactly as authored, so no precision is invented on the wire: `date=2026-07` is sent as `2026-07`, leaving the server its own range interpretation.
- `lowerBound`/`upperBound` are the period the literal denotes, filled per the spec's rule — the lower bound takes the lowest possible value of every unspecified level (first month, first day, zero-filled time), the upper bound the highest (last month, last day _allowing for leap years_, `23:59:59.999`). So `2026-07` bounds `[2026-07-01T00:00:00.000Z, 2026-07-31T23:59:59.999Z]`, and `2024-02` correctly ends on the 29th.

`Patient.birthdate` takes a list of these values, `DateSearchParam.AnyOf`: each decoded as above, comma-joined on the wire (`1980-02-03,1990-05-06`) to match a resource any one of them matches. Every other `date` parameter takes one value.

Grammar accepted: a 4-digit year, optionally narrowed to year-month, then full date, then a time. Following § search.html#date, **seconds are optional** (`2026-07-27T14:27Z` is valid — the search section departs from the XML Schema dateTime type here), while a timezone stays **required** once a time is present, as in the underlying `dateTime` datatype.

Normalizations and deviations:

- **A prefix-less value re-emits with its implied `eq`.** The spec assumes `eq` when no prefix is given, and the decoded shape always materializes one, so `2026-07` encodes back as `eq2026-07`. Same query, spelled explicitly.
- **Leap seconds collapse.** FHIR's grammar admits second `60`, which POSIX time cannot represent; such a value is accepted and both its bounds are pinned to the last representable instant of that minute (`…:59.999`).
- **Timezone-less times are rejected.** § search.html#date only _recommends_ a timezone when a time is present (and § 47 says a server should then assume its local zone), but the `dateTime` datatype grammar requires one, and bounds cannot be resolved to UTC without it. Spell the zone explicitly.
- **Dates are bounded in UTC.** Per § 46, dates carry no timezone and none should be considered, so a year/month/day value bounds in UTC rather than any local zone.

## DocumentReference choice / required modeling

`DocumentReference` has no `choice[x]` elements, so the choice-element rule above does not apply to it. Its modifier-required `status` (`current | superseded | entered-in-error`) is modeled as a plain required `Schema.Literal` (no `unknown`-default rescue like `Observation.status`, since HFS serves it reliably). `content` is `1..*` in the spec; the client models it as a plain (non-optional) array, so its presence is required on both the decoded and wire sides, but the array's non-emptiness (`min 1`) is **not** enforced — a payload with `content: []` validates. The `content.attachment` and `relatesTo.code`/`relatesTo.target` required sub-elements are likewise modeled as required (non-nullable) fields.

## DiagnosticReport search parameters (subset declared)

Per FHIR R4 § DiagnosticReport.search, the standard parameters include `_id`, `_lastUpdated`, `patient`, `subject`, `encounter`, `code`, `category`, `status`, `date` (with prefixes), `issued`, `identifier`, `performer`, `result`, `results-interpreter`, `specimen`, `conclusion`, `media`, `based-on`. The `HttpApi` description (and therefore the typed client) declares: `_count`, `_cursor`, `_id`, `identifier`, `category`, `code`, `status`, `subject`, `date`.

`status` is narrowed to the `DiagnosticReport.status` value set, so an out-of-set code fails to typecheck. `date` is the shared **`DateSearchParam`** value (see "Date search parameter modelling" below) and maps to `effective[x]`, as the spec defines it. `subject` is the one reference-typed parameter declared on any resource here — the literal `Patient/<id>` string a patient's lab reports are gathered by (the same `subject=` search the server's `$everything` runs). `patient`, `performer`, `result` and the rest of the reference parameters are not declared, and every parameter is single-valued (see the DocumentReference narrowings above).

## Practitioner search parameters (subset declared)

Per FHIR R4 § Practitioner.search, the standard parameters include `_id`, `_lastUpdated`, `identifier`, `name`, `family`, `given`, `phonetic`, `telecom`, `email`, `phone`, `address` and its parts, `gender`, `active`, `communication`. The `HttpApi` description declares: `_count`, `_cursor`, `_id`, `identifier`, `name`, `family`, `given`. `name` is a FHIR `string` parameter matched against any part of the practitioner's names, and `family` and `given` against that part alone, each passed through as written (a literal value is escaped with `StringSearchParam.escape` first); the rest are not declared, so a client looking a practitioner up by licence number goes through `identifier` (the `system|value` form) rather than a dedicated parameter.

## Organization search parameters (subset declared)

Per FHIR R4 § Organization.search, the standard parameters include `_id`, `_lastUpdated`, `identifier`, `name`, `phonetic`, `active`, `type`, `address` and its parts (`address-city`, `address-state`, `address-postalcode`, `address-country`, `address-use`), `partof`, `endpoint`. The `HttpApi` description declares: `_count`, `_cursor`, `_id`, `identifier`, `name`, `address`. `name` is a FHIR `string` parameter matched against the organization's `name` and each `alias`, and `address` against any part of any of its addresses, each passed through as written (a literal value is escaped with `StringSearchParam.escape` first). `identifier` is a `token`, passed through as written, so a pharmacy or lab is looked up by its store or licence number in the `system|value` form.

Notably absent: `active`, `type`, `partof`, `endpoint`, `phonetic` and the `address-*` parts.

## Organization choice / required / backbone modeling

`Organization` has no choice elements and no required fields beyond `resourceType`. Typed: `identifier` (Identifier[]), `active` (boolean), `type` (CodeableConcept[]), `name` (`FhirString`), `alias` (`FhirString` array), `telecom` (ContactPoint[]), `address` (Address[]), `partOf` (Reference), `endpoint` (Reference[]). `Organization.contact` is a backbone element (`organization-contact.ts`) with optional `purpose` (CodeableConcept), `name` (HumanName), `telecom` (ContactPoint[]) and `address` (Address).

None of the resource's invariants is enforced: `org-1` (an organization has a `name` or an `identifier`) validates a payload with neither, and `org-2` / `org-3` (no `home` use on an `address` or `telecom`) validate one with it.

## DiagnosticReport / Practitioner choice / required modeling

`DiagnosticReport.effective[x]` is `dateTime | Period`, modeled the same way as `Observation.effective[x]` (both slots optional, at most one populated — see above). Its required `status` (the ten-code `DiagnosticReport.status` value set) and `code` are modeled as plain required fields, with no `unknown`-default rescue for `status`: an absent status fails the decode. `media.link` is likewise required. `Practitioner` has no choice elements and no required fields beyond `resourceType`; its `qualification.code` is modeled as required, per the spec's 1..1.

## MedicationRequest / MedicationDispense search parameters (paging and identifier declared)

Per FHIR R4, `MedicationRequest.search` and `MedicationDispense.search` define parameters such as `_id`, `_lastUpdated`, `code`, `subject`, `patient`, `encounter`/`context`, `status`, `intent` (request only), `authoredon` / `whenprepared` / `whenhandedover` (with date prefixes), `identifier`, `medication`, and `prescription` (dispense only). The `HttpApi` description declares `_count`, `_cursor` and `identifier` (a `token`, passed through as written) only. HFS indexes the full R4 parameter set server-side (e.g. `MedicationRequest.subject` feeds Patient `$everything`), but the typed client can't express the other filters. Adding `subject`/`patient`/`code`/`status` would unlock the canonical medication workflows.

## MedicationStatement search parameters (subset declared)

Per FHIR R4 § MedicationStatement.search, the standard parameters include `_id`, `_lastUpdated`, `identifier`, `status`, `category`, `code`, `medication`, `subject`, `patient`, `context`, `effective` (with date prefixes), `part-of`, and `source`. The `HttpApi` description (and therefore the typed client) declares: `_count`, `_cursor`, `_id`, `identifier`, `status`, `category`, `code`, `medication`, `subject`, `patient`, `effective`, `source`.

`status` is narrowed to the `MedicationStatement.status` value set (`active | completed | entered-in-error | intended | stopped | on-hold | unknown | not-taken`). `effective` is one shared **`DateSearchParam`** value (see "Date search parameter modelling" above), matched by the server against `effective[x]`. `identifier`, `category` and `code` (tokens) and `medication`, `subject`, `patient` and `source` (references) are plain strings passed through as written, so several values comma-joined reach the server as one parameter matching any of them. Following the spec's expressions, `code` matches only `medicationCodeableConcept` and `medication` only `medicationReference`, so `code` does not find a statement that names its drug through a `Medication`. `source` matches `informationSource`, which tells a statement the patient made themselves (`source=Patient/<id>`) from one a clinician recorded.

Notably absent: `context` (the encounter, which no other resource here declares either) and `part-of`.

## MedicationStatement choice / required modeling

Required `status` and `subject` are modeled as plain required fields, with no `unknown`-default rescue for `status`. `medication[x]` (CodeableConcept | Reference) and `effective[x]` (dateTime | Period) are choice elements with at most one populated slot each (see "Choice element at-most-one rule" above), and `medication[x]` is not required (see its remaining gaps there). Typed: `identifier` (Identifier[]); `basedOn`, `partOf`, `derivedFrom`, `reasonReference` (Reference[]); `statusReason`, `reasonCode` (CodeableConcept[]); `category` (CodeableConcept); `context`, `informationSource` (Reference); `dateAsserted` (a `dateTime`, decoded to a `DateTime.Utc`); `note` (Annotation[]); `dosage` (Dosage[]). `MedicationStatement` has no backbone elements.

## `POST /` batch bundle (endpoint + persist client)

The `HttpApi` declares the FHIR `POST /` bundle-submit endpoint (`Bundle.Submit` in the typed client). The endpoint accepts a `Bundle{ type: 'batch' | 'transaction' }` and returns a `Bundle{ type: 'batch-response' | 'transaction-response' }` with a per-entry `response.status` (and, for reads, a `resource`). The endpoint lives at bare `/`, the FHIR base (see "The `HttpApi` is base-relative" above).

The helpers that submit a bundle, and what they share:

- **`persistBatchBundle(resources)`** (in `fhir-r4/clients`) is the batch counterpart of `persistResources`: one `POST /` submission carrying N PUT entries, one round trip per batch. It reports the **whole** per-entry result as `EntryOutcome.Type[]` — one per resource handed in, at its position, carrying the echoed status, whether it succeeded (`ok`), and any diagnostics parsed from the entry's `response.outcome` OperationOutcome (`EntryOutcome.Issue[]`: `severity`/`code`/`text`). The bundle carries one entry per `Type/id`: a resource named twice is submitted once, as its last occurrence (what two PUTs in turn would leave), and both positions get that entry's outcome. An error answer to the whole bundle (a refused transaction, a proxy's `502`, an auth layer's `401`) gives every submitted resource that answer's `"NNN Text"` status and its body's issues: the OperationOutcome's when the body is one, else one issue carrying the body as text. The endpoint declares no refusal statuses, only its success, `Forbidden`, `ServiceUnavailable` and a `400` whose body it reads as text (every `HttpApi` already claims `400` for Effect's `HttpApiDecodeError`, which a FHIR server's body would fail), so every non-2xx reaches the sink with its status; a declared error whose body did not decode would lose it. When nothing was sent (a resource that does not encode, a request that could not be made: its body did not encode or its url is not one), every resource is attributed to that one cause under the `HttpStatus.NOT_SENT_STATUS` sentinel; the payload is encoded ahead of the submit, as the endpoint encodes it, so a `ParseError` from the submit is always its answer's. When the server said nothing readable (a request that got no answer, a `2xx` whose body is not a response bundle), every resource is attributed to that one cause under the `HttpStatus.NO_RESPONSE_STATUS` sentinel; a truncated response yields the same sentinel with no issues. A transport failure stays `HttpStatus.NO_RESPONSE_STATUS`: it does not say whether the request reached the server. Every resource handed in carries an id (`FhirResourceWithId`), the one its entry is PUT to. Since the outcomes are aligned with the input, a caller handing in several groups' resources splits them back by each group's length. It is the write sink of the synthetic data loader, whose results view groups the outcomes by status. `persistResources` (one PUT per resource with per-resource retries) reports only failures, as `ResourceWriteFailure[]`.
- **`persistTransactionBundle(resources)`** (same package) is the same submission as a `transaction` Bundle: the server applies every entry or none (HFS on SQLite runs it in one `BEGIN IMMEDIATE` transaction; `fhir-r4-rust`'s `batch_bundle_at_base` tests pin a refused entry landing nothing), and it reports the same `EntryOutcome.Type[]`, every entry failed under the refusal's status and issues when the bundle did not land (HFS refuses a transaction with a refused entry as a `400` and one OperationOutcome, which the same tests pin). Since the bundle lands whole, a `2xx` answer says every entry landed: a `2xx` whose body cannot be read gives every entry that status as a success, and an entry the `transaction-response` holds no response for gets `200 OK`, where a batch's would get `HttpStatus.NO_RESPONSE_STATUS`. A `202 Accepted` says only that the server took the bundle to carry out later, so every entry gets `HttpStatus.NO_RESPONSE_STATUS`. It is the importer's Import of its plan: one write whose records reference each other across formats and whose merges into existing records must land with the records that point at them. The span both share, `fhir.persist.bundle`, is tagged `fhir.persist.bundle_type` with `batch` or `transaction`.
- **`persistBatchBundleOrFail(resources)`** (same package) is the same write for a caller with no results view: it succeeds with every `EntryOutcome.Type` when each entry is a 2xx, and otherwise fails with `BatchEntriesRejected` — `rejected` (each non-2xx resource's outcome: target, status and issues, in the order handed in), `submittedCount` (how many resources it was handed), and a `message` naming each rejected entry as `Type/id (status)`. An error answer to the whole bundle, a refusal included, rejects every entry under that answer's status, a round trip with nothing readable (transport included) under `HttpStatus.NO_RESPONSE_STATUS`, and a bundle never sent under `HttpStatus.NOT_SENT_STATUS`. Entries are PUT to the ids they carry, so a caller that mints ids once and resubmits the same resources on failure overwrites what landed rather than duplicating it. A SMART app reaches it through `fhir-r4-react/smart`'s `smartHttpClientLayer`.
- **`readInBatch(literalReferences)`** (same package) reads several resources in one `POST /` batch of GET entries, each `<Type>/<id>`, and gives the resource stored under each at its position, decoded through `StoredResourceSchema`, or `None` where the server answers `404` or `410`. Any other non-2xx entry, or one the response holds no entry for (`HttpStatus.NO_RESPONSE_STATUS`), fails the whole call with `BatchReadRejected`, and a read answered with a resource stored under another literal reference fails it with `BatchReadAnsweredAnotherResource`. An answer that is not a stored resource (a `ParseError`) or a failure to submit the batch fails it too. Nothing is sent for no reads.
- **`normalizedFieldsOf(resource)`** and **`encodedFieldsOf(resource)`** (same package) are a resource's top-level fields by name: as `normalizedEncode` writes them (no `id`, no server-managed `meta`), and as its schema encodes them (`id` and `meta` included). Each is `None` when the encode is not an object, so a caller decides what a failure means. The importer's gap rule diffs the normalized fields of an import resource and a stored record with `diffJson`; a stored record as the import's changes leave it is built from the encoded ones.
- **`IdentifierUnion`** (same package): **`union(carried, resources)`** keeps `carried` and adds each qualified identifier of each of `resources` it does not carry yet, in order, two identifiers being one when a token search finds them by the same `system|value` (`TokenSearchParam.fromQualifiedIdentifier`); **`missingFrom(carried, resource)`** is the qualified identifiers `resource` carries that `carried` lacks, each once. It is how a record's resource carries the identifiers of every record taken to be about the same entity.

One shape narrowing on this client:

- **The endpoint's entry `resource` type is `Schema.Any`, not the FHIR union.** Modeling `Bundle{entry.resource}` as `FhirResourceSchema` (the discriminated union of every domain resource) exploded the inferred client type past TS's serialize limit ("inferred type … exceeds the maximum length" on `FhirR4ResourcesHttpApiClient`). Every in-slice caller inspects a response by `entry.response.status` and decodes any returned `entry.resource` through `FhirResourceSchema` separately when it needs the typed shape, so the loose entry-body type never reaches a caller as truth.

## Create and versioned update of any type (`ResourceWrite`, outside the `HttpApi`)

The `HttpApi` declares a per-type `Create` (`POST`, only a `503` error declared) and `Update` (`PUT /:id`, `200 | 201`), with no headers and no `412`. `fhir-r4/clients`' `ResourceWrite` writes one resource of **any** R4 type as the JSON it is, over the `HttpClient` in the context, with base-relative URLs: `create` is `POST <type>`, `update` is `PUT <type>/<id>` with `If-Match: W/"<versionId>"` (FHIR R4 §3.1.0.5.1, version-aware updates), both with `Prefer: return=representation` and a `application/fhir+json` body. The answer's `id` and `meta.versionId` are read through `Resource.fields` narrowed to a record with an id; a `412` fails as `precondition-failed`, any other error status as `error-status` with its `OperationOutcome`'s text (`operationOutcomeTextOf`), no answer as `unreachable`, and a `2xx` whose body is not such a record as `accepted-unreadable`. A server that ignores `Prefer` and answers a write with no body is reported that way even though the write landed. `fhir-r4-react/smart`'s `SmartClient` exposes both as `create` and `update`.

## `$everything` declared for Patient only (matches the server)

The `HttpApi` declares `GET /Patient/{id}/$everything` (with `_count`, returning a `Bundle`) on the Patient group only — added via `buildEverythingEndpoint` in `patient.ts`, not by `buildDomainResourceHttpApiGroup`. This matches the server, which implements the operation for Patient only. A resource that gains a server-side `$everything` later opts in with one `.add(buildEverythingEndpoint(...))` line.

What the server actually returns for `Patient/{id}/$everything` — which related types it gathers, and how (an indexed, server-side, fully-paged `subject=` search per type) — is server behaviour and lives in the fhir-r4-rust [Capability Statement](../../../../apps/host/wildflower-server/fhir-r4-rust/docs/Capability%20Statement.md), not here.

## Patient invariant `pat-1` not enforced

FHIR R4 invariant `pat-1` on `Patient.contact` requires at least one of `name`, `telecom`, `address`, `organization` to be present. We do not enforce this; an empty contact backbone validates.

## `Age` and `Duration` invariants not enforced

FHIR R4 invariant `drt-1` on `Duration` reads "There SHALL be a code if there is a value and it SHALL be an expression of time. If system is present, it SHALL be UCUM."; `age-1` on `Age` reads the same and adds "If value is present, it SHALL be positive." We enforce neither: `Age.Schema` is `Quantity.Schema` under Age's name and `Duration.Schema` has Quantity's shape, so any Quantity decodes as either. Both are reachable through choice slots, where a refinement failure fails the whole enclosing resource (see `positiveInt` under "Unregistered choice-element datatypes").

## Patient.communication / Patient.contact wire shape (fixed)

These are now serialized as "absent or non-empty array" matching every other `0..*` field on Patient (was previously `null` or array).

## Bundle entry sub-elements (typed)

`Bundle.entry.request`, `Bundle.entry.response`, `Bundle.entry.search`, `Bundle.entry.link`, and top-level `Bundle.link` are now typed as proper BackboneElement structs (`request.method` is the HTTP-verb enum, `search.mode` is `match|include|outcome`, etc.). `Bundle.signature` passes through unread (`PermissivePassthrough`).

`Bundle.entry.response.outcome` is typed as a **minimal `OperationOutcome`** — `resourceType` plus `issue[]` (`severity`/`code`/`diagnostics`/`details.text`), the fields a batch-response's per-entry diagnostics carry, and the body a refused Bundle is answered with, which `persistBatchBundle` decodes from the error response itself. It is modeled only as far as `persistBatchBundle` needs to render those messages; the spec's coded value sets for `severity`/`code` stay `Schema.String` (the server's exact token), and `OperationOutcome` is **not** a member of `FhirResourceSchema` — it is never stored on its own. This matches FHIR R4, which types `Bundle.entry.response.outcome` as any `Resource`.

## Searches indexed by resource type

`fhir-r4/clients`' `search-by-type.ts` holds one table, keyed by every resource type whose search parameters declare `identifier` (`SearchableResourceType`: every domain group but `Binary` and `Provenance`, which R4 gives no `identifier` element, derived from the typed client, so a type that gains `identifier` fails to compile until it has its row), of each type's `POST <Type>/_search`. A caller names the type rather than matching over types, and the matches come back as that type:

- **`searchAnyOf(resourceType, values, searchPage)`** — every stored resource any of the values finds, each once: one search per chunk of 500 values (`OR_VALUES_PER_SEARCH`), the chunks one after another, each the page `searchPage` builds from the chunk with `_count=1000`, the most HFS gives in one page, followed page by page to the last (`searchEveryPage`). The chunks keep each comma-joined value well under the 1000 values HFS's SQLite backend fails at: it nests one `OR` per value, and SQLite refuses an expression deeper than 1000. A resource two chunks find is given once, by its `Type/id`.
- **`searchByIdentifiers(resourceType, identifiers)`** — every stored resource carrying any of the qualified identifiers: a `searchAnyOf` whose every search is a `POST <Type>/_search` with `identifier` the chunk's identifiers as one `TokenSearchParam.anyOf` value. It posts rather than gets because a search for hundreds of identifiers does not fit in a URL.
- **`searchAllOfType(resourceType, { pageSize })`** — every stored resource of the type, `pageSize` to a page, followed page by page to the last (`searchEveryPage`).
- **`searchPagesOfType(resourceType, { pageSize, pageLimit, where })`** — the same list read up to `pageLimit` pages (`searchAllPages`), with `truncated` when there are more matches than were read: what a picker offers as it is, said to be cut off. `where` (`ListedWhere`) narrows it by any of the type's own search parameters (a Patient's `name`, `birthdate`, `identifier`), sent with every page.
- **`searchPageOfType(resourceType, { pageSize, pageToken, where })`** — one page of the same list, narrowed by `where` as above, the first for no token, with the token of the page after it (`None` on the last, and when the client can't ask for the next) and `truncated` when there are more matches than the page's, whether or not there is a token to read them by: for a list read a page at a time as it scrolls.

Each later page is the same `POST` with the `_cursor` the previous page's `next` link carries (see "Cursors are opaque server state" below).

## Record matching (`$match`, client side)

HFS has no `$match` operation, so `fhir-r4/clients`' `ResourceMatch.search(queries, options)` implements one behind the same shape, for every searchable type rather than Patient alone: queries in (`MatchQuery`: a resource's type, its qualified identifiers, and the resource itself when the query is built from a decoded resource rather than a logical reference), and for each query, in the order given, its search result (`ResourceMatch.SearchResult`): its **exact matches** (`ExactMatches`, the stored resources found by identifier), its **fuzzy matches** (`FuzzyMatches`, the stored resources found by name, each with what it is a match on, which gives it a grade from the `match-grade` extension's value set, best grade first), both (`ExactAndFuzzyMatches`), or `NothingFound`. Both only when every exact match is evidently another entity than the query's resource. `onlyCertainMatches` stops the match after the identifier stage. The operation's `count` parameter is not modelled.

`ResourceMatch.searchExactly(queries)` is the identifier stage alone, for a caller that only ever wants what an identifier names: for each query, in the order given, the stored resources carrying any of its identifiers, each once, with no grade and no name stage. `search` runs its identifier stage through it, so the two give a query the same exact matches.

A match runs in two stages:

1. **By identifier**, for every searchable type: one `searchByIdentifiers` per resource type carries every identifier of every query of that type, the types four at a time. A stored resource carrying one of a query's qualified identifiers (`system` and `value` equal) is its exact match; a hit goes to every query whose identifiers it carries, and to no query when it carries none of them. `gradeCandidatesByIdentifier({ query, candidatesCarryingIdentifier, storedUnderDerivedId, patientOfQuery })` gives each exact match its basis (`MatchBasis.ByIdentifier`), and the stored resource a caller read under the id derived from the query's identifier (`localResourceId`) too, when it is none of them. The basis holds four facts. How many stored resources answer (`recordsWithIdentifier`), one there is evidence against among them. What its names agree with the query's resource on by its type's name-matching rule (`nameAgreement`, below; `None` for a type with no rule). What says the two are different entities (`evidenceOfDifferentEntities`, an `EvidenceOfDifferentEntities`): `BirthDatesAtOdds` for a Patient born on another day than the query's (a Patient that states no birth date is born on no day known to differ), `NamesAtOdds` for a Patient or Practitioner whose names are at odds with the query's (`HumanName.areNamesAtOdds`: each states a name with a family name, and no name of one could be the other's), or `PatientsAtOdds` for a record of a patient evidently another than the query's: the stored Patient it names was matched to the query's patient and is evidently a different entity, or it names none of those matched and is written differently. A patient match that is only `possible` is no such evidence. And, for two records that each name a patient, how sure it is that the two patients are one (`gradeOfPatientMatch`): the worst grade among the stored Patients matched to the query's patient that the stored record names. Both patient facts are read from what the caller knows of the patient the query names (`PatientOfQuery`). `MatchedTo { storedPatients }` gives the stored Patients matched to that patient. With `NotCompared`, no match's patient is compared. With `OneOfSeveral`, the caller cannot tell which of several patients the query names, and `gradeOfPatientMatch` is `possible` for every match. A patient is named by a literal or by a qualified identifier, with or without a `type` beside it (`PatientSubject`). `MatchBasis.gradeOf` reads the grade off them, the first of these that holds: evidence of different entities is `possible`; the only stored resource that answers is `certain`, whatever the names say; one of several whose family and given names agree is `probable`; any other one of several is `possible`, since an entity has one record on the server and the identifier alone does not say which of them it is. Then a record is graded no better than `gradeOfPatientMatch`: a record is never more surely one entity's than its patient is. Sources reuse numbers, so an identifier in common does not make two people, or two people's records, one. A query with no qualified identifier, and a type with no identifier search (`Binary`, `Provenance`), has no exact match and sends nothing. A query with an exact match that may be its entity stops here.
2. **By name**, for a query that carries a resource saying enough to be compared by name, of a type with a name-matching rule, that nothing found by identifier may be the entity of: nothing was found, or every exact match is evidently another entity than its resource (`EvidenceOfDifferentEntities.betweenResources`: two Patients born on different days, or two people whose names are at odds). Sources reuse numbers, so a Patient whose number is a stranger's on the server is still looked for by name; a name candidate that is one of her exact matches is not given twice. Each type with a rule is a row of `human-name-matching.ts`' `rulesByType`: how the stage searches the type's name candidates, the stored resources worth comparing by name (`searchNameCandidates`), whether a query's resource says enough to be compared (`canCompareByName`: each needs a name with a family name, `HumanName.hasComparable`), and what the names of a candidate agree with the query's resource on (`nameAgreement`). One search set per type covers every query of the type that reached this stage, through `searchAnyOf` (a chunk of values at a time, every page), the types four at a time; every candidate is compared client side with each such query, and one whose names agree on nothing is dropped; the rest are the query's fuzzy matches. Only Patient and Practitioner have a row; every other type is matched by identifier only.
   - **Patient**: two searches, their finds joined. `birthdate` ORing the queries' distinct birth dates (`DateSearchParam.AnyOf`), no name sent, which finds every stored Patient born on one of those days however they are named. And `name` ORing the distinct words of the queries' family names, as for a Practitioner below, which finds the stored Patients who state no birth date and those a query with none may be; one named only as text is not found by it.
   - **Practitioner**: `name` ORing the distinct words of the queries' family names, as the comparison reads them (lower-cased, without diacritics; `HumanName.familySearchWordsOf`), without doctor's titles, credentials, generational suffixes and initials (one letter of a script without case is a name), each escaped (`StringSearchParam.anyOf`). Given names are not sent: two Practitioners' names agree on nothing unless their family names are equal. A query with no such word sends nothing for itself, and is graded only against what the other queries' words find. HFS indexes a name's family, each given name and its text as separate values, folded to lower case without accents, and a `name` value finds a resource when any of them starts with it: `brown` finds the family names "Brown" and "Browning", but not a stored practitioner whose name is written only as text ("DR J BROWN"), which is then no name candidate unless another of its names is found.

What two resources' names agree on (`HumanNameAgreement.Type`), and the grade a match by name only takes on it (`MatchBasis.ByNameOnly`):

- **Patient** (`Patient.nameAgreementBetween`, which reads the names alone), compared unless both state a birth date and the two differ. Born on the same day (`Patient.areBornOnSameDay`): `FamilyAndGiven` (`probable`) when the family names are equal and the query has at least one given name, every one among the stored resource's; `FamilyOnly` (`possible`) when the family names are equal and the given names are not so covered (or the query has none); `GivenOnly` (`possible`) when the family names differ and any given name of the query is among the stored resource's. When either states no birth date, they agree on both names or on nothing, whichever of the two states more given names: that is `FamilyAndGivenUndated`, `possible` wherever it is graded, so it is offered and never presumed.
- **Practitioner** (`Practitioner.nameAgreementBetween`): `FamilyAndGiven` (`probable`) when the family names are equal and the query has at least one given name, every one among the stored resource's; `FamilyOnly` (`possible`) when the family names are equal and the query has no given name ("Dr. Smith"), or the first given names share an initial (`J` and `Jonathan`).
- **`certainly-not`** is in the grade type for fidelity to the value set; nothing gives it.

Names compare as `HumanName.partsOf` reads them, then decomposed to NFD with combining marks dropped and lower-cased; any name of the query may match any name of the stored resource, the best grade winning. Only the family and given names compare: the titles, credentials and suffixes `partsOf` reads into `prefix` and `suffix` do not, and neither do the name's own `prefix` and `suffix`. `partsOf` reads a name's `family` and `given` when it states either, its whitespace collapsed and the `Dr`, `Dr.` or `Doctor` titles leading each read as prefix, else its `text` (`HumanName.partsOfText`), keeping each word as written. Titles, credentials and suffixes are recognised whatever their case: a title with or without the dot ending it (the dotted initials "D.R." are not one), a credential (`MD`, `RPh`, `PharmD` and the like) or a generational suffix (`Jr`, `Sr`, `II`, `III`, `IV`) whatever its dots (`M.D.`). A name with only `text` first loses the parts trailing it after a comma that hold only titles, credentials and suffixes: "John Smith, MD, PhD" and "John Smith, Dr." read as "John Smith", "Smith, John, RPh" and "Smith, John, Jr" as "Smith, John". An empty part ("John Smith,") is dropped too. What is left is read family first when it has exactly one comma, the titles leading either side and the titles, credentials and suffixes trailing the given names dropped: "Schmitt, John Jacob", "Schmitt, Dr. John", "Schmitt, John Jr", "Smith, John Dr."; the comma, not a title, ends the family name there. Any other text has its commas read as spaces, its leading titles and its trailing titles, credentials and suffixes dropped ("DR J BROWN MD", "John Smith Dr"), and is split by the first title left among its words: the family name before it, the given names after it ("OSEI DR. KWAME" has family name "OSEI" and given name "KWAME"). Text with no such title is read as given names then a family name, its last word ("John Smith Jr" has family name "Smith"). A name with no family name is not compared. There is no fuzzy or phonetic matching. Two records' names are **at odds** (`HumanName.areNamesAtOdds`) when none of one's could name the person any of the other's does. Two names could when the words of one family name could all be among the other's ("Banks" and "Banks-Ashford", "Cruz" and "de la Cruz") and the same of their given names, a word parted by a space, hyphen or dot, its other punctuation, titles, credentials and generational suffixes left out, and an initial standing for a word it starts. Two that each state a generational suffix, and none in common, could not ("John Smith Jr" and "John Smith Sr"). So "Tyra Banks" is at odds with "Nadia Banks" and with "Tyra Okafor", and not with "Tyra Belle Banks", "T. Banks" or "Banks". A record named only as `text` is at odds with nobody, since which of its words is the family name is a guess; a `text` that agrees, beside a structured name, says that the two may be one. Any failed search fails the match: it is never "no match".

One name **covers** another (`HumanName.isCoveredBy(name, coveringName)`) when it says no more of who the person is than the other, its titles and generational suffixes included. Both state a family name, the family names are equal and the name's given names are the first of the other's, or all of them. The two are read fully (`partsReadFullyOf`, in `human-name-parts.ts`): as `partsOf` reads them, with the titles, credentials and generational suffixes trailing `family` and `given` read out of the name too ("HALLORAN MD", "SIMON Jr"), then folded as any two names are (lower-cased, without diacritics, single-spaced). Name matching keeps `partsOf`, where a structured given name "MD" stays a given name. Their `use` and `period` are the same (absent equal to absent), or the name states neither and the other is a name in use now: its `use` absent, `usual` or `official`, its `period` with no `end`; a current name is never covered by a maiden, old, nickname, temporary or anonymous name, nor by one whose period has ended. And of the words written around them, their `prefix` and `suffix` and those read out of their parts, every title the name carries (every prefix is one) is one the other carries, or the other carries no title, and the same for generational suffixes, compared ignoring case, diacritics and dots; credentials say nothing here and any two fold together ("MD" and "PhD"). So "Dr Tyra Banks" is covered by "Tyra Belle Banks", which takes "Dr", but "Mrs Dr Tyra Banks" is not covered by "Mrs Tyra Belle Banks", nor "Dr Prof Tyra Banks" by "Dr Tyra Belle Banks", and "Mr" and "Mrs", or "Sr" and "Jr", stay apart. "Nadia Okafor" is covered by "NADIA TOBY OKAFOR"; "TOBY OKAFOR" is not, since `TOBY` is not the other's first given name; "John Smith Sr" and "John Smith Jr" cover neither. Two names equal but for their `text`, prefixes and suffixes, those written in their parts included ("DR. SIMON HALLORAN" and "SIMON HALLORAN"), cover each other when neither carries a title or generational suffix the other lacks while the other has one of that kind. A name with no family name neither covers nor is covered, even when its `text` reads as one. `HumanName.combinedNamesOf(names)` keeps the names no other covers, in their order (of two that cover each other, the earlier). Each stands as written but for its casing, titles and credentials in its own parts included, and each name covered, in order, is folded into the first name standing that still covers it once the earlier ones are folded in (`HumanName.withPrefixesAndSuffixesOf`), so a name covered by two names that stand gives those words to the first, and its casing to both. `HumanName.withDetailOf` does both for one pair of names. Folding adds the covered name's credentials the standing name lacks, and its titles and generational suffixes only when the standing name carries none of that kind, after its own `prefix` or `suffix`, once each and as first written (case, diacritics and dots ignored: "Dr", "DR."; "M.D.", "MD"). A name covered that no standing name still covers stands as well, in its own place, so "John Smith" beside "John Smith Jr" and "John Smith Sr" folds into one of them and the other stays apart. The names standing are combined again until none covers another. `HumanName.combinedNamesOf` also writes each word of the standing name's family and given names, titles and `text` in the casing that says the most of those it and the names it covers write, unless that would drop an accent. A word in mixed case says something, and more for each capital inside it; so does one in small letters in a name that is in mixed case. Any other, a word in capitals or one of a name wholly in small letters, says nothing. So "John" stands over "JOHN", "van Damme" over "VAN DAMME" and "McDonald" over "Mcdonald", while "van" and "Van" say as much as each other, as do "john doe" and "JOHN DOE", and the standing name's stays. A word with capitals side by side ("McDONALD") counts none of those inside it. "JOHN DOE" and "John Doe" combine into "John Doe", whichever comes first. No casing is made up, so a word only the standing name has stays as written ("NADIA TOBY OKAFOR" and "Nadia Okafor" give "Nadia TOBY Okafor"), and so do credentials and generational suffixes ("MD", "III"). A standing name's `text` is otherwise as written, so `text` may not mention a word folded in. The importer combines the names of incoming records said to be one this way.

### Records not yet stored, against each other

`matchingPairsAmong(items)` finds which Patients, and which Practitioners, of a list are a match of each other. An item is anything that holds a `resource`; none is stored yet. It asks the server nothing. Each matching pair comes once, in the order of `items`, as a `MatchingPair` `{ pair, basis }` holding the items themselves; its grade is `MatchBasis.gradeOf`'s, as for a stored resource.

- Two that share a qualified identifier are a match by identifier (`MatchBasis.ByIdentifier`). `recordsWithIdentifier` is 1: the store should hold one record of a person, but these are not stored yet, and several sources may each have one of the same person, so a third with the number says nothing against the two. With nothing at odds the pair is `certain`; born on different days, or with names at odds, it is `possible`. No patient is compared.
- Any other two whose names agree by their type's rule are a match by name only (`MatchBasis.ByNameOnly`). A rule can read one way only, as "Tyra Banks" is covered by "Tyra Belle Banks" and not the other way round, so it is asked both ways and the most agreement stands.

As against the store, a resource's **candidates** are those found worth comparing with it, and only they are graded. Here they are those that share a **candidate lookup key** with it: an identifier, or what its type's rule gives (`HumanNameMatching.candidateLookupKeysOf`), each family name as it compares and a Patient's birth date. Two whose names agree on anything share one, so no match is missed. No other type is compared.

## Cursors are opaque server state

`_cursor` is declared as a plain string in every resource's `SearchParams`; the server (HFS) mints and interprets it, writing it into a searchset's `next` link. The client treats it as opaque and never constructs one. A `next` link with no `_cursor` in it (`NextLinkWithoutCursor`) says there are more matches the client has no way to ask for. A search whose every match counts fails on one (`searchEveryPage`, and what reads through it); a list offered as it is says it is `truncated` (`searchPagesOfType`, `searchPageOfType`). SmartHealthIT names its pages that way, by `_getpages`, as HFS does by `_offset` for a search sorted by several keys, which no `SearchParams` can ask for.

## Binary inherits DomainResource (TODO)

Per FHIR R4 § Binary, the resource explicitly _does not_ extend `DomainResource` — it has no extensions, contained, or narrative. Today we extend `DomainResource.fields`, so a payload with a `text` (Narrative) on Binary will validate. Tracked separately; see GitHub issues.

## Unregistered choice-element datatypes (`value[x]` / `effective[x]`)

The fhir-r4 datatype registry (`slices/fhir/fhir-r4/src/data-types/base/datatype-registry.ts`) ships wire schemas for a subset of FHIR R4 `Datatype.Name` — primitives (`boolean`, `canonical`, `date`, `dateTime`, `decimal`, `id`, `instant`, `integer`, `positiveInt`, `string`, `time`, `uri`, `url`) plus complex (`Address`, `Age`, `Annotation`, `Attachment`, `CodeableConcept`, `Coding`, `ContactPoint`, `Duration`, `HumanName`, `Identifier`, `Meta`, `Period`, `Quantity`, `Range`, `Ratio`, `Reference`, `SampledData`, `SimpleQuantity`, `Timing`). Any `value[x]` or `effective[x]` slot whose datatype is **not** registered (e.g. `valueMoney`, `valueSignature`, `valueDistance`, `valueCount`, `valueBase64Binary`, `valueCode`, `valueMarkdown`, `valueOid`, `valueUuid`, `valueUnsignedInt`, …) behaves as follows on the wire:

- **Decode**: any wire content for an unregistered slot decodes to `null` (the slot exists at the type level so the in-memory shape still matches the decoded resource type).
- **Encode**: a non-null in-memory value at an unregistered slot **fails encoding** with a `ParseResult.Type` issue naming the unregistered datatype (`UnregisteredDatatype` tagged error in `datatype-registry.ts`). This is intentional — silent drops were the previous (pre-PR-#61) behavior and masked data loss.

`Duration` (`data-types/complex/duration.ts`) registers itself like every other complex datatype, so `Extension.valueDuration` round-trips. It was deliberately unregistered until web-trace's response-timing extension needed a `valueDuration`; the schema is also used directly by `MedicationRequest.dispenseRequest`'s duration fields.

`positiveInt` is seeded from `Datatype.baseSchemas` like every other primitive,
so `Extension.valuePositiveInt` round-trips. It was deliberately unregistered
until the Rexall/carebook dialect turned out to emit two of them — the
`sort-order` extension and the `number-of-repeats-available` modifierExtension —
which decoded to `null` and were silently lost. Note the dialect also dual-writes
that modifierExtension as a `v2` `valueDecimal`, which is why the loss went
unnoticed: the `v2` copy was the only readable one.

**Deviation — `positiveInt` accepts any integer, including `0` and negatives.**
FHIR R4 defines `positiveInt` as an integer strictly greater than zero, and the
registered schema is `Schema.Int` with no positivity refinement. This is
deliberate. A `value[x]` slot sits inside an `Extension` inside a resource, and
Effect decode is all-or-nothing, so a refinement failure on one extension value
fails the **whole enclosing resource** — and a caller that decodes a
heterogeneous bundle through a union with a catch-all (the
`rexall-be-well-source` medication list is one) can only observe that as the
resource silently disappearing. Vendors really do send `valuePositiveInt: 0`:
carebook writes the remaining-repeats count that way, so a prescription with no
repeats left would have deleted itself from the medication list. Reject
out-of-range values where they are read and it matters, not in the wire decode.
`slices/fhir/fhir-r4/src/data-types/base/datatype-registry.test.ts` pins all
three cases (positive round-trip, `0` decodes, non-integer still rejected).

`Timing.repeat.boundsDuration` is still absent from `TimingRepeat` — the field was never modeled, only `boundsPeriod` and `boundsRange` are. Registering `Duration` removes the reason it could not be added, but adding the field is a separate change.

To register a new datatype: add an entry to `baseDatatypes` in `datatype-registry.ts` and a `registerDatatypeSchema('Name', NameSchema)` line at the bottom of its datatype module file.

Note: a single collation block (e.g. inside `choice-element-passthrough-fields.ts` or `datatype-registry.ts` importing every `complex/*.ts` and calling `registerDatatypeSchema` for each) would be tidier, but is not viable today — it re-enters a partially-loaded `base/element.ts` through the Element ⇄ Extension cycle, spreading `undefined` for `Element.fields` into every complex datatype's struct at construction time. The per-module registration pattern avoids that hazard.

## ServiceRequest search parameters (subset declared)

Per FHIR R4 § ServiceRequest.search, the standard parameters include `_id`, `_lastUpdated`, `identifier`, `status`, `intent`, `code`, `subject`, `patient`, `encounter`, `authored`, `requester`, `performer`, `category`, `priority`, `body-site`, `occurrence`, `based-on`, `replaces`, `instantiates-canonical`, `instantiates-uri`, `requisition`, `specimen`. The `HttpApi` description (and therefore the typed client) declares: `_count`, `_cursor`, `_id`, `identifier`, `status`, `intent`, `code`, `subject`, `patient`, `authored`, `category`, `instantiates-canonical`, `based-on`.

`status` is narrowed to the `ServiceRequest.status` value set (`draft | active | on-hold | revoked | completed | entered-in-error | unknown`). `intent` is narrowed to the `ServiceRequest.intent` value set (`proposal | plan | directive | order | original-order | reflex-order | filler-order | instance-order | option`). `authored` is the shared **`DateSearchParam`** value (see "Date search parameter modelling" above). `identifier`, `code`, `subject`, `patient`, `category`, `instantiates-canonical`, and `based-on` are plain strings passed through as written.

Notably absent: `encounter`, `requester`, `performer`, `priority`, `replaces`, `instantiates-uri`. Every parameter is single-valued (see the DocumentReference narrowings above).

SMART apps read ServiceRequests around the typed client: `fhir-r4-react/smart`'s `fetchActiveServiceRequestPage` issues a raw SMART client `ServiceRequest?patient=<id>&category=<token>&instantiates-canonical=<url>&status=active&_sort=authored&_count=200` (`patient` and `instantiates-canonical` dropped when the caller passes `null`, so an app can find which definitions a patient follows before it knows a url) and decodes each entry with `withMandatoryId(ServiceRequest.Schema)`; `fetchServiceRequestPage` is the same search without `status=active`, for a caller that reads closed requests too.

## ServiceRequest choice / required modeling

`ServiceRequest.quantity[x]` (Quantity | Ratio | Range), `ServiceRequest.occurrence[x]` (dateTime | Period | Timing), and `ServiceRequest.asNeeded[x]` (boolean | CodeableConcept) are each modeled as independent optional fields via `choiceElementSetPassthroughFields`, with at most one populated slot per element (see "Choice element at-most-one rule" above). Required `status`, `intent`, and `subject` are modeled as plain required fields; `authoredOn` is nullable-optional (FHIR R4 marks it 0..1). `note` is typed as `Schema.Array(Schema.Any)` — Annotation backbone elements are not individually typed. `specimen` is omitted from the schema entirely (ServiceRequest is modeled for radiology/DICOM order tracking, not lab orders). `ServiceRequest.medication[x]` does not exist on this resource (it is not MedicationRequest).

## ImagingStudy search parameters (subset declared)

Per FHIR R4 § ImagingStudy.search, the standard parameters include `_id`, `_lastUpdated`, `identifier`, `status`, `subject`, `patient`, `encounter`, `started`, `modality`, `bodysite`, `dicom-class`, `instance`, `performer`, `reason`, `series`, `endpoint`, `basedon`. The `HttpApi` description declares: `_count`, `_cursor`, `_id`, `identifier`, `status`, `subject`, `started`, `modality`, `basedon`.

`status` is narrowed to the `ImagingStudy.status` value set (`registered | available | cancelled | entered-in-error | unknown`). `started` is the shared **`DateSearchParam`** value (see "Date search parameter modelling" above). `modality` and `basedon` are plain strings — `modality` carries the DICOM modality code (e.g. `CT`, `MR`), and `basedon` a literal reference string, the `ServiceRequest/<id>` a study was ordered by. R4 spells this parameter without the hyphen that `Observation`'s `based-on` has.

Notably absent: `patient`, `encounter`, `bodysite`, `dicom-class`, `instance`, `performer`, `reason`, `series`, `endpoint`. Every parameter is single-valued.

## ImagingStudy choice / required / backbone modeling

`ImagingStudy` has no choice elements. Required `status` and `subject` are modeled as plain required fields. `modality` is typed as `Coding[]` (per R4: a summary of each series' modality, **not** CodeableConcept — the study-level `modality` is a Coding in R4, changed to CodeableConcept in R5). `numberOfSeries` and `numberOfInstances` are non-negative integers (nullable-optional).

`ImagingStudy.series` is modeled as a full backbone element (`imaging-study-series.ts`) carrying:

- Required: `uid` (String, the DICOM UID), `modality` (Coding, the series-level acquisition modality)
- Optional: `number` (non-negative int), `description`, `numberOfInstances` (non-negative int), `endpoint` (Reference[]), `bodySite` (Coding), `laterality` (Coding), `specimen` (Reference[]), `started` (String), `performer` (array of `{ function?: CodeableConcept, actor: Reference }`), `instance` (array of series-instance backbone)

`ImagingStudy.series.instance` is a nested backbone element (`imaging-study-series-instance.ts`) with required `uid` and `sopClass` (Coding) plus optional `number` and `title`.

`note` is typed as `Schema.Array(Schema.Any)` — Annotation not individually typed. `procedureReference` is typed as a nullable Reference (no target-type enforcement — same gap as all References here). `ImagingStudy.procedureCode` is typed as CodeableConcept[]; the spec marks it 0..*.

## CarePlan search parameters (subset declared)

Per FHIR R4 § CarePlan.search, the standard parameters include `_id`, `_lastUpdated`, `identifier`, `status`, `intent`, `category`, `subject`, `patient`, `encounter`, `date`, `based-on`, `replaces`, `part-of`, `instantiates-canonical`, `instantiates-uri`, `care-team`, `performer`, `goal`, `condition`, `activity-code`, `activity-date`, `activity-reference`. The `HttpApi` description declares: `_count`, `_cursor`, `_id`, `identifier`, `status`, `intent`, `subject`, `patient`, `category`, `date`.

`status` is narrowed to the `CarePlan.status` value set (`draft | active | on-hold | revoked | completed | entered-in-error | unknown`). `intent` is narrowed to the `CarePlan.intent` value set (`proposal | plan | order | option`). `date` is the shared **`DateSearchParam`** value (see "Date search parameter modelling" above), matched by the server against `CarePlan.period`. `identifier`, `subject`, `patient`, and `category` are plain strings passed through as written.

Notably absent: `encounter`, `based-on`, `replaces`, `part-of`, `care-team`, `performer`, `goal`, `condition`, and the `activity-*` parameters. Every parameter is single-valued.

## CarePlan choice / required / backbone modeling

`CarePlan` has no top-level choice elements. Required `status`, `intent`, and `subject` are modeled as plain required fields. `created` is a nullable-optional plain string (the wire `dateTime`, not decoded to a `DateTime`, as with `ServiceRequest.authoredOn`). `note` is typed as `Annotation[]`.

`CarePlan.activity` is a backbone element (`care-plan-activity.ts`) carrying `outcomeCodeableConcept` (CodeableConcept[]), `outcomeReference` (Reference[]), `progress` (Annotation[]), `reference` (Reference), and `detail`. The spec's `cpl-3` invariant — an activity carries a `reference` or a `detail`, not both — is not enforced.

`CarePlan.activity.detail` is a nested backbone element (`care-plan-activity-detail.ts`) with required `status` (the `care-plan-activity-status` value set) and optional `kind` (narrowed to the eight request resource types R4 binds it to), `instantiatesCanonical`/`instantiatesUri` (string[]), `code`, `reasonCode`, `reasonReference`, `goal`, `statusReason`, `doNotPerform`, `location`, `performer`, `dailyAmount`/`quantity` (Quantity — `SimpleQuantity` in the spec, not narrowed), and `description`. `scheduled[x]` (Timing | Period | string) and `product[x]` (CodeableConcept | Reference) are choice elements with at most one populated slot each (see "Choice element at-most-one rule" above).

## Goal search parameters (subset declared)

Per FHIR R4 § Goal.search, the standard parameters include `_id`, `_lastUpdated`, `identifier`, `lifecycle-status`, `achievement-status`, `category`, `subject`, `patient`, `start-date`, `target-date`. The `HttpApi` description declares: `_count`, `_cursor`, `_id`, `identifier`, `lifecycle-status`, `subject`, `patient`.

`lifecycle-status` is narrowed to the `Goal.lifecycleStatus` value set (`proposed | planned | accepted | active | on-hold | completed | cancelled | entered-in-error | rejected`). `identifier`, `subject` and `patient` are plain strings passed through as written.

Notably absent: `achievement-status`, `category`, `start-date`, `target-date`. Every parameter is single-valued.

## Goal choice / required / backbone modeling

Required `lifecycleStatus`, `description` (CodeableConcept), and `subject` are modeled as plain required fields. `statusDate` is a nullable-optional plain string (the wire `date`), and `statusReason` a plain string. `note` is typed as `Annotation[]`. `Goal.start[x]` (date | CodeableConcept) is a choice element with at most one populated slot.

`Goal.target` is a backbone element (`goal-target.ts`) carrying `measure` (CodeableConcept) and two choice elements, each with at most one populated slot: `detail[x]` (Quantity | Range | CodeableConcept | string | boolean | integer | Ratio) and `due[x]` (date | Duration). The spec's `gol-1` invariant — `detail[x]` requires `measure` — is not enforced.

**`date` choice slots keep the wire string.** `startDate` and `target.dueDate` resolve through the datatype registry, whose `date` entry is `DateSchema` (`data-types/base/primitives.ts`): a string matching the FHIR R4 `date` regex, branded `FhirDate`, not converted to a JS `Date`. `2026-01-15`, `2026-01`, and `2026` each decode to themselves and re-encode byte for byte, so partial precision survives a write; a time-bearing or unpadded value (`2026-01-15T00:00:00Z`, `2026-1-5`) fails to decode. Like the spec regex, the schema does not check that a day exists in its month. The same schema backs every `date` `[x]` slot, `Extension.valueDate` included.

## PlanDefinition search parameters (subset declared)

Per FHIR R4 § PlanDefinition.search, the standard parameters include `_id`, `_lastUpdated`, `identifier`, `url`, `version`, `name`, `title`, `status`, `date`, `description`, `publisher`, `jurisdiction`, `topic`, `context`, `context-type`, `context-quantity`, `effective`, `type`, `definition`, `composed-of`, `depends-on`, `derived-from`, `predecessor`, `successor`. The `HttpApi` description declares: `_count`, `_cursor`, `_id`, `identifier`, `url`, `name`, `title`, `status`, `date`, `topic`.

`status` is narrowed to the `PlanDefinition.status` value set (`draft | active | retired | unknown`). `date` is the shared **`DateSearchParam`** value (see "Date search parameter modelling" above). `identifier`, `url`, `name`, `title`, and `topic` are plain strings passed through as written.

Notably absent: `version`, `description`, `publisher`, `jurisdiction`, the `context*` parameters, `effective`, `type`, and the related-artifact parameters. Every parameter is single-valued.

SMART apps read PlanDefinitions around the typed client: `fhir-r4-react/smart`'s `fetchPlanDefinitionPage` issues a raw SMART client `PlanDefinition?topic=<token>&_count=200` (not patient-scoped — a `PlanDefinition` names no patient) and decodes each entry with `withMandatoryId(PlanDefinition.Schema)`.

## PlanDefinition choice / required / backbone modeling

Required `status` (the `publication-status` value set) is a plain required field; every other element is optional. `PlanDefinition.subject[x]` (CodeableConcept | Reference) is a choice element with at most one populated slot. Typed: `url`, `version`, `name`, `title`, `subtitle`, `publisher`, `description`, `purpose`, `usage`, `copyright` (strings); `date`, `approvalDate`, `lastReviewDate` (plain wire strings, not decoded to a `DateTime`, as with `CarePlan.created`); `experimental` (boolean); `identifier` (Identifier[]); `type` (CodeableConcept); `jurisdiction` and `topic` (CodeableConcept[]); `effectivePeriod` (Period); `library` (string[] — `canonical` in the spec, not narrowed). Passed through as `Schema.Array(Schema.Any)`: `contact`, `useContext`, `author`, `editor`, `reviewer`, `endorser`, `relatedArtifact` (ContactDetail / UsageContext / RelatedArtifact are not modeled), and `goal` (the `PlanDefinition.goal` backbone, so `goal.target.detail[x]` carries no at-most-one guard).

`PlanDefinition.action` is a recursive backbone element (`plan-definition-action.ts`): its own `action` field holds further `PlanDefinitionAction`s, typed all the way down. Typed: `prefix`, `title`, `description`, `textEquivalent`, `transform` (strings; `transform` is `canonical` in the spec, not narrowed), `priority` (`routine | urgent | asap | stat`), `code` and `reason` (CodeableConcept[]), `goalId` (string[]), `type` (CodeableConcept), and the five behaviors narrowed to their R4 value sets — `groupingBehavior` (`visual-group | logical-group | sentence-group`), `selectionBehavior` (`any | all | all-or-none | exactly-one | at-most-one | one-or-more`), `requiredBehavior` (`must | could | must-unless-documented`), `precheckBehavior` (`yes | no`), `cardinalityBehavior` (`single | multiple`). Three choice elements each allow at most one populated slot: `subject[x]` (CodeableConcept | Reference), `timing[x]` (dateTime | Age | Period | Duration | Range | Timing), and `definition[x]` (canonical | uri). Passed through as `Schema.Array(Schema.Any)`: `documentation`, `trigger`, `condition`, `input`, `output`, `relatedAction`, `participant`, `dynamicValue` — so `relatedAction.offset[x]` carries no at-most-one guard.

The recursive `action` array's arbitrary is pinned to `[]`, so property tests never generate nested actions; nesting is covered by explicit fixtures. The decoded action type is written out as `PlanDefinitionActionType` (TypeScript cannot infer a self-referential schema's type) and re-exported flat from `fhir-r4/resources` for consumers' declaration emit (see the [Consumer Gotchas Reference](./Consumer%20Gotchas%20Reference.md)).

## Procedure search parameters (subset declared)

Per FHIR R4 § Procedure.search, the standard parameters include `_id`, `_lastUpdated`, `identifier`, `code`, `patient`, `subject`, `encounter`, `date`, `performer`, `location`, `reason-code`, `reason-reference`, `based-on`, `part-of`, `category`, `status`, `instantiates-canonical`, `instantiates-uri`. The `HttpApi` description declares: `_count`, `_cursor`, `_id`, `identifier`, `status`, `code`, `subject`, `patient`, `date`, `based-on`, `part-of`, `category`, `instantiates-canonical`.

`status` is narrowed to the `Procedure.status` value set (`preparation | in-progress | not-done | on-hold | stopped | completed | entered-in-error | unknown`). `date` is the shared **`DateSearchParam`** value (see "Date search parameter modelling" above), matched by the server against `Procedure.performed[x]`. `identifier`, `code`, `subject`, `patient`, `based-on`, `part-of`, `category`, and `instantiates-canonical` are plain strings passed through as written.

Notably absent: `encounter`, `performer`, `location`, `reason-code`, `reason-reference`, `instantiates-uri`. Every parameter is single-valued.

SMART apps read Procedures around the typed client: `fhir-r4-react/smart`'s `fetchProcedurePage` issues a raw SMART client `Procedure?patient=<id>&category=<token>&instantiates-canonical=<url>&_sort=date&_count=200` (`patient` and `instantiates-canonical` dropped when `null`), every `status`, and decodes each entry with `withMandatoryId(Procedure.Schema)`.

## Procedure choice / required / backbone modeling

Required `status` (the `event-status` value set) and `subject` are modeled as plain required fields; every other element is optional. `Procedure.performed[x]` (dateTime | Period | string | Age | Range) is a choice element with at most one populated slot. Typed: `identifier` (Identifier[]); `instantiatesCanonical` and `instantiatesUri` (string[] — `canonical` / `uri` in the spec, not narrowed); `basedOn`, `partOf`, `reasonReference`, `report`, `complicationDetail`, `usedReference` (Reference[]); `statusReason`, `category`, `code`, `outcome` (CodeableConcept — `category` is 0..1 in R4); `reasonCode`, `bodySite`, `complication`, `followUp`, `usedCode` (CodeableConcept[]); `encounter`, `recorder`, `asserter`, `location` (Reference); `note` (Annotation[]).

`Procedure.performer` is a backbone element (`procedure-performer.ts`) with required `actor` (Reference) and optional `function` (CodeableConcept) and `onBehalfOf` (Reference). `Procedure.focalDevice` is a backbone element (`procedure-focal-device.ts`) with required `manipulated` (Reference) and optional `action` (CodeableConcept).

A workout fits this shape as one `Procedure`: `basedOn` names the exercise `ServiceRequest`s it carries out, `performedPeriod` spans the session, and each set's `Observation` points back at the workout through `Observation.partOf`.

## Immunization search parameters (subset declared)

Per FHIR R4 § Immunization.search, the standard parameters include `_id`, `_lastUpdated`, `identifier`, `patient`, `date`, `status`, `status-reason`, `vaccine-code`, `target-disease`, `series`, `lot-number`, `manufacturer`, `location`, `performer`, `reaction`, `reaction-date`, `reason-code`, `reason-reference`. The `HttpApi` description declares: `_count`, `_cursor`, `_id`, `identifier`, `status`, `patient`, `date`, `vaccine-code`, `target-disease`, `lot-number`.

`status` is narrowed to the `Immunization.status` value set (`completed | entered-in-error | not-done`). `date` is the shared **`DateSearchParam`** value (see "Date search parameter modelling" above), matched by the server against `Immunization.occurrence[x]`. `identifier`, `vaccine-code` and `target-disease` are `token` parameters and `patient` a reference, each a plain string passed through as written; `lot-number` is a `string` parameter, so a literal value goes through `StringSearchParam.escape` first.

Notably absent: `status-reason`, `series`, `manufacturer`, `location`, `performer`, `reaction`, `reaction-date`, `reason-code`, `reason-reference`.

## Immunization choice / required / backbone modeling

Required `status` (the `immunization-status` value set), `vaccineCode` (CodeableConcept) and `patient` (Reference) are modeled as plain required fields. The patient is `patient`, not `subject`, so `withSubject` leaves an `Immunization` as it is. `Immunization.occurrence[x]` (dateTime | string) is a choice element with at most one populated slot, and is not required (see "Choice element at-most-one rule" above); `occurrenceDateTime` decodes to a `DateTime.Utc`, so a date-only occurrence (`2021-05-03`) re-encodes as midnight UTC (see the [Consumer Gotchas Reference](./Consumer%20Gotchas%20Reference.md)). Typed: `identifier` (Identifier[]); `statusReason`, `reportOrigin`, `site`, `route`, `fundingSource` (CodeableConcept); `reasonCode`, `subpotentReason`, `programEligibility` (CodeableConcept[]); `encounter`, `location`, `manufacturer` (Reference); `reasonReference` (Reference[]); `recorded` (`DateTime.Utc`); `primarySource`, `isSubpotent` (boolean); `lotNumber` (string); `expirationDate` (the wire `date` string, `DateSchema`, kept byte for byte as the `date` choice slots are); `doseQuantity` (Quantity — `SimpleQuantity` in the spec, not narrowed); `note` (Annotation[]).

`Immunization.performer` is a backbone element (`immunization-performer.ts`) with required `actor` (Reference) and optional `function` (CodeableConcept). `Immunization.education` (`immunization-education.ts`) carries `documentType` (string), `reference` (uri, a string), `publicationDate` and `presentationDate` (`DateTime.Utc`); the spec's `imm-1` invariant — `documentType` or `reference` is present — is not enforced. `Immunization.reaction` (`immunization-reaction.ts`) carries `date` (`DateTime.Utc`), `detail` (Reference) and `reported` (boolean). `Immunization.protocolApplied` (`immunization-protocol-applied.ts`) carries `series` (string), `authority` (Reference), `targetDisease` (CodeableConcept[]) and two choice elements, each with at most one populated slot: `doseNumber[x]` and `seriesDoses[x]` (positiveInt | string; `positiveInt` accepts any integer, see "Unregistered choice-element datatypes" above).

## Location search parameters (subset declared)

Per FHIR R4 § Location.search, the standard parameters include `_id`, `_lastUpdated`, `identifier`, `name`, `status`, `operational-status`, `type`, `address` and its parts (`address-city`, `address-state`, `address-postalcode`, `address-country`, `address-use`), `organization`, `partof`, `endpoint`, and the `special` parameter `near`. The `HttpApi` description declares: `_count`, `_cursor`, `_id`, `identifier`, `name`, `address`, `address-city`, `address-postalcode`, `type`. `identifier` and `type` are `token`s, passed through as written, so a pharmacy is looked up by its store number in the `system|value` form, and the pharmacies among a record's locations by their `type` code. `name` is a FHIR `string` parameter matched against the location's `name` and each `alias`, `address` against any part of its address, and `address-city` and `address-postalcode` against that part alone, which tell apart the stores of a chain that names them all alike; each is passed through as written (a literal value is escaped with `StringSearchParam.escape` first).

Notably absent: `status`, `operational-status`, `organization`, `partof`, `endpoint`, `address-state`, `address-country`, `address-use`, and `near`, whose `latitude|longitude|distance|units` value the client has no schema for.

## Location choice / required / backbone modeling

`Location` has no choice elements and no required fields beyond `resourceType`. `status` is narrowed to the `location-status` value set (`active | suspended | inactive`) and `mode` to `location-mode` (`instance | kind`), both nullable-optional. Typed: `identifier` (Identifier[]), `operationalStatus` (Coding — its preferred `v2-0116` bed-status value set is not narrowed), `name`, `description` and `availabilityExceptions` (`FhirString`), `alias` (`FhirString` array), `type` (CodeableConcept[]), `telecom` (ContactPoint[]), `address` (one Address, 0..1 in R4), `physicalType` (CodeableConcept), `managingOrganization` and `partOf` (Reference), `endpoint` (Reference[]).

`Location.position` is a backbone element (`location-position.ts`) with required `longitude` and `latitude` and optional `altitude`, each an R4 `decimal` decoded as a finite number. `Location.hoursOfOperation` is a backbone element (`location-hours-of-operation.ts`) with `daysOfWeek` narrowed to the `days-of-week` value set (`DaysOfWeek`, which `Timing.repeat.dayOfWeek` is bound to as well), `allDay` (boolean), and `openingTime` / `closingTime`, R4 `time` strings (`hh:mm:ss`) kept as written; a value of another shape (`9am`) fails the decode.

## Condition search parameters (subset declared)

Per FHIR R4 § Condition.search, the standard parameters include `_id`, `_lastUpdated`, `identifier`, `clinical-status`, `verification-status`, `category`, `code`, `severity`, `body-site`, `subject`, `patient`, `encounter`, `onset-date`, `onset-age`, `onset-info`, `abatement-date`, `abatement-age`, `abatement-string`, `recorded-date`, `asserter`, `stage`, `evidence`, `evidence-detail`. The `HttpApi` description declares: `_count`, `_cursor`, `_id`, `identifier`, `clinical-status`, `verification-status`, `category`, `code`, `subject`, `patient`, `onset-date`.

`onset-date` is the shared **`DateSearchParam`** value (see "Date search parameter modelling" above), matched by the server against `onset[x]` as a `dateTime` or `Period`. `identifier`, `clinical-status`, `verification-status`, `category`, `code`, `subject`, and `patient` are plain strings passed through as written, so a comma-joined list (`category=problem-list-item,encounter-diagnosis`) reaches the server as FHIR's OR of its values. The two statuses are not narrowed to their value sets: they are tokens on `CodeableConcept`s, so `active` and `http://terminology.hl7.org/CodeSystem/condition-clinical|active` are both values a caller may send.

Notably absent: `severity`, `body-site`, `encounter`, the `onset-age` / `onset-info` / `abatement-*` parameters, `recorded-date`, `asserter`, `stage`, `evidence`, `evidence-detail`.

## Condition choice / required / backbone modeling

Required `subject` is modeled as a plain required field; every other element is optional. `Condition.onset[x]` and `Condition.abatement[x]` (each dateTime | Age | Period | Range | string) are choice elements with at most one populated slot each. Typed: `identifier` (Identifier[]); `clinicalStatus`, `verificationStatus`, `severity`, `code` (CodeableConcept); `category`, `bodySite` (CodeableConcept[]); `encounter`, `recorder`, `asserter` (Reference); `recordedDate` (a `DateTime.Utc`, as the `…DateTime` slots are); `note` (Annotation[]).

`clinicalStatus` and `verificationStatus` have required bindings in R4 (`condition-clinical`: `active | recurrence | relapse | inactive | remission | resolved`; `condition-ver-status`: `unconfirmed | provisional | differential | confirmed | refuted | entered-in-error`), but are typed as any `CodeableConcept`, as every other `CodeableConcept` here is, so a code outside either value set decodes. The invariants relating them to each other, to `category` and to `abatement[x]` are not enforced either:

- `con-3` (a guideline): "Condition.clinicalStatus SHALL be present if verificationStatus is not entered-in-error and category is problem-list-item"
- `con-4`: "If condition is abated, then clinicalStatus must be either inactive, resolved, or remission"
- `con-5`: "Condition.clinicalStatus SHALL NOT be present if verification Status is entered-in-error"

`Condition.stage` is a backbone element (`condition-stage.ts`) with optional `summary` and `type` (CodeableConcept) and `assessment` (Reference[]). `Condition.evidence` is a backbone element (`condition-evidence.ts`) with optional `code` (CodeableConcept[]) and `detail` (Reference[]). Their invariants are not enforced, so an empty stage or evidence entry decodes: `con-1` ("Stage SHALL have summary or assessment") and `con-2` ("evidence SHALL have code or details").

## AllergyIntolerance search parameters (subset declared)

Per FHIR R4 § AllergyIntolerance.search, the standard parameters include `_id`, `_lastUpdated`, `identifier`, `patient`, `clinical-status`, `verification-status`, `type`, `category`, `criticality`, `code`, `date`, `last-date`, `onset`, `manifestation`, `severity`, `route`, `recorder`, `asserter`. The `HttpApi` description declares: `_count`, `_cursor`, `_id`, `identifier`, `patient`, `clinical-status`, `verification-status`, `category`, `code`, `criticality`, `date`.

`category` is narrowed to the `AllergyIntolerance.category` value set (`food | medication | environment | biologic`) and `criticality` to the `AllergyIntolerance.criticality` value set (`low | high | unable-to-assess`). `date` is the shared **`DateSearchParam`** value (see "Date search parameter modelling" above), matched by the server against `AllergyIntolerance.recordedDate`. `identifier`, `patient`, `clinical-status`, `verification-status` and `code` are plain strings passed through as written; `clinical-status` and `verification-status` search a `CodeableConcept`, so they take a bare code (`active`) or the `system|code` form. The server matches `code` against both `AllergyIntolerance.code` and `reaction.substance`.

Notably absent: `type`, `last-date`, `onset`, the reaction parameters `manifestation`, `severity` and `route`, and the reference parameters `recorder` and `asserter`. `category` and `criticality` take one code each; every other filter is passed through as written, so a comma-joined value (`clinical-status=active,inactive`) reaches the server as an OR.

## AllergyIntolerance choice / required / backbone modeling

Required `patient` is a plain required field; every other element is optional. AllergyIntolerance names its patient `patient`, not `subject`, so `withSubject` leaves it unchanged. `AllergyIntolerance.onset[x]` (dateTime | Age | Period | Range | string) is a choice element with at most one populated slot. Typed: `identifier` (Identifier[]); `clinicalStatus`, `verificationStatus`, `code` (CodeableConcept); `type` (`allergy | intolerance`), `category` (an array of `food | medication | environment | biologic`) and `criticality` (`low | high | unable-to-assess`), each a `code` narrowed to its R4 value set; `encounter`, `recorder`, `asserter` (Reference); `recordedDate` and `lastOccurrence` (each a `DateTime.Utc`, as the `…DateTime` slots are); `note` (Annotation[]).

`clinicalStatus` and `verificationStatus` are bound **required** to `allergyintolerance-clinical` (`active | inactive | resolved`) and `allergyintolerance-verification` (`unconfirmed | confirmed | refuted | entered-in-error`), but are modeled as any `CodeableConcept`, as every CodeableConcept here is: a coding from another system, or text alone, validates. The invariants relating them are not enforced either: `ait-1` (`clinicalStatus` SHALL be present unless `verificationStatus` is `entered-in-error`) and `ait-2` (`clinicalStatus` SHALL NOT be present when it is), so a resource with neither status, or with both and an `entered-in-error` verification, validates.

`AllergyIntolerance.reaction` is a backbone element (`allergy-intolerance-reaction.ts`) with required `manifestation` (CodeableConcept[], 1..* in the spec; the array's presence is required, its non-emptiness is not enforced, as with `DocumentReference.content`) and optional `substance` and `exposureRoute` (CodeableConcept), `description` (string), `onset` (a `DateTime.Utc`, as `recordedDate`), `severity` (`mild | moderate | severe`) and `note` (Annotation[]).

## MedicationAdministration search parameters (subset declared)

Per FHIR R4 § MedicationAdministration.search, the standard parameters include `_id`, `_lastUpdated`, `identifier`, `status`, `code`, `medication`, `subject`, `patient`, `context`, `device`, `effective-time`, `performer`, `reason-given`, `reason-not-given`, `request`. The `HttpApi` description declares: `_count`, `_cursor`, `_id`, `identifier`, `status`, `code`, `medication`, `subject`, `patient`, `effective-time`, `request`.

`status` is narrowed to the `MedicationAdministration.status` value set (`in-progress | not-done | on-hold | completed | entered-in-error | stopped | unknown`), so it takes one code. `effective-time` is the shared **`DateSearchParam`** value (see "Date search parameter modelling" above), matched by the server against `effective[x]`. `_id`, `identifier`, `code` (a token over `medicationCodeableConcept`), `medication` (a reference over `medicationReference`), `subject`, `patient` and `request` are plain strings passed through as written, so a comma-joined value reaches the server as one parameter matching any of its parts.

Notably absent: `context`, `device`, `performer`, `reason-given`, `reason-not-given`.

## MedicationAdministration choice / required / backbone modeling

Required `status` and `subject` are modeled as plain required fields; every other element is optional, the 1..1 `medication[x]` (CodeableConcept | Reference) and `effective[x]` (dateTime | Period) included (see "Choice element at-most-one rule" above). Each choice element allows at most one populated slot. `effectiveDateTime` decodes to a `DateTime.Utc`. Typed: `identifier` (Identifier[]); `instantiates` (string[] — `uri` in the spec, not narrowed); `partOf`, `supportingInformation`, `reasonReference`, `device`, `eventHistory` (Reference[]); `statusReason`, `reasonCode` (CodeableConcept[]); `category` (CodeableConcept); `context`, `request` (Reference); `note` (Annotation[]).

`MedicationAdministration.performer` is a backbone element (`medication-administration-performer.ts`) with required `actor` (Reference) and optional `function` (CodeableConcept).

`MedicationAdministration.dosage` is its own backbone element (`medication-administration-dosage.ts`), not the `Dosage` datatype: `text`, `site`, `route`, `method` (CodeableConcept), `dose` (SimpleQuantity) and `rate[x]` (Ratio | SimpleQuantity) as the explicit `rateRatio` and `rateQuantity` fields, which carry no at-most-one guard (see above). The spec's `mad-1` invariant — a dosage states a `dose` or a rate — is not enforced: a dosage with only `text` decodes.

## Provenance search parameters (subset declared)

Per FHIR R4 § Provenance.search, the standard parameters are `_id`, `_lastUpdated`, `target`, `patient`, `entity`, `agent`, `agent-type`, `agent-role`, `recorded`, `when`, `location`, `signature-type`. The `HttpApi` description declares: `_count`, `_cursor`, `_id`, `target`, `patient`, `entity`, `agent`, `recorded`.

`target` finds the Provenance of a record (where did this record come from), `patient` the Provenance whose targets include the Patient, `entity` the Provenance of an activity that used a record (what came from this file), and `agent` the Provenance someone or something took part in; each is a `reference` parameter passed through as written, so a comma-joined value (`Observation/1,DiagnosticReport/2`) reaches the server as an OR. `recorded` is the shared **`DateSearchParam`** value (see "Date search parameter modelling" above). There is no `identifier` parameter: R4 gives `Provenance` no `identifier` element, so it has no row among the [searches indexed by resource type](#searches-indexed-by-resource-type).

Notably absent: `when` (matches `occurred[x]` only as a `dateTime`, not a `Period`; `recorded` is the date a client asks by), `location`, `agent-type` and `agent-role` (refinements of `agent` a client can apply to what `agent` finds), and `signature-type` (`signature` is passed through unread, below).

## Provenance choice / required / backbone modeling

A `Provenance` is a record about other records: `target` names them, of any resource type, and it has no `subject`. Required `target` and `agent` are plain (non-optional) arrays, so their presence is required on both the decoded and wire sides, but, as with `DocumentReference.content`, their non-emptiness (`1..*`) is **not** enforced: `target: []` validates. `recorded` (an R4 `instant`) is required and decodes to a `DateTime.Utc`, as `Observation.issued` and `Meta.lastUpdated` do, so it re-encodes in UTC (`2026-12-01T04:30:00-05:00` → `2026-12-01T09:30:00.000Z`). `occurred[x]` (Period | dateTime) is a choice element with at most one populated slot. Typed: `policy` (string[] — `uri` in the spec, not narrowed); `location` (Reference); `reason` (CodeableConcept[]); `activity` (CodeableConcept).

`Provenance.agent` is a backbone element (`provenance-agent.ts`) with required `who` (Reference) and optional `type` (CodeableConcept), `role` (CodeableConcept[]) and `onBehalfOf` (Reference). `Provenance.entity` is a backbone element (`provenance-entity.ts`) with required `role`, narrowed to its required value set (`derivation | revision | quotation | source | removal`), required `what` (Reference, any resource type) and `agent`, typed through the same `ProvenanceAgent` schema as the top-level `agent`.

`signature` is an array passed through unread (`PermissivePassthrough`), as `Bundle.signature` is: the `Signature` datatype is not modelled. A signature's `who` and `onBehalfOf` references are therefore invisible to `ResourceReferences` and are not rewritten on import; every other reference of a Provenance, `target` and `entity.what` included, is.

R4 defines no invariant of its own on `Provenance`.

## Endpoint search parameters (subset declared)

Per FHIR R4 § Endpoint.search, the standard parameters include `_id`, `_lastUpdated`, `identifier`, `name`, `status`, `connection-type`, `payload-type`, `organization`. The `HttpApi` description declares: `_count`, `_cursor`, `_id`, `identifier`, `name`, `status`, `connection-type`.

`status` is narrowed to the `Endpoint.status` value set (`active | suspended | error | off | entered-in-error | test`), so an out-of-set code fails to typecheck. `_id`, `identifier` and `connection-type` are `token` parameters and `name` a `string` parameter, each passed through as written: a comma-joined value reaches the server as an OR (`name=Lifting,Plots`), so a literal value goes through `TokenSearchParam` or `StringSearchParam.escape` first.

Notably absent: `payload-type` and `organization` (a reference parameter).

## Endpoint choice / required modeling

`Endpoint` has no choice and no backbone elements. Required `status` (the `EndpointStatus` value set), `connectionType` (a single `Coding`) and `address` are plain required fields. `payloadType` is `1..*` in the spec; as with `DocumentReference.content`, it is a plain (non-optional) array, so its presence is required on both sides, but its non-emptiness is **not** enforced: `payloadType: []` decodes. `connectionType`'s extensible binding and `payloadType`'s example binding are not narrowed. `payloadMimeType` is `code[]` (MIME types, BCP 13, not an enumerable value set); `header` is `string[]`. `managingOrganization` is a `Reference` with no target-type check (see "Reference target-type enforcement" above).

`address` is an R4 `url` read through the registry's `url` schema, as `Attachment.url` is: a string with no whitespace, kept byte for byte, not a `URL`. The spec lets it be relative to the server's base, and a launch URL template carrying `{origin}` / `{launch}` placeholders (`http://localhost:5173/?launch={launch}&iss={origin}`) round-trips unchanged. An empty `address` decodes, though the spec forbids an empty primitive: the blank rule above covers `string` and `markdown` only, and a required `uri`, `url` or `code` (`Extension.url`, `Binary.contentType`) accepts `''` too.

## Consent search parameters (subset declared)

Per FHIR R4 § Consent.search, the standard parameters include `_id`, `_lastUpdated`, `action`, `actor`, `category`, `consentor`, `data`, `date`, `identifier`, `organization`, `patient`, `period`, `purpose`, `scope`, `security-label`, `source-reference`, `status`. The `HttpApi` description declares: `_count`, `_cursor`, `_id`, `identifier`, `status`, `patient`, `actor`, `scope`, `category`, `date`, `period` — what a list of a person's grants is filtered by: their state, the patient, the client a provision names (`actor`, matched against `provision.actor.reference`), the kind of consent, and when it was made (`date`, against `dateTime`) or is in force (`period`, against `provision.period`).

`status` is narrowed to the `Consent.status` value set (`draft | proposed | active | rejected | inactive | entered-in-error`) and takes one code. `date` and `period` are each one **`DateSearchParam`** value (see "Date search parameter modelling" above). `identifier`, `scope` and `category` (tokens) and `patient` and `actor` (references) are plain strings passed through as written, so a comma-joined value reaches the server as written and matches a consent any of its parts matches.

Notably absent: `action`, `consentor`, `data`, `organization`, `purpose`, `security-label`, `source-reference`.

## Consent choice / required / backbone modeling

Required `status` (the `consent-state-codes` value set) and `scope` (CodeableConcept) are plain required fields. `category` is `1..*` in the spec; like `DocumentReference.content` it is a plain (non-optional) array, so its presence is required on both sides, but its non-emptiness is **not** enforced — a payload with `category: []` validates. `Consent.source[x]` (Attachment | Reference) is a choice element with at most one populated slot. Typed: `identifier` (Identifier[]); `patient` (Reference — the patient is `patient`, not `subject`, so `withSubject` leaves a Consent unchanged); `dateTime` (a `DateTime.Utc`, re-encoded as a UTC instant — see the [Consumer Gotchas Reference](./Consumer%20Gotchas%20Reference.md)); `performer`, `organization` (Reference[]); `policyRule` (CodeableConcept).

`Consent.policy` is a backbone element (`consent-policy.ts`) with optional `authority` and `uri` (strings — `uri` in the spec, not narrowed). `Consent.verification` (`consent-verification.ts`) has required `verified` (boolean) and optional `verifiedWith` (Reference) and `verificationDate` (a `DateTime.Utc`).

`Consent.provision` is a recursive backbone element (`consent-provision.ts`): its own `provision` field holds further `ConsentProvision`s, the exceptions to it, typed all the way down. Typed: `type` (`deny | permit`), `period` and `dataPeriod` (Period), `action` and `code` (CodeableConcept[]), `securityLabel`, `purpose` and `class` (Coding[]). `provision.actor` (`consent-provision-actor.ts`) has required `role` (CodeableConcept) and `reference`; `provision.data` (`consent-provision-data.ts`) has required `meaning` (`instance | related | dependents | authoredby`) and `reference`. The recursive `provision` array's arbitrary is pinned to `[]`, as `PlanDefinition.action`'s is, so property tests never generate nested provisions; nesting is covered by explicit fixtures. The decoded provision type is written out as `ConsentProvisionType` and re-exported flat from `fhir-r4/resources` for consumers' declaration emit (see the [Consumer Gotchas Reference](./Consumer%20Gotchas%20Reference.md)).

The extensible bindings (`scope`, `category`, `policyRule`, `provision.actor.role`, `provision.securityLabel`, `provision.purpose`, `provision.class`) are not checked; any code decodes. None of the R4 invariants is enforced: `ppc-1` (a `policy` or a `policyRule`), and `ppc-2` to `ppc-5` (a `patient` when the scope is privacy, research, advanced care directive or treatment). A consent breaking them decodes. (R4's own FHIRPath for `ppc-2` to `ppc-5` names the scope system as `'something'`, so even a validator running them as written never fires.)

## List search parameters (subset declared)

Per FHIR R4 § List.search, the standard parameters include `_id`, `_lastUpdated`, `identifier`, `status`, `code`, `subject`, `patient`, `item`, `source`, `title`, `date`, `empty-reason`, `encounter`, `notes`. The `HttpApi` description declares: `_count`, `_cursor`, `_id`, `identifier`, `status`, `code`, `subject`, `patient`, `item`, `title`, `date`.

`status` is narrowed to the `List.status` value set (`current | retired | entered-in-error`). `date` is the shared **`DateSearchParam`** value (see "Date search parameter modelling" above), matched by the server against `List.date`. `identifier`, `code`, `subject`, `patient`, `item` (the lists with an entry referencing the given resource) and `title` are plain strings passed through as written, so a comma-joined value reaches the server as several values, any of which matches; a literal value goes through `TokenSearchParam.escape` or `StringSearchParam.escape` first.

Notably absent: `source`, `encounter`, `empty-reason`, `notes`.

## List choice / required / backbone modeling

`List` has no choice elements. Required `status` (the `list-status` value set) and `mode` (the `list-mode` value set: `working | snapshot | changes`) are modeled as plain required fields; every other element is optional, `subject` included, so a list about no one decodes. `date` is decoded to a `DateTime.Utc` (see the [Consumer Gotchas Reference](./Consumer%20Gotchas%20Reference.md)). `title` is a plain string; `code`, `orderedBy` and `emptyReason` are CodeableConcepts with their bindings (example, preferred, preferred) not checked; `note` is typed as `Annotation[]`.

`List.entry` is a backbone element (`list-entry.ts`) with required `item` (a Reference to a resource of any type) and optional `flag` (CodeableConcept), `deleted` (boolean) and `date` (decoded to a `DateTime.Utc`). Entries keep the order they were written in through decode and encode.

The spec's invariants are not enforced, so a list violating any of them decodes: `lst-1` ("A list can only have an emptyReason if it is empty"), `lst-2` ("The deleted flag can only be used if the mode of the list is "changes"") and `lst-3` ("An entry date can only be used if the mode of the list is "working"").

## Post-merge audit (TODO)

A handful of finer-grained spec audits — the `topLevel: true` collision on domain-resource groups, Reference target-type enforcement, etc. — are tracked under the **Post Merge Audit** epic on GitHub.
