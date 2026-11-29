# AGENTS.md — slices/http-extraction/fhir-r4-adoption

The **FHIR R4 side of extraction**: a resource a source decoded, detached
from that source, and a detached resource adopted into the device's store.
A detached resource has no id (FHIR's logical id only means something on the
server that assigned it), is keyed by its first identifier — FHIR's
`Identifier.system` and `value` — and names every other decoded record by a
logical reference; a `Binary`, which has no identifier, is named by the
server's absolute URL for it, its source URL. Adopting one stores it under a
local id derived from its key and resolves each logical reference to a record
of its file set to a literal one, as a FHIR server resolves a conditional
reference against a transaction bundle, and each literal reference or
`Attachment.url` spelling a record's source URL to that record's literal
reference, as it resolves a reference to an entry with no identifier by its
`fullUrl`. It sits above `fhir-r4` (the resource schemas and
`localResourceId`); `http-extraction-fundamentals` (the response-kind
vocabulary) stays FHIR-free and below it.

## Shape

- `src/detached-resource.ts` — `DetachedResource.Type`, `FhirResource`
  narrowed to `id: null`; `keyIdentifierOf` (the qualified `identifier[0]`,
  `None` for a keyless record, a `Binary` always) and `keyOf` (its `system`
  and `value` as a `Key`), `storedReferenceOf` (a keyed record's
  stored reference derived from its key, `<Type>/<localResourceId(…)>`), and
  `hasIdentifier` (whether the record's type has an `identifier`
  element: every `fhir-r4` schema with one defaults it to `[]`, so the
  decoded record carries the property exactly then). How a decoder writes a
  record detached: `keyIdentifierWire(key)` for its `identifier[0]`,
  `logicalReferenceWire(Type, key)` for a reference to another record, and
  `decodeUnknown(schema)` to decode that wire as a detached record, failing
  one that carries an `id` (`decodeUnknownEither(schema)` the same as an
  `Either`, for a record built synchronously, such as Place's
  placeholders). `keyIdentifier(system, value)` is the decoded
  `Identifier` a record is keyed by, every other element empty. How a kind
  whose response is a FHIR server's records detaches one: `fromServerRecord(baseUrl)` drops its `id`, prepends
  `{ system: <baseUrl>/<Type>, value: id }` as `identifier[0]` when it had one
  and the type has an `identifier` element, and turns each reference whose
  literal is a `Type/id` of an R4 resource type (`fhir-r4`'s `ResourceType`),
  relative or under `<baseUrl>/`, into the logical reference to its target by
  key, replacing any identifier the server had put on it; any other reference
  (a non-R4 token like carebook's `PrescriptionOrder` included) keeps its
  spelling and identifier. A `Binary/<id>` reference, or `Attachment.url`, is
  instead made the server's absolute URL for the Binary,
  `<baseUrl>/Binary/<id>`, its `type` and `identifier` kept: R4 gives `Binary`
  no identifier to name it by. It keeps the resource's own type.
  `serverBinaryUrlIfRead(readUrl)` is the same URL read off a `Binary` read's
  URL, the source URL a decoder gives the Binary, so the two are built in one
  place. `fromServerRecord` walks a record's references with `fhir-r4`'s
  `ResourceReferences.mapReferences` and its attachments with
  `ResourceAttachments.mapUrls`, and `adopt` with `ReferenceRewrite.apply` and
  `ResourceAttachments.mapUrls`; both reach every reference and attachment at
  any depth (an `Identifier.assigner` included), and Place reads
  references with `ResourceReferences.collect`.
- `src/literal-reference-map.ts` — the **`LiteralReferenceMap`** namespace, a plain data
  structure: for each logical reference (`fhir-r4`'s **`LogicalReference`**,
  a resource type and one qualified identifier), the literal reference it
  resolves to, and for each source URL, the literal reference a literal
  reference or an `Attachment.url` spelling it resolves to.
  **`of(entries, sourceUrlEntries)`** holds each
  `{ logicalReference, literalReference }` and each **`SourceUrlEntry`**
  `{ sourceUrl, literalReference }` it is given and decides nothing about
  which go in; its builder does.
  **`literalReferenceFor(literalReferenceMap, logicalReference)`** matches on the type and
  the identifier's `system` and `value` alone (`LogicalReference.key`), and
  is `None` for one the map does not hold or holds with two different
  literal references: as a FHIR conditional reference matching several
  records, it is ambiguous, so the reference stays logical (the same entry
  given twice is no clash). **`literalReferenceForSourceUrl(literalReferenceMap, url)`**
  matches an absolute URL on its `href`, so two spellings of one URL are one
  source URL, and is `None` for a relative URL, one the map does not hold, or
  one it holds with two different literal references; a map with no source
  URL entries parses nothing. **`holds(literalReferenceMap, logicalReference)`** is whether
  the map has any entry for it, one or several that disagree: a record the
  set holds, which Place adds no placeholder for.
  **`literalReferenceIfResolved(literalReferenceMap, reference)`** is what a reference
  resolves to: for a literal reference, what `literalReferenceForSourceUrl`
  resolves its literal to; otherwise `None` unless it is a logical reference
  (`LogicalReference.tryFromReference`) `literalReferenceFor` resolves; Place
  reads it to ask whether a reference names a record of the set.
  **`toRewrite(literalReferenceMap)`** is the map as a `fhir-r4` `ReferenceRewrite`: each
  reference it resolves pointed at its literal reference, every other left;
  `adopt` rewrites by it. Its literal references are keyed by
  `LogicalReference.Key`. **`InForce`** is the `Context.Tag` of the map a file
  set's records are adopted by: Place builds the map once and provides it, and
  every adoption step reads it from the environment.
- `src/adopt-resource.ts` — `adopt(record, id)` stores a
  record under the id it is given (Place's provisional id decides
  it: `localResourceId(key.system, Type, key.value)` for a keyed record, a
  minted one for a keyless record, `randomResourceId`, a UUID, outside
  tests), and rewrites its references by `LiteralReferenceMap.toRewrite` of the
  literal reference map in force, an Effect requiring `LiteralReferenceMap.InForce`: a
  reference the map resolves gets the literal reference it gives, keeping
  `type` and `identifier`, and an `Attachment.url` the one
  `LiteralReferenceMap.literalReferenceForSourceUrl` gives it; a logical reference
  the map does not resolve stays logical, for the importer's import plan,
  and a literal one or an attachment URL keeps its spelling, the server's URL
  for its target. `resolveReferences(literalReferenceMap, resource)` is that pass alone,
  a plain function of the map it is given, the resource kept as it is
  otherwise, which `adopt` runs. Outside this package only a test calls it:
  the oracle `importer-core`'s `ReferenceTable` tests resolve by
  (`resolve/reference-table.test-helpers.ts`), since the table's own
  `resolve` makes a reference literal as this pass does.
  `adoptedReferenceOf(system, Type, id)` is the literal reference the
  import stores the record with that key under, for a resource written
  outside that source; `originalIdOf(system, resource)` reads the value of a
  resource's identifier in `system` (`<baseUrl>/<Type>` for a FHIR server's
  record).

## Layering

Pure: no DOM, no `fs`, no React. Depends on `fhir-r4` and `effect`. Every
decoder writes its records with it: the source packages' response kinds
(`fhir-r4-source` and Rexall's medication list detaching a FHIR server's
records, the rest writing them detached) and the file importers
(`dicom-importer-core`, `lifelabs-pdf-importer-core`).
`importer-fundamentals`' `ProvisionalId` keys a file set's records with it and
`DecodedFileSet.adopt` builds the set's `LiteralReferenceMap`, puts it in force
(`LiteralReferenceMap.InForce`) and adopts with it, and
the synthetic-data generators spell references with it. It must never import
from `slices/importer` or `http-extraction-fundamentals`, so `adopt` takes
Place's decisions as plain inputs (an id, and the `LiteralReferenceMap` of plain
entries in force). Nothing on the import side takes a base URL or a system:
everything is read off the records.

