# AGENTS.md — slices/in-process-fhir

A FHIR R4 server that runs in the caller's process, and what tests and development-only pages drive it with. It stands in for HFS, the production server, where a demo, a dev entry or a test runs an app with no network. Nothing in production is served by it.

- **`fhir-r4-in-process-server`** — the server: plain request values in, plain answers out, over a store it holds. See its [AGENTS.md](./fhir-r4-in-process-server/AGENTS.md).
- **`fhir-r4-in-process-server-test-helpers`** — a wrapper over any such server that logs its requests, refuses or holds the ones it is told to, and says what was written. See its [AGENTS.md](./fhir-r4-in-process-server-test-helpers/AGENTS.md).

What puts a server behind an `HttpClient`, as the `SmartRuntime` an app runs on, is [`fhir-r4-react/smart/in-process`](../fhir/AGENTS.md).

## Guardrails

- **Both packages are pure.** No DOM, no `HttpClient`, no storage binding.
- **Of the fhir packages, they depend only on `fhir-r4`,** and never on its `clients`. The test helpers depend on the server, never the reverse.
- **No shipped code depends on the test helpers.** A package takes them as a `devDependency`, or for a development-only page.
- **What only one app's tests read stays with that app:** its summary of the log, its stored fixtures, which of its requests to refuse.
- **`ruths-machine` manages this folder's source and docs,** on the terms in [Code owners](../../AGENTS.md#code-owners).
