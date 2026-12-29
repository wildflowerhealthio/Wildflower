# AGENTS.md — slices/http-extraction/fhir-r4-source

The **FHIR R4 source**: the single definition of how FHIR R4 traffic decodes
into resources, exported as one `SourceDescriptor` value — `fhirR4Source`,
whose `responseKinds` an archive import (`har-importer-core`) extracts with. It is the first of the per-source packages;
`rexall-be-well-source` and `shoppers-drugmart-source` follow the same shape.

## Shape

- `src/response-kinds/patient-response-kind.ts` — `…/Patient/<id>` → one R4
  `Patient`, keyless when the server sent it with no id.
- `src/response-kinds/observation-response-kind.ts` — `…/Observation/<id>` → one R4
  `Observation`.
- `src/response-kinds/observation-list-response-kind.ts` — `…/Observation?…` → the
  `Observation`s of a searchset `Bundle`, dropping-and-counting entries that
  carry no resource.
- `src/response-kinds/document-reference-response-kind.ts` —
  `…/DocumentReference/<id>` → one R4 `DocumentReference`, its attachments'
  and references' `Binary/<id>` detached to the server's absolute URL for the
  Binary.
- `src/response-kinds/binary-response-kind.ts` — `…/Binary/<id>` → one R4
  `Binary`, keyless, read only when the server served it as a JSON `Binary`
  resource: the body is parsed as JSON once, a read served as its raw
  content (a PDF body, say) holds no record, and JSON that is no `Binary`
  fails to parse. The HAR importer names the record by the read's URL, its
  source URL.
- `src/fhir-server-response-kind.ts` — `FhirServerResponseKind.make({ name,
  url, readRecords, bodyQuestions })`, the one way a kind here is built: it
  declares its `UrlMatch.UrlMatcher` (from `FhirServerUrlMatches`), how it
  reads the server's records off a body, and the decode diagnostic questions asked
  of a body it claims.
  `tryRecognize` is a `PROTOCOL`-tier claim on whatever the matcher claims;
  `parse` is one linear `Effect`: the root the same matcher yields for the
  response's URL (a `ParseError` for one it does not claim), the records off
  `JsonFromResponse.asText` of the response, each detached with
  `ServerRecord.withServerIdsAsKeys(root)`, so there is no second root regex
  to keep in step. That keys each type in `<root>/<Type>` and reads the
  server's absolute spelling of its own references as the relative one. Each
  kind is typed by the resource it reads,
  `HttpResponseKind<WithoutId<…>>`.