## Traps

- **Every derived id is persisted wire format.** Ids come from `fhir-r4`'s
  `localResourceId` over a record's key, so changing the system a source keys
  a type in (a FHIR server's base URL included) re-keys every record of that
  type from that source.
- **A keyless record gets a fresh id on every import.** No key names it, so a
  re-import is a second record. A logical reference to it stays logical; only
  its source URL (a FHIR server's `Binary`) names it within its file set.
- **A server's `Binary` reference detaches absolute, not logical.** Detaching
  makes a `Binary/<id>` reference or attachment URL absolute,
  `<baseUrl>/Binary/<id>`, because `adopt` takes no base URL to resolve a
  relative one against; the Binary's record must carry that same URL as its
  source URL for it to resolve.
- **A logical reference only resolves against its file set.** One naming a record
  the file set does not hold stays logical here, by design: nothing is stored
  under the id it would derive. Place adds a placeholder Patient or
  Practitioner such a reference names with a `display` before it builds the
  literal reference map, so the set then holds it; any other stays logical.
- **The reference and attachment walks keep a resource's shape by
  construction, not by the type system.** `ResourceReferences.mapReferences`
  replaces a `Reference` only with what the rewrite returns for it, and
  `ResourceAttachments.mapUrls` only an attachment's `url`, so
  `fromServerRecord`'s one cast back to the resource's own type holds only
  while each rewrite returns a `Reference`.

## References

- [Source Identity Explanation](./docs/Source%20Identity%20Explanation.md) —
  why an imported resource is stored under a derived id, what detaching and
  adopting do, and the import plan's model.
- [slices/http-extraction/AGENTS.md](../AGENTS.md) — the slice this package
  belongs to.
- [slices/fhir/AGENTS.md](../../fhir/AGENTS.md) — `fhir-r4/identity`, the id
  scheme adoption stores under.
