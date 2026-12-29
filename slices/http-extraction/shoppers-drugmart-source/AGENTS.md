# AGENTS.md — slices/http-extraction/shoppers-drugmart-source

The **Shoppers Drug Mart source**: the single definition of how the Shoppers
"mypharmacy" portal's bespoke JSON decodes into FHIR R4 resources, exported as
one `SourceDescriptor` value — `shoppersDrugMartSource`, whose
`responseKinds` an archive import (`har-importer-core`) extracts with. Unlike
`fhir-r4-source` (which
decodes native FHIR JSON) and `rexall-be-well-source` (which decodes a carebook
STU3 dialect), this source **synthesizes** R4 resources directly from
non-FHIR portal JSON.

It also exports the portal's dialect itself — the API URLs, the payload
schemas and the identifier catalogue — so a producer of portal traffic
(`synthetic-data`'s Shoppers generator) spells the dialect from this package
rather than a copy, and what it writes is what the response kinds read.

## Shape

- `src/response-kinds/customer-response-kind.ts` —
  `…/api/v1/customers/pcid/<uuid>` → one demographic `Patient` per managed
  person, the holder included, and nothing for the account itself. The
  portal has sent the people two ways, as `customer.patients` and as a
  top-level `patients` beside `accountInfo`, whose email and phone are not
  read, since nothing there says whose they are. Where both list people,
  the `customer`'s are taken. When a `customer`'s
  `patients` holds exactly one entry, a person, the account's email
  and phone join that person's `telecom` (each once); with any other entry
  beside them (another person, or one that does not decode), they are
  dropped. The account's own name and address are not read.
- `src/response-kinds/prescription-response-kind.ts` —
  `…/prescriptions/:uuid/prescription-status` → one `MedicationRequest` + one
  `MedicationDispense` per dispense entry.
- `src/response-kinds/prescription-history-response-kind.ts` —
  `…/prescription-history?customerId=…` → one `MedicationDispense` per history
  entry (no Patient, no MedicationRequest), with no `subject` (see
  [Conventional slots](#conventional-slots)).
- `src/response-kinds/medication-wire.ts` — the `medicationCodeableConcept`
  builder (brand/chemical text + DIN codings) shared by the two dispense-emitting
  entities.
- `src/portal-url.ts` — the API's URLs: `SHOPPERS_API_BASE_URL` and the
  three XHR builders `customerUrlOf`, `prescriptionStatusUrlOf` and
  `prescriptionHistoryUrlOf`. The response kinds build their matchers from
  `SHOPPERS_API_BASE_URL`, through `portalGetMatcher` (no verb but `GET` —
  a request whose method the archive dropped, as every Recorder capture's
  is, still matches), so a built URL is one exactly one kind recognizes
  (`portal-url.test.ts` pins that).
- The payload schemas, exported for a producer to type its bodies as their
  `.Encoded`: `CustomerPayload` and `SourcePatient` (the customers body and one
  managed person), `SourcePrescription` and `SourceDispense` (the status body
  and one of its dispenses), `HistoryPayload` and `SourceHistoryDispense` (the
  history body and one entry). Lenient: only the ids each kind keys by are
  required, and every optional field reads `null` as absent. Each list
  (`patients`, both `dispenses`) is a `DecodableEntries`, decoded entry by
  entry: an entry that does not decode (a `quantityDispensed` sent as a
  string, an entry that is not an object, a person with no string `id`) is
  counted rather than failing the payload, so one bad entry never costs its
  siblings or a prescription's `MedicationRequest`. The kinds drop-and-count
  those, and a decoded dispense with no `dispenseId`, in one `Effect.logInfo`.
  The customers feed goes further: every field but the ids is
  `MalformedAsAbsent`, so a person with an `id` is kept even when, say, their
  `phoneNumber` is a number; only the malformed field is lost.
- `src/lenient-schemas.ts` — `DecodableEntries` (a list decoded entry by
  entry, to the entries that decoded plus a count of those that did not) and
  `MalformedAsAbsent` (an optional field that reads `null` or a value that
  does not decode as absent). Both type their encoded side as the inner
  schema's `Encoded`, so a payload's `.Encoded` stays the shape a producer
  writes; that side is declared, not checked, since the inner decode checks
  it. Only a decode told to refuse unread fields (`onExcessProperty:
  'error'`, as `unreadFieldsOf` tells it) checks it, so the unread fields of
  each entry and field that decodes are reported. `noEntries` is what an absent list
  reads as.
- `src/shoppers.ts` — the identifier/coding-system URL catalogue
  (`ShoppersIdentifierSystem`, `PRESCRIPTION_STATUS_TYPE_SYSTEM`). There is no
  Shoppers DIN system — DINs use the canonical `CanadianCodingSystem.Din`.
  `PatientId`, `PrescriptionId` and `DispenseId` are the portal's own
  namespaces for each type's ids, and the systems the kinds key their records
  in: a `Patient` has no identifier but its key, a dispense none but its key,
  and a `MedicationRequest` its key and then its `prescriptionNumber`.
  `prescriptionNumberIdentifier` writes that number labelled
  (`type.text`) and with no `system`, for a reader and never matched on (see
  [Traps](#traps)); `prescriptionNumberOf` reads it back off an identifier.
  `PRESCRIPTION_STATUS_TYPES` are the `status.type` words the portal is known
  to send, which a decode diagnostic answer may show.
- `src/dates.ts` — `decodesAsDateTime` / `firstDateTime` date-validation helpers
  shared across entities, `wholeDaysBetween`, and `dateSpellingOf`: how a
  date is written, as a `DateSpelling` word (`date alone`, `instant in UTC`,
  …) or `other`, never the date. A value counts under a spelling only if it
  decodes; a date and time with no zone is read as if in UTC, so a time near
  midnight can land on another day.
- `src/response-kinds.ts` — `shoppersDrugMartResponseKinds` (internal, the
  descriptor's `responseKinds`): the three kinds as
  `HttpResponseKind<FhirResourceWithoutId>`, each writing its records detached:
  no `id`, keyed by the portal's id (its `identifier[0]`),
  linking one another by logical reference by key
  (`LogicalReference.makeEncodedReference`). A module-level
  constant, stable by identity.
- `src/merge-resources.ts` — `mergeShoppersResources`, the source's
  `mergeResources`: a fill seen in both prescription feeds, as one
  `MedicationDispense` (see [Traps](#traps)). Beside it, for the
  decode diagnostic questions: `recordKeyOf` (the key two copies of a record share,
  its first identifier as a logical reference key), `isFromHistoryFeed`, and
  `mergedResourcesOf` (resources with each key's copies merged, as an
  import holds them; exported, and held to `har-importer-core`'s
  `mergeSharedResources` by a parity test there, since this package cannot
  import that one).
- `src/body-questions.ts` — the decode diagnostic questions more than one kind
  asks of its bodies, stated once (`shoppers/how-dates-are-written`,
  `shoppers/fill-entries-decode`, `shoppers/fields-not-read`), and
  `answerableFromPayload`, which answers one from a body through a kind's
  payload schema. Each kind's `bodyQuestions` answer them from its own
  schema, beside its own: the prescription-status kind's
  `shoppers/supply-lengths` (the days from the last fill to the
  next, asked before `supplyDaysPerFillOf` drops a span under a day),
  `shoppers/fill-status-words` (the six words `dispenseStatus` maps, any
  other as `other`, none as `none`; no reviewer note, since R4 has the
  status `unknown` and the fill imports with it) and `shoppers/prescription-status-words`
  (`status.type` from `PRESCRIPTION_STATUS_TYPES`, beside the two flags);
  the history kind's `shoppers/history-states-its-fills` (`a list`, `null`
  or `absent`, no reviewer note until a real capture shows how an account
  with no fills is written); the customers
  kind's `shoppers/accounts-managing-one-person` (`managesOnePerson`, the
  rule that gives the account's email and phone to its one person) and
  `shoppers/people-by-id` (whether each person has a text `id`, which
  one the decode keeps does; `LooseCustomerPayload` reads the others).
  `fieldsNotReadIn` answers `fields-not-read` for a kind: its paths start
  with the feed (`prescription-status`, `prescription-history`,
  `customers`), or, for a body the kind cannot read, with
  `unreadable-<feed>`, and then name every field at the top that starts in lower case, which is how a
  shape the portal has changed to is learned; the prescription-status body's
  `dispenses` are flattened first, as the decode flattens them, so no key of
  a numeric-keyed wrapper is named.
- `src/source-questions.ts` — `shoppersSourceQuestions`, the source's
  `questions`. From each response's resources before the merge, fills tied
  by `recordKeyOf` and told apart by `isFromHistoryFeed`:
  `shoppers/fills-agree-across-feeds` (quantity and the
  hand-over day, of those both state, the last copy of each feed), `shoppers/fill-ids-name-one-fill` and
  `shoppers/fills-of-another-product` (whether the two feeds' DINs for a
  fill both hold agree: the merge keeps the status feed's). From the
  resources with the merge applied (`mergedResourcesOf`): the supply,
  quantity, DIN, dating and previous-prescription questions;
  two dates are compared by their day in UTC (`dayInUtcOf`), a time of day
  also as the day before where a clock in Canada still reads it
  (`canBeOneDay`). Only questions
  the source is built for carry an expectation; the shortcuts it is known to
  take (dating by the latest fill, the supply from two dates) and what
  ordinary fills vary in (late refills, partial fills) have none.
- `src/source.ts` — `shoppersDrugMartSource`, the package's primary export: the
  `SourceDescriptor` (`name: 'shoppers-drugmart'`, display strings, the
  `responseKinds`, `mergeShoppersResources`, and `shoppersSourceQuestions`).

## Layering

Pure like a `-core`: no DOM, no `fs`, no React. Depends on
`http-extraction-fundamentals` (`HttpResponseKind`, `UrlMatch`, `Specificity`,
`RecognizedUrlData`), `fhir-r4` (resources and `LogicalReference`),
`decode-diagnostics` (the decode diagnostic questions), `effect`, and `kitchen-sink`
— nothing else. In particular it must **never** import anything from `slices/importer` (whose
`har-importer-core` consumes this package's
`shoppersDrugMartSource.responseKinds`).

## Conventional slots

What a synthesized resource carries where, so one reader covers this source
and `rexall-be-well-source` alike:

- **Subject** — a status-feed `MedicationRequest` or `MedicationDispense` names
  the managed **person** (the logical reference by their `patientId` key). A
  history-feed `MedicationDispense` has no `subject`: the history payload
  names only the account, not which managed person a fill was for, and no
  Patient stands for the account. The import files it on the person another copy
  of the fill names, else on the one its `authorizingPrescription` is for,
  when any file of the import holds that `MedicationRequest`
  (`importer-core`'s `settleMedicationDispenseSubjects`). An
  `authorizingPrescription` naming a prescription the import does not hold
  stays logical: a `MedicationRequest` needs a `subject` a reference cannot
  supply, so Place adds no implied record for it.
- **Prescriber** — a status-feed `MedicationRequest.requester` is
  `fhir-r4`'s `Practitioner.tryReferenceWireFromName` of `prescriberName` in
  `ShoppersIdentifierSystem.PractitionerName`, since the portal knows the
  prescriber only by that name: a logical reference stating `type`
  Practitioner, the name identifier and its value, the name as keyed, in `display`. No
  Practitioner is synthesized; Place adds one implied record per name
  (`DecodedFileSet.recordsWithProvisionalIdsOf`), named by that display. The system is
  Shoppers' own, so the same name from another source is another record of
  the import plan. A blank or absent name writes no `requester`.
- **DIN** — one coding on `medicationCodeableConcept` under `fhir-r4`'s
  canonical `CanadianCodingSystem.Din`
  (`http://hl7.org/fhir/NamingSystem/ca-hc-din`). The portal does not namespace
  DINs, so no vendor DIN system is minted beside it.
- **Store link** — the public store-locator URL (`shoppers.ts`'s
  `shoppersStoreLocatorUrl`) as a literal `reference` on
  `MedicationRequest.dispenseRequest.performer`, and on
  `MedicationDispense.location` for every dispense (the status feed's and the
  history feed's alike) — never on `supportingInformation`. Its `display` is
  the history feed's store name where there is one, else
  `Shoppers Drug Mart (store <id>)` (`shoppersStoreDisplay`). A request whose
  payload carries a store but nothing else for `dispenseRequest` still gets a
  `dispenseRequest` holding just the `performer`.
- **Status** — `MedicationRequest.status` is `stopped` for a prescription
  the portal flags `expired` or `archived`, else `active`. The portal's own
  `status.type` and label ride `statusReason`, and never change the status.
- **Supply per fill** — `MedicationRequest.dispenseRequest.expectedSupplyDuration`
  in UCUM days (`unit: 'day'`, `system: http://unitsofmeasure.org`,
  `code: 'd'`), as `rexall-be-well-source` states it: the whole days from
  `lastFillDate` to `nextFillDate`. With `dispenseRequest.quantity` (the
  `refillQuantity`, unitless) it is what `medication-core` amortizes a daily
  dose from, since the dose is otherwise only the sig in
  `dosageInstruction[0].text`. It is omitted unless both dates parse and the
  next fill is at least a day after the last, so a prescription the portal
  names no next fill for states no supply.

## Traps

- **A prescription's latest fill is in both feeds under one `dispenseId`,**
  so under one key, and each feed's dispense knows something the other's does not.
  `mergeShoppersResources` makes them one: the status feed's `subject`,
  `status`, `authorizingPrescription` and `location.reference`, with the
  history feed's store name as `location.display`, and its DIN coding, quantity
  and hand-over date where the status feed's dispense has none. It tells them apart by the history feed's dispense having
  no `subject`, so the result is the same in either arrival order. Only a consumer that
  holds both applies it (the HAR import).
- **A history fill's link to its prescription is by the prescription's key.**
  `authorizingPrescription` is the logical reference to the
  `MedicationRequest` keyed by `prescriptionId`. The `prescriptionNumber` is
  only on the `MedicationRequest` itself, and only where the status feed was
  captured. A fill with no `prescriptionId` has no `authorizingPrescription`,
  whatever its number.
- **A prescription number names no one prescription.** Another person's
  prescription can carry the same number, and any `system` and `value` two
  records share makes the import plan take them for one, with nobody asked.
  So the number, on `identifier` and on `priorPrescription`, never gets a
  `system`, and no link is made by it. An identifier with no `system` is not
  added to another record by a merge, so the number stays on the
  `MedicationRequest` it was read onto.
- **`responseKinds` order is not load-bearing, and should stay that way.** The
  three recognizers are disjoint by construction (different path segments:
  `customers/pcid/<uuid>`, `prescriptions/<uuid>/prescription-status`,
  `prescription-history?customerId=…`), so specificity-based routing never
  reaches the tie-breaking list order.
- **Each recognizer is an exact, anchored full-URL regex.** The host
  (`mypharmacy.shoppersdrugmart.ca`), the `v1` version segment, and the whole
  path are pinned — no prefix or suffix segment (nor a bare trailing slash) is
  tolerated, only the `<uuid>` path parameter and the query vary. This is
  deliberately stricter than the earlier version-agnostic `/api/<anything>/…`
  matchers: an old `/api/p1/…` capture would no longer match.

## References

- [slices/http-extraction/AGENTS.md](../AGENTS.md) — the slice this package
  belongs to.
- [http-extraction-fundamentals AGENTS.md](../http-extraction-fundamentals/AGENTS.md)
  — the vocabulary this package is written against.
- [har-importer-core AGENTS.md](../../importer/har-importer-core/AGENTS.md)
  — the archive importer that runs these kinds.
- [Source Identity Explanation](../../fhir/fhir-r4/docs/Source%20Identity%20Explanation.md)
  — why a resource is detached, keyed, and stored under a derived local id.
