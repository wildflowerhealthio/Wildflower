# AGENTS.md — fhir-r4-in-process-server-test-helpers

`InstrumentedServer.make(server, { refusalOf, holdUntil })` wraps any in-process `Server` and gives back a `Server` a test or a development-only page can watch and make misbehave. It goes wherever a `Server` does, such as `inProcessSmartRuntime`.

- **`loggedRequests`** is every request sent, in the order they arrived, each with its answer once it has one. The log belongs to the one wrapper, so there is nothing to clear between tests. A Bundle is one request; `SubmittedBundle.entryRequestsOf` reads its entries.
- **`writtenResources`** is every resource written since the server was wrapped, as it is stored now.
- **`refusalOf`** says how to refuse a request, or `None` to let the server answer it. It is asked about each request sent alone and each entry of a Bundle; a Bundle inside another is one entry.
- **`holdUntil`** is what a request waits for before it is refused or answered. It is asked about each request as sent, so about a Bundle rather than its entries.

## What always holds

- With neither option, every request is answered exactly as the wrapped server answers it.
- A refused entry of a batch fails alone. The first refused entry of a transaction refuses it whole, before the server sees any of it, worded as HFS words it: `Transaction failed at entry 0`, then the reason when one is given.
- A held request is in the log, unanswered, and other requests are answered meanwhile.
- A batch with a refused entry reaches the server an entry at a time, so another request can be answered between two of its entries.

## References

- [The server](../fhir-r4-in-process-server/AGENTS.md)
- [Style Guide Reference](../../../docs/Style/Style%20Guide%20Reference.md)
