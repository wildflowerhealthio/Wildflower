# AGENTS.md — fhir-r4-in-process-server

A FHIR R4 server that runs in the caller's process, with no network. It answers a `FhirRequest` with a `FhirResponse`, both plain values, over a `ResourceStore` it holds. It is what a demo, a dev entry or a test runs an app against in place of HFS.

## Model

- **`StoredResource`** is a resource as the server holds it: FHIR JSON of any type, carrying its `id` and the `meta.versionId` and `meta.lastUpdated` its last write gave it.
- **`ResourceStore`** is every stored resource, keyed by its literal reference (`Patient/p-1`). It is an immutable value: a write gives a new store, so a transaction that fails keeps the store it started from.
- **`FhirRequest`** and **`FhirResponse`** are the HTTP exchange with the transport taken out: a method, a target under the FHIR base, a body; a status, headers, a body.
- **`Interaction`** is what a request asks for: `Read`, `Create`, `Update`, `Search`, `Batch` or `Transaction`.
- **`Refusal`** is why the server did not do it. Every refusal is answered as an `OperationOutcome` under its HTTP status.
- **`SearchParameter`** is one parameter a type can be searched by: its name, its kind (`token`, `reference`, `string` or `date`) and the elements it reads. **`SearchQuery`** is one search: filters, sort keys and a page.
- **`Server`** holds the current store and answers requests one at a time.

## What always holds

- A stored resource's key is its own `resourceType` and `id`.
- Every stored resource has a `meta.versionId`, `1` when created and one more with each update, and the `meta.lastUpdated` of that write.
- A batch applies each entry on its own. A transaction applies every entry or none.
- A search parameter the type's table does not name is refused, never ignored.
- A search's pages, in order, are its matches in sort order, each once.

## Rules

- **Pure.** No DOM, no `HttpClient`, no storage binding. Time comes from Effect's `Clock` and new ids from its `Random`, so a test fixes both.
- **No test hooks.** A request log, failing writes and held responses wrap `Server.handle` in the test that wants them.
- **No seeding from synthetic data.** `Server.make` takes resources; who supplies them is the caller's business.
- **A search parameter is a row in `search-parameters.ts`**, sorted by resource type. An app that needs one adds its row.

## References

- [Packages Explanation](../docs/Packages%20Explanation.md)
- [Style Guide Reference](../../../docs/Style/Style%20Guide%20Reference.md)
