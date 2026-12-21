# slices/fhir/ Packages Explanation

FHIR domain — the FHIR R4 wire surface for patient/observation/binary resources. The server is the off-the-shelf [HeliosSoftware/hfs](https://github.com/HeliosSoftware/hfs) FHIR server, embedded by `fhir-r4-rust`, which lives with the server that mounts it in [`apps/host/wildflower-server/`](../../../apps/host/wildflower-server/AGENTS.md) because the host is its only consumer; the TypeScript packages describe the wire protocol and consume it.

- **`fhir-r4`** — standalone FHIR R4 package: pure Effect schemas for datatypes and resources (`data-types/`, `resources/`), the `HttpApi` description of the FHIR REST surface (`http-api-definition/`, base-relative — consumers name the FHIR base), the derived HTTP client (`clients/`), and how FHIR uses HTTP as plain values, a status line and an entity tag, with no `@effect/platform` (`http/`). No server implementation, no persistence — the decoded type of every schema is a plain FHIR R4 value.
- **`fhir-r4-react`** — React adapter: the tokenless client runtime layer (`FhirR4ResourcesRouterContext`) and the `useRunAuthed` hook a consumer's queries run through it with. Its `./smart` entry is the other half — the SMART sign-in as Effects over `authorization-core/smart-client`'s (`redirectToSignIn`, which probes the server first, on the way out, `completeSignInAfterRedirectHere` on the way back, run once by `useSmartHandshake`, with `rootArrivalFrom` reading the app root's arrival and `appRootRedirectUri` naming the app root every launch returns to), the `SmartConnection` a completed sign-in makes, the `SmartClient` its readers read through, the **SMART runtime** (`smartRuntimeFor`: `SmartClient` and the typed client over one transport, and `buildSmartRouterContext` over it) a SMART app served from its own origin wires itself up with, and a stub FHIR server for tests (`./smart/test-helpers`). The standalone connect menu an app mounts over those primitives (`ConnectMenu`), and the app root around it, live in `slices/smart-app-react`, so this package carries no Wildflower chrome. Consumers of `./smart` today: `apps/medications/medications-web`, `apps/importer-web`, and `smart-app-react`; the wiring lives here rather than in those apps because it is a property of serving a SMART app from its own origin, not of any one app.
- **`fhir-ca-infoway`** — Canadian identifiers on top of `fhir-r4`: Canada Health Infoway's provincial health card naming systems (Ontario, British Columbia, plus a Wildflower-minted one for any other province) and `HealthCardIdentifier.FromPrinted`, a schema from a health card number as printed to its `Identifier` that fails on a number not its province's shape. Its own package because the systems are jurisdictional, not R4, and every Canadian source and the identity matcher must name a card the same way; it depends on `fhir-r4` for the `Identifier` wire schema only.
- **`fhir-r4-rust`** — the production FHIR server host. Embeds HFS (`helios-rest`/`helios-persistence`/`helios-auth`, pinned `=0.2.x`) over SQLite, and overrides `/.well-known/smart-configuration` with a SMART App Launch-shaped discovery doc pointed at the authorization server's OAuth endpoints. Served and auth-gated by `wildflower-server-rust` at the server's root, on the paths `is_fhir_r4_route` names FHIR's (see it and `UNAUTHENTICATED_FHIR_PATHS` in `fhir-r4-rust/src/lib.rs`).

## History: where `emr-core` went

The slice used to carry `emr-core`, a LiveStore-backed domain layer (tables, events, materializers, row schemas) that acted as a JS-hosted EMR server, with `fhir-r4` as a wire adapter mapping FHIR JSON onto those rows and implementing the HTTP handlers in TS. When the server moved to HFS/Rust, that whole layer became dead code: `emr-core` was deleted, the TS `http-api-implementation` and its LiveStore-backed integration/profile suites were removed, and `fhir-r4`'s schemas were collapsed into single pure FHIR R4 schemas (the decoded type is the FHIR value itself, not a store row).

## Layering rules

- **`fhir-r4` is platform-neutral.** No DOM, no Node `fs`, no store bindings.
- **`fhir-r4` depends on no other fhir package.** `fhir-r4-react` and `fhir-ca-infoway` depend only on `fhir-r4`. `fhir-r4-rust` shares no code with the TS packages — the wire format is the contract.
- **Tests live alongside code** (`*.test.ts` next to the file they cover). They are pure schema round-trip/property tests; server behaviour is HFS's responsibility (HFS has its own test suite upstream).

## Contract with the server (no automated drift guard)

Unlike other slices there is **no** OpenAPI-snapshot drift pair between the TS `HttpApi` definition and the Rust server, because `fhir-r4-rust` mounts HFS's router wholesale rather than hand-authoring `utoipa` routes. The `HttpApi` describes the standard FHIR R4 REST subset the app uses; HFS implements standard FHIR R4. If either side changes, sync is manual — see the [Client Capabilities Reference](../fhir-r4/docs/Client%20Capabilities%20Reference.md) for the catalogued client-side gaps.

## References

- [Client Capabilities Reference](../fhir-r4/docs/Client%20Capabilities%20Reference.md)
- [Effect Patterns Reference](../../../docs/Effect/Patterns%20Reference.md)
