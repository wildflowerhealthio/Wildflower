# Interaction Gate Explanation

SKETCH: a model to agree, not a description of what is built. The types it names are signatures at their real paths under [`src/`](../src/interaction/mod.rs), in no `mod` tree, so the crate builds without them. Nothing in `lib.rs` has changed.

Every other surface of the server reaches its store only through a capability whose construction is the scope check ([Scope-Gated Endpoints Explanation](../../../../../docs/Authorization/Scope-Gated%20Endpoints%20Explanation.md)). This is the same for the FHIR API: the server decides for itself which FHIR request is which interaction and what that interaction needs of its caller, and HFS is reached only with the proof that the caller has it.

## Names

| Name                                                                                 | Is                                                                                                                                                                                                                                       | Is not                                                                         |
| ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| [`Interaction`](../src/interaction/mod.rs)                                           | One thing a request asks the FHIR API to do, in the R4 RESTful API's words: read, vread, update, patch, delete, create, search, history, capabilities, batch, transaction, an operation by name, a Bulk Data request about an export job | A route, an HFS handler, or a permission. It says nothing of the caller        |
| [`FhirId`](../src/interaction/mod.rs), [`R4ResourceType`](../src/interaction/mod.rs) | A path segment that parsed as an R4 `id` (`[A-Za-z0-9\-\.]{1,64}`), or as the name of a type R4 defines                                                                                                                                  | A string. `$export` and `_history` are neither                                 |
| [`RequestLine`](../src/interaction/classify.rs)                                      | The parts of a request that say which interaction it is: method, path, query, `If-None-Exist`. A bundle entry's `request` has the same parts                                                                                             | The request. It has no body and no caller                                      |
| [`InteractionRequest`](../src/interaction/classify.rs)                               | A request paired with the interaction it classified as                                                                                                                                                                                   | A request someone labelled. Only classifying makes one                         |
| [`SearchReach`](../src/interaction/search_reach.rs)                                  | The types a search touches beyond the one it searches: those returned beside the matches, and those matched through                                                                                                                      | The search's results, or a filter on them                                      |
| [`ReferenceTargets`](../src/interaction/search_reach.rs)                             | For each type and reference search parameter, the types it may point at, read from the R4 `SearchParameter` bundle the host already deploys                                                                                              | A second copy of the search parameters: it is read from the one HFS indexes by |
| [`InteractionRequirement`](../src/interaction/requirement.rs)                        | What an interaction needs of its caller: `Public`, or a list of `scopes-rust` `Scope`s a grant must cover                                                                                                                                | A second scope vocabulary, or the check itself                                 |
| [`Caller`](../src/admitted_interaction.rs)                                           | Who is asking, as the host's bearer gate left it: a verified grant, or unverified on an exempt path                                                                                                                                      | An identity. It carries scopes only                                            |
| [`AdmittedInteraction`](../src/admitted_interaction.rs)                              | The capability: a request that is an interaction its caller's grant covers                                                                                                                                                               | A promise that HFS will answer `200`                                           |
| [`Hfs`](../src/hfs.rs)                                                               | HFS's router, with an `AdmittedInteraction` as the only thing it takes                                                                                                                                                                   | A router anyone can call. `raw_hfs_router` goes                                |
| [`FhirR4Route`](../src/fhir_r4_route.rs)                                             | What the FHIR router answers: an interaction, the SMART discovery document, a web UI page, the web UI's settings                                                                                                                         | Everything HFS has a route for                                                 |

## The model