- `src/server-record.ts` — the **`ServerRecord`** namespace, exported: how a
  record a FHIR server served is detached from it. `withServerIdsAsKeys(baseUrl)` drops the
  `id`, prepends `{ system: <baseUrl>/<Type>, value: id }` as `identifier[0]`
  when it had one and the type has an `identifier` element, and turns each
  reference whose literal is a `Type/id` of an R4 resource type
  (`ResourceType`), relative or under `<baseUrl>/`, into the logical reference
  to its target by key, replacing any identifier the server had put on it; any
  other reference (a non-R4 token like carebook's `PrescriptionOrder` included)
  keeps its spelling and identifier. A reference or `Attachment.url` naming a
  record of a type that cannot hold identifiers (`Binary/<id>`,
  `Provenance/<id>`; `fhir-r4`'s `resourceTypeCannotHoldIdentifiers`) detaches
  absolute, not logical: it becomes `<baseUrl>/<Type>/<id>`, its `type` and
  `identifier` kept, because no key could name such a record and nothing
  that reads a detached resource takes a base URL to resolve a relative one
  against; `sourceUrlIfTypeCannotHoldIdentifiers(readUrl)` is the same URL
  read off the URL of a read of such a type, the source URL a decoder gives
  the record, so the two are built in one
  place. The keying system is persisted wire format, since `fhir-r4/identity`
  derives ids from a record's key: changing the system a source keys a type in
  (a FHIR server's base URL included) re-keys every record of that type from
  that source. The walks keep a resource's shape by construction, not by the
  type system: `ResourceReferences.mapReferences` replaces a `Reference` only
  with what the rewrite returns for it and `ResourceAttachments.mapUrls` only an
  attachment's `url`, so `withServerIdsAsKeys`'s one cast back to the resource's own type
  holds only while each rewrite returns a `Reference`. `rexall-be-well-source`
  detaches carebook's searchset with it, and `har-importer-core` reads
  `sourceUrlIfTypeCannotHoldIdentifiers`. Two predicates read what
  detaching did, for the decode diagnostic questions: `namesByServerKey(baseUrl,
  reference)`, whether a reference is one detaching made logical (its key
  system compared as a parsed URL), and `namesServerRecordByUrl(baseUrl,
  literal)`, whether a literal under the base URL is the server URL of a
  record that cannot hold identifiers, the one literal there detaching
  reads. `serverIdOf(baseUrl, record)` reads back the id a record was keyed
  by, its identifier in `<baseUrl>/<Type>`.
- `src/fhir-server-url-matches.ts` — `FhirServerUrlMatches` (internal), the
  URL each kind claims: `patient`, `observation`, `observationList`,
  `documentReference` and `binary`, each a `UrlMatch.UrlMatcher` yielding the
  server's root; `all` of them; and `serverRootIfMatches(request)`, the root
  the first that matches yields: the root the request's records were
  detached under.
- `src/fhir-json.ts` — **`FhirJson`**, exported: FHIR JSON as a file holds
  it, before any schema decodes it, read only as far as a decode diagnostic
  question needs. `resourceTypesIn(json)` is the type of each resource in a
  body, a Bundle's included; `bundledResourcesIn(json)` a Bundle's
  resources; `resourcesOfTypeIn(type, json)` the resources of a type in a
  body, a Bundle's or the body itself; `showableTypeOf(resource)` its type
  when R4 defines it, else `other`. `unreadFieldsOfTypeIn(type, schema, json)` is
  what a schema does not read of them, summed. The type as the file wrote it never
  leaves the module. `har-importer-core` reads unclaimed bodies with it too.
- `src/fhir-server-decode-diagnostics.ts` — the FHIR server's decode diagnostic
  questions. Asked of a body each kind claims (its `bodyQuestions`):
  `fhir-server/fields-not-read` (`fieldsNotReadInEach(type, schema)`, each
  resource of the kind's type the body holds, through `unreadFieldsOf`,
  each path under the resource's type: `Patient.name[].nickname`; a resource
  read whole counts under `every field read`),
  `fhir-server/observations-state-a-status` and
  `fhir-server/observations-by-status` (both Observation kinds; the second
  shows a status R4 does not define through `CopiedName.statusWordOf`), and,
  for the search kind, `fhir-server/search-pages-by-place` and
  `fhir-server/search-entries-by-type`. Asked of the source's records
  response by response (`fhirR4Source.questions`, `ofFhirRecords`), each
  beside its request, whose root
  `FhirServerUrlMatches.serverRootIfMatches` reads:
  `fhir-server/references-are-under-one-root` and
  `fhir-server/servers-in-an-archive`. `fhir-r4` declares every
  optional single-valued element and `[x]` choice with `OrNullAsOptional`,
  which hands the parse options on, so `fields-not-read` names unread fields
  at any depth, but not under a value a schema passes through (`contained[]`, a choice slot of a datatype
  `fhir-r4` does not model).
- `src/source.ts` — `fhirR4Source`, the package's other export: the
  `SourceDescriptor` (`name: 'fhir-r4'`, display strings, the
  `responseKinds`, and the questions about its records). Consumers reach
  the tuple through `fhirR4Source.responseKinds`, sharing it by reference.
- `src/response-kinds.ts` — `fhirR4ResponseKinds` (internal, the descriptor's
  `responseKinds`): the tuple (Patient, Observation, Observation-list,
  DocumentReference, Binary, in that order), as
  `HttpResponseKind<FhirResourceWithoutId>`. Each parses the
  server's resources and detaches them under the response URL's root. A module-level constant, so the array is stable by
  identity and every consumer shares the same kinds. Kinds only — no
  navigation, no provenance.

## Layering

Pure like a `-core`: no DOM, no `fs`, no React. Depends on
`http-extraction-fundamentals` (`HttpResponseKind`, `UrlMatch`, `Specificity`,
`RecognizedUrlData`), `fhir-r4` (resources, and the reference and attachment
walks `ServerRecord` detaches through), `decode-diagnostics` (the
`DecodeDiagnosticQuestion` its questions are, and `unreadFieldsOf`), `effect`, and
`kitchen-sink` — nothing else. In
particular it must **never** import anything from `slices/importer` (whose
`har-importer-core` consumes this package's `fhirR4Source.responseKinds`).
This package's response-kind suites and `response-kinds.test.ts` pin only its
own surface's behaviour.

## Traps

- **`responseKinds` order is not load-bearing here, and should stay that
  way.** `mustHaveQuery` on the Observation-list pattern keeps it disjoint from
  the single-`Observation` pattern; without it the higher-specificity-wins
  routing would fall back to list order and the broader pattern could shadow the
  narrower. Specificity only disambiguates the importer's cross-source pool —
  within one source the kinds must stay disjoint.
- **Cross-server references dangle, by design.** A relative reference
  (`Patient/x` on an `Observation`) is detached under that resource's _own_
  root, so a same-server capture links up and a genuine cross-server reference
  does not. That is FHIR-correct — cross-server references are meant to be
  absolute.

## References

- [slices/http-extraction/AGENTS.md](../AGENTS.md) — the slice this package
  belongs to.
- [http-extraction-fundamentals AGENTS.md](../http-extraction-fundamentals/AGENTS.md)
  — the vocabulary this package is written against.
- [har-importer-core AGENTS.md](../../importer/har-importer-core/AGENTS.md)
  — the archive importer that runs these kinds.
- [Source Identity Explanation](../../fhir/fhir-r4/docs/Source%20Identity%20Explanation.md)
  — why a resource is detached, keyed, and stored under a derived local id.
