# OpenAPI Spec Drift How-To

How to put a slice's HTTP wire contract under the cross-language drift check, so
the Rust/axum server (`utoipa`) and the TypeScript Effect `HttpApi` client can't
silently disagree.

## What the check is

Each slice with an HTTP surface commits an OpenAPI **snapshot** emitted by its
Rust routes, and two tests pin it from both sides:

- a **Rust snapshot test** proves the committed JSON matches what `utoipa` emits
  from the live axum routes (so the snapshot can't go stale vs the server), and
- a **TS drift test** proves the slice's Effect `HttpApi` matches that same JSON
  on wire shape (field presence, required-ness, primitive kind, union arity).

The generic comparison engine lives in
[`shared-structures-core/openapi-drift`](../../slices/shared-structures/shared-structures-core/src/openapi-drift/index.ts)
(`collectSpecDrift` — a _compatibility_ policy: "can this client talk to this
server?", not a full diff). The shared test harnesses are
[`shared-structures-core/openapi-drift/testing`](../../slices/shared-structures/shared-structures-core/src/openapi-drift/testing.ts)
(`defineSpecDriftTest`) and
[`shared-structures-rust`'s `openapi_snapshot`](../../slices/shared-structures/shared-structures-rust/src/openapi_snapshot.rs)
(`assert_up_to_date`). `authorization-server` and `request-log` are the worked examples.

The `api-sync` CI workflow runs **both** halves whenever either side changes, so
a one-sided change can't slip drift past the per-language `Rust` /
`TypeScript` CI workflows. It is project-agnostic — the steps below need **no
workflow edit**.

## Add a slice (Rust side)

In `slices/<slice>/<slice>-rust`:

1. Add `utoipa.workspace = true` and `utoipa-axum.workspace = true` to
   `[dependencies]`, and the shared helper to `[dev-dependencies]`:
   `shared-structures-rust = { path = "...", features = ["openapi-snapshot"] }`.
2. `#[derive(ToSchema)]` on the wire types. For a field that is `Option<T>` but
   **always serialized** (no `#[serde(skip_serializing_if)]`), add
   `#[schema(required)]` — it's required-on-the-wire, and this overrides
   utoipa's Option-implies-optional default to match a TS `Schema.NullOr`.
   utoipa 5.5 parses `#[schema(required)]` as a bool-or-true flag, so the bare
   attribute reads as `required = true`.
3. `#[utoipa::path(...)]` on each handler (method + `path` + `responses` +
   `request_body`), and assemble them with `utoipa_axum`'s `OpenApiRouter` +
   `routes!` so the spec is collected from the same routes that serve traffic
   (see `authorization-server-rust`/`request-log-rust` `http/mod.rs` → `documented_router()`).
4. Add the snapshot test, delegating to the shared helper with the **shared
   name** so CI's workspace-wide run picks it up:

   ```rust
   const SPEC_PATH: &str =
       concat!(env!("CARGO_MANIFEST_DIR"), "/openapi/<name>.openapi.json");

   #[test]
   fn openapi_spec_snapshot_is_up_to_date() {
       wildflowerhealthio_shared_structures::openapi_snapshot::assert_up_to_date(&openapi_spec(), SPEC_PATH);
   }
   ```

5. Generate the committed snapshot (it's git-tracked and oxfmt-ignored via the
   `**/openapi/*.openapi.json` glob, so it stays byte-exact with serde_json):

   ```bash
   mkdir -p slices/<slice>/<slice>-rust/openapi
   UPDATE_OPENAPI=1 cargo test -p <slice>-rust openapi_spec_snapshot_is_up_to_date
   ```

## Add a slice (TS side)

In `slices/<slice>/<slice>-core`, add `shared-structures-core` to
`devDependencies` and a `*.openapi-drift.test.ts` (the filename must contain
`openapi-drift` so CI's `vp test openapi-drift` matches it):

```ts
import { defineSpecDriftTest } from '@wildflowerhealthio/shared-structures-core/openapi-drift/testing'
import { MyApi } from './index.ts'

defineSpecDriftTest({
  name: 'my slice',
  serverSpec: new URL('../../../<slice>-rust/openapi/<name>.openapi.json', import.meta.url),
  clientApi: MyApi,
  scope: [
    ['/my/path', 'get'],
    ['/my/path', 'put'],
  ],
  // Optional: `responsesNotCompared` for endpoints whose response is not a JSON
  // contract (e.g. a browser 302 / HTML page) — their params/body still compare.
  // Optional: `requestsNotCompared` for endpoints whose *request body* can't
  // normalize equal across languages — e.g. a raw binary upload that utoipa
  // renders as `Vec<u8>` (`integer[]`) while Effect emits
  // `{type:'string',format:'binary'}`. Their params/responses still compare;
  // pin the excluded body with a focused test so it can't silently drift.
})
```

## Gotchas

- **`Schema.Int`, not `Schema.Number`, for Rust `i64`/`i32`.** The engine treats
  OpenAPI `integer` and `number` as distinct kinds; `utoipa` emits `i64` as
  `integer`, and `Schema.Number` emits `number` → drift. A JSON number is a JSON
  number on the wire, but the spec types must agree.
- **Nullability is ignored; required-ness is not.** `["string","null"]`
  normalizes to `string`; what matters is whether the field is in `required`.
  Match a `Schema.NullOr` (required key, nullable value) with `Option<T>` +
  `#[schema(required)]`; match a `Schema.optionalWith` (optional key) with a
  plain `Option<T>` (utoipa's default).
- **`DateTime<Utc>` needs `#[schema(value_type = String)]`**: the workspace's
  utoipa has no `chrono` feature.
- **Regenerate, don't hand-edit, the snapshot** — `UPDATE_OPENAPI=1 cargo test
  -p <slice>-rust openapi_spec_snapshot_is_up_to_date`. The committed JSON must
  stay byte-exact with `serde_json::to_string_pretty` (the Rust snapshot test
  asserts equality), which is why it's excluded from oxfmt.
- **Keep `defineSpecDriftTest` generic over `fromApi`'s `<Id, Groups, E, R>`.**
  A materialized supertype like `HttpApi.HttpApi.Any` is _not_ assignable from a
  concrete `HttpApi`, so the shared TS factory must stay generic over the API's
  type parameters rather than narrowing its `clientApi` to `HttpApi.HttpApi.Any`
  — otherwise concrete slice APIs won't type-check against it.
- **Opaque cross-boundary JSON: `#[schema(value_type = Value)]`, not
  `Object`.** When a field carries a JSON payload whose schema the _other_ side
  owns — e.g. a config blob whose tagged union the TS client defines and the
  crate stores verbatim — annotate it `#[schema(value_type = Value)]`. That
  emits an empty schema `{}`, which the drift engine normalizes to `any`: a
  wildcard that matches whatever the client declares, so widening the TS union
  never breaks the gate. `value_type = Object` is **not**
  equivalent — it emits `{"type":"object"}`, which normalizes to an object with
  zero fields and drifts against the client's concrete union ("field on client,
  MISSING from server"). This holds however the value is stored on the Rust side
  (a plain `serde_json::Value` mapped to a TEXT column via
  [`JsonText`](../Persistence/Diesel%20Persistence%20How-To.md#json-columns-map-a-serde_jsonvalue-through-a-text-newtype),
  a `#[serde(transparent)]` newtype, …) — the wire shape is the raw inner value,
  and `value_type = Value` documents exactly that opacity.

## Publishing the API reference

The committed snapshots are also the published API reference.
[`apps/server-docs-web`](../../apps/server-docs-web/README.md)
bundles them into an interactive [Scalar](https://scalar.com) console, one
sidebar source per slice, pointed at whichever server the reader chooses. Paths
in each slice's spec already carry that slice's host mount prefix, so the
console needs no re-nesting. It ships the same files the drift check holds to
the live routes, so it can't drift from the server — no extra guard is needed.

FHIR/HFS is the one **inverted** group: HFS (the embedded third-party FHIR
server) emits no OpenAPI spec, only a FHIR CapabilityStatement at
`/metadata`. So its snapshot
(`slices/fhir/fhir-r4/openapi/fhir-r4.openapi.json`) is generated **from the TS
side** — `OpenApi.fromApi` on the `fhir-r4` Effect `HttpApi`, kept fresh by
`slices/fhir/fhir-r4/src/http-api-definition/openapi-drift.test.ts` (regenerate
with `UPDATE_OPENAPI=1 vp test --config slices/fhir/fhir-r4/vite.config.ts
openapi-drift`). It documents "the surface as the client uses it", and is **not** a drift guard
against HFS itself (that pairing stays hand-synchronized; see the fhir slice
docs).

To keep the console readable, each handler's `#[utoipa::path]` carries a
fine-grained `tag` (e.g. `OAuth 2.0`, `Catalogue`) — so tags are part of the
committed snapshot, and the drift check ignores them (it compares wire shape, not
tags).

## See also

- [HttpApi Composition How-To](./HttpApi%20Composition%20How-To.md) — composing
  slice `HttpApiGroup`s into a parent `HttpApi`.
- [Testing Reference](../Testing/Testing%20Reference.md).