1. **A request to the FHIR API is one interaction, or it is not served.** `InteractionRequest::classify` reads the method and path against a table of shapes (in [`classify.rs`](../src/interaction/classify.rs)); a request that fits none gets the host's `404`, before any token is looked at. Every id position holds a `FhirId` and every type position an `R4ResourceType`, so a segment that means something else is never read as either. What is served is therefore the list in that file: a route HFS has, or gains in a later release, is not served until an interaction names it.
2. **The gate decides who may perform an interaction, never whether a standard one exists.** Every interaction FHIR R4 defines and HFS implements is classified: system history, `$everything` across patients, `$export`, searches with `_include`, transactions. Not classified are the surfaces that are HFS's own and not FHIR: tenant administration, the console, SQL-on-FHIR, `$nl-search`, `$reindex`, `$purge`, bulk submit, and its liveness and readiness probes (the host has `/health`).
3. **Each interaction says what it needs**, as a value (`Interaction::requirement`): `Public` for the two a client reads before it holds a token, otherwise a list of `Scope`s. The letters are SMART App Launch 2's own table. A search needs more than its own type when its parameters reach further; a batch or transaction needs what each of its entries needs, each entry classified by the function a request of its own goes through; a conditional reference in a transaction is a search of the type it names.
4. **HFS is reached only through `AdmittedInteraction`**, whose constructors check the caller's grant against that requirement with `Grant::missing_scopes`, the test `Scoped<F>` runs. `Hfs` holds HFS's router in a private field and takes nothing else.
5. **HFS's own authorization stays on underneath**, over the same verifier and the same scopes. The gate is trusted for which requests are served and who may make them; HFS for everything only the store knows (existence, versions, `If-Match`, whose export job it is) and for a second reading of the scopes. The table is in [`hfs.rs`](../src/hfs.rs). Where the two layers read a request differently, a caller needs both.

### Scope contexts

A requirement is stated in the `user` context, and `scopes-rust`'s existing `ContextLevel::covers` does the rest:

| A grant's scope in | Counts toward a requirement | Why                                                                                                                                                                                                                                                 |
| ------------------ | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `system/`          | yes                         | The client may reach every record of the type                                                                                                                                                                                                       |
| `user/`            | yes                         | The server has one Owner and no per-user record rules, so what a user may reach is every record of the type. The web UI signs in as `user/*.cruds`                                                                                                  |
| `patient/`         | no                          | It grants one patient's compartment. The server's tokens name no patient and the gate confines nothing to a compartment, so it cannot honour the grant as given, and will not honour it as more. HFS refuses such a grant today for the same reason |

