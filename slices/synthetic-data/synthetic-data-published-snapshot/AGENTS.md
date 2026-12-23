# AGENTS.md — slices/synthetic-data/synthetic-data-published-snapshot

The **published snapshot, fetched**. The data repo
([`wildflowerhealthio/synthetic-data`](https://github.com/wildflowerhealthio/synthetic-data))
publishes its snapshot as static files; this package says where, fetches them
for `synthetic-data-core-js`'s `Snapshot.Reader`, and hands some of its people
to an in-browser demo. It uses the web's `fetch`; only `./open-demo` reaches the
React-side SMART packages.

- `src/snapshot-files.ts`, the root entry — `PUBLISHED_SNAPSHOT_ADDRESS`;
  `snapshotRootOf` (an `http`/`https` address naming the snapshot's directory
  or its `index.json`, or why it is not one); and `fetcherAt`, the
  `Snapshot.Reader.FileFetcher` that `fetch`es each file with
  `credentials: 'omit'`, a network error or a non-2xx being an
  `UnreadableFile`.
- `src/demo-seed.ts`, the `./demo-seed` entry — `fetchDemoSeed`: some of a
  snapshot's people (`SnapshotPeople`), fetched live, as the resources
  `fhir-r4-in-process-server`'s `Server.make` takes. A record that says no
  `meta.lastUpdated` is given the snapshot's as-of. `PUBLISHED_DEMO_PEOPLE` is
  who a demo starts with: everyone the data repo publishes. It needs no
  `Snapshot.WriteOrder`: a server is seeded with every resource at once.

- `src/open-demo.ts`, the `./open-demo` entry — `openPublishedDemo`: the
  `SmartRuntime` of a demo over `PUBLISHED_DEMO_PEOPLE`, for an app to pass
  `smart-app-react`'s `SmartAppRoot` as `openDemo`; and `openEmptyDemo`, the
  same over a server that holds nothing, for the Synthetic Data Loader. Each
  call makes a new server.
- `src/test-helpers.ts`, the `./test-helpers` entry — `publishedSnapshotStub`:
  a `fetch` that serves a small snapshot of everyone published, for a test that
  opens a demo, and the URLs it was asked for besides.

## Rules

- **The snapshot's host gets no credentials.** A snapshot is public; files are
  never fetched through a SMART client, whose bearer token is for the FHIR
  server alone.
- **Load `./open-demo` and `./demo-seed` when a demo is opened**, with a dynamic
  `import()`: they bring the FHIR server and the snapshot's importers with them.

## Tests

- `demo-seed.test.ts` seeds the real in-process server from a snapshot of
  generated records and reads every one back through `fhir-r4-react`'s
  `inProcessSmartRuntime`. It runs in Node: jsdom's `TextEncoder` is from
  another realm, and the HAR codec rejects its output.
- `open-demo.test.ts` opens the demo over a snapshot of the published people's
  keys, and the empty one without reading a snapshot.
- `snapshot-files.test.ts` — the addresses `snapshotRootOf` reads and refuses.

## References

- [synthetic-data-core-js AGENTS.md](../synthetic-data-core-js/AGENTS.md) — the
  snapshot, its header and its reader.
- [slices/synthetic-data/AGENTS.md](../AGENTS.md) — the slice and its packages.
