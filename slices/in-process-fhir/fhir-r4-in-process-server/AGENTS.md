# AGENTS.md — fhir-r4-in-process-server

A FHIR R4 server that runs in the caller's process, with no network. It answers a `FhirRequest` with a `FhirResponse`, both plain values, over a `ResourceStore` it holds. It is what a demo, a dev entry or a test runs an app against in place of HFS.

## Model

- **`StoredResource`** is a resource as the server holds it: FHIR JSON of any type, carrying its `id` and the `meta.versionId` and `meta.lastUpdated` its last write gave it. `jsonOf` is the JSON a client reads.
- **`ResourceStore`** is every stored resource, keyed by its literal reference (`Patient/p-1`). It is an immutable value over Effect's `HashMap`: a write gives a new store, so a transaction that fails keeps the store it started from.
- **`FhirRequest`** and **`FhirResponse`** are the HTTP exchange with the transport taken out: a method, a target under the FHIR base, an `If-Match`, a body; a status, a body, an `ETag`, a `Last-Modified` and a `Location`.
- **`SubmittedBundle`** is a `batch` or `transaction` Bundle as a client sends it. `entryRequestsOf` reads each entry as the `FhirRequest` it makes.
- **`Interaction`** is what a request asks for: `Read`, `Create`, `Update`, `Search`, `Batch` or `Transaction`. `interaction-of-request.ts` is the routing table.
- **`Refusal`** is why the server did not do it. Every refusal is answered as an `OperationOutcome` with one `error` issue under its HTTP status. A transaction is answered under an entry's own status when the entry asks nothing the server has, and `400` when it is refused as it is applied.
- **`SearchParameter`** is one parameter a type can be searched and sorted by: its name, its kind (`token`, `reference`, `string` or `date`) and the elements it reads. **`SearchQuery`** is one search: filters, each value read by its parameter's kind into a `FilterValue`, sort keys and a page.
- **`Server`** holds the current store and answers requests one at a time. `fhir-r4-react/smart/in-process` puts one behind an `HttpClient`, as the `SmartRuntime` an app runs on.

## What always holds

- A stored resource's key is its own `resourceType` and `id`.
- Every stored resource has a `meta.versionId`, `1` when created and one more with each update, and the `meta.lastUpdated` of that write. A seeded resource keeps the `meta.lastUpdated` it came with, and gets the time of seeding when it has none; one a client writes is stamped whatever it carries. The rest of a submitted `meta` is kept.
- A batch applies each entry on its own, in order, as if each were sent alone. A transaction applies every entry or none: its creates, then its updates, then its reads, answered in the order they were sent. A `urn:uuid:` reference to another entry's `fullUrl` is stored as that entry's literal, and one that writes a resource twice is refused.
- A `PUT`'s body carries the id its url names. One whose body names no id, or another, is refused, alone, as a batch entry, and in a transaction, which is then refused whole.
- A search parameter, modifier or sort key the type's table does not name is refused, never ignored. So is a value its kind cannot read.
- A search's pages, in order, are its matches in sort order, each once. Ties go by id, and a search with no `_sort` is answered the last updated first.
- A search sorted by several keys names its pages by `_offset`, and any other by `_cursor`, as HFS does.
- A page holds 20 matches unless `_count` says otherwise, and never more than 1000: how HFS is configured.

## How a search compares

Each kind's comparison is one rule in `operations/matches-filter.ts`, over the values `operations/parameter-values.ts` reads from a resource:

- **token**: `system|code`, `|code` (no system), a bare `code` (any system) or `system|` (any code), against a `code`, `Coding`, `CodeableConcept` or `Identifier`. A `code` names no system itself: `system|code` finds it by the one its binding implies, which its row in the table names, and `|code` and a bare `code` find it too. `system|` never finds a `code`, not even with the system its binding implies: HFS answers it with no matches (the recording "Observation by status, any code in its own system").
- **reference**: `Type/id` (not an absolute URL ending in one), or a bare id of the parameter's target type (any type when it has none), against a `Reference`; a canonical URL, or the id it ends in, against a `canonical` written the same, version and all, and the `Type/id` it ends in against one that pins no version.
- **string**: the start of any part of a string, `HumanName` (family, given, text) or `Address`, case and accents folded.
- **date**: a prefixed date's period against the period of a `date`, `dateTime`, `instant` or `Period` (R4 § search.html#prefix); `ap` reaches a year, a month or a day past each side of a date written that precisely, ten minutes for a minute and ten seconds for a second. On `_lastUpdated` alone HFS counts the far side from the date's start, not its end; no recording can show it, since what HFS stamps differs on every run, and this server keeps the one rule.

A `_sort` key sorts by the least value its parameter reads, or the greatest when descending, a resource with none last in either direction. A date counts from where its period starts, or from where it ends when descending. Text sorts by character code, so `de Vries` follows `Smith`.

## Not served

- `DELETE`, `PATCH`, `_history`, conditional writes, `$` operations.
- An `If-Match` of several entity tags, a Bundle entry whose url is absolute, and a Bundle inside another.
- `_include`, `_revinclude`, `_summary`, `_elements`, `_total` and every modifier (`:exact`, `:missing`, `:not`, `:identifier`). HFS answers `:identifier` on a reference parameter with the records whose literal reference names a stored record carrying that identifier, not those whose `Reference.identifier` holds it, so it never finds a reference that names its target by identifier alone (the recording `search-reference-identifier`).

## Recordings of HFS

Each file in `src/test/snapshots/hfs/` is a list of requests sent in order to a server that starts empty, each with what HFS answered. `fhir-r4-rust`'s `tests/hfs_recordings.rs` fails when HFS no longer answers as recorded.

- **`src/hfs-recordings.test.ts` replays every recording** on this server and compares the answers whole, but for the text of an issue. A difference is a fault here, unless `DELIBERATE_DIFFERENCES` names it and says why.
- **To add a request**, write it in a recording without an `answer`, or start a file, then record it: `UPDATE_HFS_RECORDINGS=1 cargo test -p wildflowerhealthio-fhir-r4 --test hfs_recordings`. Never write an answer by hand.
- **Placeholders** stand for what differs on every run: `<time>`, `<id 1>`, `<cursor>`. The target `<next page>` follows the `next` link of the answer before it.

## Rules

- **Pure.** No DOM, no `HttpClient`, no storage binding, and nothing from `fhir-r4/clients`, which is built on `@effect/platform`; status lines and entity tags come from `fhir-r4/http`, and its `resources` and `data-types` entries are pure too. Time comes from Effect's `Clock` and new ids from its `Random`, so a test fixes both.
- **No test hooks.** A request log, refused requests and held answers are [`fhir-r4-in-process-server-test-helpers`](../fhir-r4-in-process-server-test-helpers/AGENTS.md)'s, which wraps a `Server`.
- **No seeding from synthetic data.** `Server.make` takes resources; who supplies them is the caller's business.
- **A search parameter is a row in `search-parameters.ts`**, sorted by resource type. An app that needs one adds its row.

## References

- [The slice](../AGENTS.md)
- [FHIR Packages Explanation](../../fhir/docs/Packages%20Explanation.md)
- [Style Guide Reference](../../../docs/Style/Style%20Guide%20Reference.md)