The gate does not enforce patient compartments. When a token can name its patient, a requirement gains a second form (a permission within that patient's compartment); `access_to` in [`requirement.rs`](../src/interaction/requirement.rs) is where that is added.

### What must always hold

- A request that reaches HFS is an `Interaction`, and its caller's grant covered that interaction's requirement at the moment it was admitted.
- An interaction's requirement is `Public` or names at least one scope, except a bundle with no entry that needs one.
- The paths the bearer gate exempts are exactly the paths of the `Public` interactions and the SMART discovery document.
- No handle on HFS's router exists outside `Hfs`.
- A `patient/` scope admits nothing.

### Rules that can change independently

| Decision                                                                          | File                                                                    |
| --------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| What an interaction is                                                            | [`interaction/mod.rs`](../src/interaction/mod.rs)                       |
| Which request is which interaction                                                | [`interaction/classify.rs`](../src/interaction/classify.rs)             |
| What a search's parameters reach                                                  | [`interaction/search_reach.rs`](../src/interaction/search_reach.rs)     |
| What a bundle holds                                                               | [`interaction/bundle_entries.rs`](../src/interaction/bundle_entries.rs) |
| Which permission on which types an interaction needs, and which contexts count    | [`interaction/requirement.rs`](../src/interaction/requirement.rs)       |
| Whether a caller is admitted, and what a refusal says                             | [`admitted_interaction.rs`](../src/admitted_interaction.rs)             |
| Who can reach HFS                                                                 | [`hfs.rs`](../src/hfs.rs)                                               |
| What the FHIR router answers besides interactions, and who serves an admitted one | [`fhir_r4_route.rs`](../src/fhir_r4_route.rs)                           |

## What each interaction needs

`c`, `r`, `u`, `d`, `s` are SMART v2's create, read, update, delete and search. "Every type" is the `*` wildcard: only a grant holding `*` at that letter covers it.

| Interaction                                        | Request                                                                          | Needs                                                                                                           |
| -------------------------------------------------- | -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| capabilities                                       | `GET /metadata`                                                                  | nothing: public                                                                                                 |
| read                                               | `GET /[type]/[id]`                                                               | `r` on the type                                                                                                 |
| vread                                              | `GET /[type]/[id]/_history/[vid]`                                                | `r` on the type                                                                                                 |
| history, instance                                  | `GET /[type]/[id]/_history`                                                      | `r` on the type                                                                                                 |
| history, type                                      | `GET /[type]/_history`                                                           | `s` on the type                                                                                                 |
| history, system                                    | `GET /_history`                                                                  | `s` on every type                                                                                               |
| create                                             | `POST /[type]`                                                                   | `c` on the type                                                                                                 |
| update, patch                                      | `PUT`, `PATCH /[type]/[id]`                                                      | `u` on the type (an update that creates is within `u`, as SMART has it)                                         |
| delete                                             | `DELETE /[type]/[id]`                                                            | `d` on the type                                                                                                 |
| conditional create, update, patch, delete          | `POST /[type]` with `If-None-Exist`; `PUT`, `PATCH`, `DELETE /[type]?[criteria]` | the write's letter and `s` on the type, and what the criteria reach                                             |
| search, type                                       | `GET /[type]?…`, `POST /[type]/_search`                                          | `s` on the type, and what the parameters reach                                                                  |
| search, compartment                                | `GET /[compartment]/[id]/[type]?…`                                               | `s` on the type searched, and what the parameters reach                                                         |
| search, system                                     | `GET /?…`, `/_search`                                                            | `s` on each type in `_type` (every type without it), and what the parameters reach                              |
| batch                                              | `POST /`                                                                         | what each entry needs                                                                                           |
| transaction                                        | `POST /`                                                                         | what each entry needs, and for each conditional reference, `s` on the type it names and what its criteria reach |
| `$versions`                                        | `GET /$versions`                                                                 | nothing: public                                                                                                 |
| `$validate`                                        | `POST /[type]/$validate`; `GET`, `POST /[type]/[id]/$validate`                   | `c` on the type for a resource in the body; `r` for the stored one                                              |
| `$everything`, every patient                       | `GET`, `POST /Patient/$everything`                                               | `r` on `Patient` and on each type in `_type` (every type without it)                                            |
| `$everything`, one patient                         | `GET /Patient/[id]/$everything`                                                  | `r` on `Patient`; each related type is a search of its own, left out when the caller may not make it            |
| `$export`                                          | `GET`, `POST /$export`, `/Patient/$export`, `/Group/[id]/$export`                | `r` on each type in `_type` (every type without it), and on `Group` for a group's                               |
| an export job's status, its deletion, a file of it | `GET`, `DELETE /export-status/[job]`; `GET /export-file/[job]/[part]`            | `r` on every type; HFS then checks the job is the caller's                                                      |

What a search's parameters reach ([`search_reach.rs`](../src/interaction/search_reach.rs) has the whole table):

| Parameter                                                                | Needs                                        |
| ------------------------------------------------------------------------ | -------------------------------------------- |
| `_include=[source]:[parameter]:[target]`                                 | `r` on `[target]`                            |
| `_include=[source]:[parameter]`                                          | `r` on every type the parameter may point at |
| `_revinclude=[source]:[parameter]`                                       | `r` on `[source]`                            |
| `_include=*`, `_revinclude=*`                                            | `r` on every type                            |
| a chained parameter, `[parameter]:[type].[rest]` or `[parameter].[rest]` | `s` on each type it passes through           |
| `_has:[type]:[reference]:[rest]`                                         | `s` on `[type]`                              |
| `_list=[id]`                                                             | `s` on `List`                                |
| a special parameter (`_…`) with no rule                                  | `r` and `s` on every type                    |

A refusal is a `403` with an `OperationOutcome` naming the scopes the grant lacks, and RFC 6750's `WWW-Authenticate: Bearer error="insufficient_scope"` carrying them. The gate refuses a request whole: it filters no response.

## Where it lives

In `fhir-r4-rust`, between the host's bearer gate and HFS. `setup_fhir_r4` moves the router HFS builds into `Hfs` and mounts one fallback handler that takes an `AdmittedInteraction`; the composition is sketched at the end of [`fhir_r4_route.rs`](../src/fhir_r4_route.rs). The grant comes from the `ScopeClaims` the host's bearer gate (`authorization_server_auth_middleware`) already attaches.

- **`is_fhir_r4_route`** becomes "is this a `FhirR4Route`": an interaction by its method and path, the SMART discovery document, a web UI page, or the web UI's settings. `FHIR_ROOT_SEGMENTS`, the `$`-prefix rule and `FHIR_WELL_KNOWN_DOCUMENTS` go. `UNAUTHENTICATED_FHIR_PATHS` is derived from the `Public` interactions.
- **The web UI** (`/ui`) stays mounted beside the gated API, behind its own session. It is a client of the API like any other: a page's FHIR calls arrive with the UI session's bearer, put there by the host's `session_cookie_bearer` layer, and are classified and admitted by the same rule. Its `user/*.cruds` covers every requirement. Its settings document (`/_user/settings`) is HFS's own and not an interaction; it is `Hfs`'s second and last door, for a verified caller's own document.
- **In-process delegation.** `raw_hfs_router` is no longer handed out. `ohif-server-rust` is given the gated FHIR API instead, still as a plain `axum::Router` (a slice cannot depend on this crate), and still forwards the caller's bearer, so its `GET /DocumentReference/[id]` is verified, classified and admitted like a visitor's. This crate's own `$everything` for one patient is served after admission, and each read and search it makes is classified and admitted for the same caller before it reaches HFS.
- **Tests in this crate** build the router without a verifier, so they say nothing about scopes. The scope boundary is a property of the composed server and is tested there.

## The invariant, as tests

In `wildflower-server-rust/tests/serve.rs`, which mints tokens for chosen scopes (`client_token`) and drives the real tunnel listener. Each first writes with the Owner's token what the narrow token is then refused, so a refusal is never an empty store.

### Classification

- a path that is no interaction gets the host's not-found, whatever the token
- an operation name in an id position is no interaction
- an id outside the FHIR id grammar is no interaction
- the paths served without a token are the public interactions and SMART discovery

### Read, vread, instance history

- a token with read on one type reads that type and is refused another
- a token with search and not read on a type is refused a read of it
- vread and instance history need read on the type

### Create, update, patch, delete

- each write needs its own letter on the type
- a read-only token is refused every write on its type
- a conditional write needs search on the type beside its write letter

### Search

- a search needs search on its type
- an include needs read on each type it can return
- an include that names its target needs read on that type alone
- a revinclude needs read on the type it names
- a wildcard include needs read on every type
- a chained parameter needs search on each type it passes through
- a `_has` parameter needs search on the type it names
- a post search is judged by its form parameters as a get search is by its query
- a compartment search needs search on the type searched

### History

- type history needs search on the type
- system history needs search on every type

### Operations

- everything for every patient needs read on every type it returns
- everything for one patient returns only the types the token may search
- an export needs read on every type it exports
- an export job's status and files need read on every type

### Batch and transaction

- a bundle is admitted when every entry is
- a bundle with one entry the token does not cover is refused whole and writes nothing
- an entry that is no interaction refuses the bundle
- a search entry needs search on its type
- a conditional reference needs search on the type it names
- a bundle inside a bundle is refused

### Contexts and callers

- a user scope counts as a system scope does
- a patient scope admits nothing
- a token with no FHIR scope is refused every interaction but the public ones
- a refusal names the scopes the token lacks
- the dicom file route reads its DocumentReference through the gate

### In this crate, without a server

Classification round-trips (an interaction written as its request line classifies back to itself, by property test); no request line classifies to an interaction holding a non-id; every interaction's requirement is public or names a scope; only `hfs.rs` names HFS's router (a source guard, as the other slices have).

## Staging

1. **Path-level interactions.** `Interaction` from the method and path, `FhirId`, the requirement of every interaction that needs only its own type or every type, `AdmittedInteraction`, `Hfs`, `FhirR4Route`, the refusal's shape, in-process callers on the gated API. Tests: classification; read, vread and history; writes; operations; contexts and callers. At this stage a search needs `s` on its type and its reach is not yet judged, and `POST /` is admitted to any verified caller and judged entry by entry by HFS alone.
2. **Search parameters.** `ReferenceTargets` and `SearchReach`, for a query, a form body, a compartment search and a conditional write's criteria. Tests: search.
3. **Bundle entries.** Entries by `RequestLine`, conditional references, whole-bundle refusal. Tests: batch and transaction.
4. **`$everything` for one patient through admitted interactions, and exports by `_type`.** Either can come at any point after stage 1.

A first-party client that a stage would refuse gets its scopes corrected before that stage lands (see question 9).

## What an HFS upgrade changes

The server is held at HFS 0.2.8. HFS 0.2.10 to 0.2.14 move much of the same judgement into HFS: it classifies a request by the route that will serve it, judges system and type history as searches, judges the types `$everything` returns, the types an include returns and a chain or `_has` passes through, each bundle entry by its own shape, conditional references and conditional writes as searches, and an export kick-off without `_type`. After an upgrade, stages 2 and 3 above and the history and operation rows of stage 1 would state what HFS also enforces, and the two layers would agree letter for letter (the rules here follow SMART's table, as upstream's do).

An upgrade would not give: the allowlist (HFS serves every route it has), the id grammar, a refusal of the surfaces that are HFS's own, an invariant this repository states and tests for itself, or any say over what in-process callers reach. Upstream's `main` also publishes its table of routes and what each requires (`helios_rest::routing::requirements`), which would let a test here assert that every route HFS declares is either an interaction or listed as not offered.

## Questions

1. **The gate and the upgrade.** Stage 1 is worth having at any HFS version. Stages 2 and 3 are largely what 0.2.10 and later do themselves. Recommendation: build stage 1 now, and decide stages 2 and 3 by how far off the upgrade is: if it is near, write their tests over the composed server and let HFS satisfy them; if it is not, build them. What would change my mind: wanting the server's scope boundary never to rest on upstream alone, which is an argument for building all three regardless.
2. **Bundle entries in stage 1?** You expected paths first, then search parameters, then entries. An entry's `request.url` is a second way to name a path, so until entries are classified the list of what is served is not yet whole. Recommendation: move the path-level classification of entries into stage 1 (the same function, plus reading the body once at the gate) and leave conditional references for stage 3. What would change my mind: buffering bodies of up to 1 GiB at the gate being unwelcome in the first PR.
3. **History needs `s`, not `r`.** You proposed read on every type for system history. SMART's table puts type- and system-level history under `s` and instance history under `r`, and upstream follows it. Recommendation: follow SMART, so a grant means here what it means on any SMART server. Until an upgrade, type history needs `s` at the gate and `r` in HFS 0.2.8, so both. What would change my mind: preferring one plain rule ("history is reading") over SMART's wording.
4. **Included types need `r`, chained types `s`; an untyped include needs every target.** You proposed search on every type reached. SMART is silent. Returned resources are read and matched-through ones are searched, which is also upstream's rule. The gate refuses and does not filter, so `_include=Observation:subject` needs `r` on `Patient`, `Group`, `Device` and `Location`, and a client with `Patient` alone writes `_include=Observation:subject:Patient`. Recommendation: as sketched. What would change my mind: a SMART app we care about that sends untyped includes on a narrow grant, which would argue for dropping the types it may not read from the response instead, as upstream does.
5. **A batch is refused whole.** R4 has each entry of a batch succeed or fail on its own; a transaction is all or nothing. The gate stands in front of HFS and admits or refuses a request, so a batch with one entry the grant does not cover gets a `403` naming the scopes, where R4 would answer `200` with a `403` on that entry. This is the one place the sketch departs from the standard. Recommendation: accept it for now; first-party batches are of one kind of entry. What would change my mind: a client that relies on partial batches, which would mean the gate splitting a batch and answering per entry.
6. **`patient/` scopes admit nothing.** That matches what HFS does today and what the gate can honestly enforce. The consent card's wording for a `patient/` grant, and the three sample clients seeded with `patient/` scopes, describe something else. Recommendation: keep the rule, and correct the wording and the samples in their own PR. What would change my mind: wanting launch-patient tokens soon, in which case the compartment form of a requirement is worth sketching before stage 1 is built.
7. **What HFS serves that is neither FHIR nor in the Capability Statement doc.** `/_user/settings` is needed by the web UI: recommendation, keep it, for any verified caller's own document. `/_liveness` and `/_readiness`: recommendation, not served, as nothing calls them and the host has `/health`. `DELETE /[type]/[id]/_history` and `…/_history/[vid]`: R4 and R5 define no deletion of history (it is trial use in the R6 build), nothing calls them: recommendation, not served. Bulk submit and its JWKS document: not wired, so not served until they are. What would change my mind: a use for any of them.
8. **In-process callers through the same capability.** Recommendation: yes, by handing other slices the gated API where they get the raw router today. It costs one more in-process token verification on each delegated read. What would change my mind: that cost showing in the DICOM viewer, in which case the delegated request carries the already-verified claims.
9. **First-party clients the model would refuse.** Set against the scopes each client is seeded with:

   | Client                         | What it sends                                                                                   | Under the model                                                                                                                                                 | Proposal                                                                                               |
   | ------------------------------ | ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
   | Importer                       | a batch of reads and a transaction of updates over every imported type, which includes `Binary` | refused: its client has no `Binary` scope. HFS judges entries by type already, so the gate does not introduce this (found by reading, not by running an import) | add `system/Binary.cruds` to the Importer's client, before stage 3 and worth doing regardless          |
   | Synthetic Data                 | a batch of updates over whatever its snapshot holds                                             | refused if the snapshot holds a type beyond its ten                                                                                                             | check the published snapshot's types against the client's scopes; widen if they differ                 |
   | Assistant                      | searches whose parameters the model chooses, so includes, chains and `_has`                     | admitted on its seeded `system/*.cruds`; under a grant the Owner narrowed at consent, a search that reaches a withheld type is refused, with the scopes named   | none in the gate. The refusal is the truthful answer; its search tool could check reach before sending |
   | Derivation                     | reads and a transaction over `Observation`, `Provenance`, `Device`                              | no client exists yet                                                                                                                                            | seed those three when its app is registered                                                            |
   | every other first-party client | reads, typed searches with plain parameters, transactions of updates on types it holds          | admitted                                                                                                                                                        | none                                                                                                   |

   No first-party code sends `_include`, `_revinclude`, a chain, `_has`, a conditional write, a conditional reference, `$everything`, `$export`, history or vread. The Importer and Synthetic Data write references as they found them, so imported data could hold a conditional reference; in a transaction that would need `s` on the type it names.

10. **The refusal's body.** FHIR clients expect an `OperationOutcome`; every other gated surface of the server answers the shared `InsufficientScope` body with `missingScopes`. Recommendation: the `OperationOutcome`, with the scopes also in RFC 6750's `WWW-Authenticate` header for a client that wants to act on them. What would change my mind: the launcher wanting to offer "widen this grant" from a FHIR refusal with the code it already has for `missingScopes`.

## Related

- [Capability Statement](./Capability%20Statement.md): where this crate diverges from stock HFS. Its "Served at the root, on FHIR paths only" section becomes a pointer here when stage 1 lands.
- [Scope-Gated Endpoints Explanation](../../../../../docs/Authorization/Scope-Gated%20Endpoints%20Explanation.md): `Scoped<F>`, which this extends to FHIR.
- [Threat Model Explanation](../../../../../docs/Security/Threat%20Model%20Explanation.md): the trust boundary this gate is.
