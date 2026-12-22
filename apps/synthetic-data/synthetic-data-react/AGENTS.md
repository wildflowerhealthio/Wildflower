# AGENTS.md — apps/synthetic-data/synthetic-data-react

The **snapshot loader's browser layer**: `SyntheticDataScreen` reads a
published snapshot from its address, lets the reader choose its members, and
loads them into the FHIR server the host app is connected to. What a
snapshot's files are, how a file reads back into the resource the import
wrote, and the order resources are written in are all `synthetic-data-core-js`'s
(`Snapshot.Header`, `Snapshot.Reader`, `Snapshot.WriteOrder`); this package
fetches, writes and shows.

## Shape

The root entry exports `SyntheticDataScreen` (`initialSnapshotAddress`) and
`PUBLISHED_SNAPSHOT_ADDRESS`, where the data repo publishes its snapshot. The
`./demo-seed` entry exports what an in-browser demo's server is seeded with;
it holds no React, so an app can load it only when a demo is opened.

- `src/synthetic-data-screen.tsx` — the screen, top to bottom:
  - the **address form**: a `Snapshot` field, read by `snapshotRootOf`, whose
    problem shows beside it; the address it starts with is read on mount;
  - the **snapshot**: its header, `index.json`, read through
    `Snapshot.Reader.readHeader` as a query keyed on the root (no retry: a
    static host answers the same twice; submitting the same address again
    refetches it), then a line with the as-of day, the totals and the
    generating commit, and a checkbox per member, all checked to begin with;
  - **Load n people**: the chosen members, as the header lists them, handed to
    `useSnapshotLoad`;
  - the load's **progress** (`Reading files… n of m`,
    `Writing resources… n of m`), the files that did not read, a defect's
    `ErrorBanner`, or the results.
- `src/use-snapshot-load.ts` — `useSnapshotLoad`: reads the chosen members
  with `Snapshot.Reader.readMemberResources`, one file each and one per source
  file, counting each as it is fetched, and only when every one reads, writes
  `Snapshot.WriteOrder.bundlesOf`'s bundles one after another with
  `fhir-r4/clients`' `persistBatchBundle`, through `fhir-r4-react`'s
  `useRunAuthed`. States: `idle`, `reading`, `writing`, `unreadable` (nothing
  written), `done` (every entry's `EntryOutcome.Type`), `failed` (a defect).
  A reset or a newer load makes an older load's updates stale.
- `src/snapshot-files.ts` — `snapshotRootOf` (an `http`/`https` address
  naming the snapshot's folder or its `index.json`, as the root URL every
  path resolves under) and `fetcherAt`, the `Snapshot.Reader.FileFetcher`
  that `fetch`es each file with `credentials: 'omit'`; a network error or a
  non-2xx is an `UnreadableFile`.
- `src/demo-seed.ts` — `fetchDemoSeed`: some of a snapshot's people
  (`SnapshotPeople`), fetched live, as the resources
  `fhir-r4-in-process-server`'s `Server.make` takes, read with
  `Snapshot.Reader.readMemberResources`. A record that says no
  `meta.lastUpdated` is given the snapshot's as-of. `PUBLISHED_DEMO_PEOPLE` is
  who a demo starts with: everyone the data repo publishes. It needs no
  `Snapshot.WriteOrder`: a server is seeded with every resource at once.
- `src/load-results.tsx` — `LoadResults`: `Wrote n of m resources.`, then
  every resource under its status, failures open with the server's issues,
  successes folded.
- `src/status-groups.ts` — `statusGroupsOf`: the outcomes grouped by status
  line, failures first, then by ascending HTTP code, a line with no code last
  among the failures.

## Rules

- **Read everything, then write.** A file that cannot be fetched, a member's
  file that is not exactly the resources the header lists as theirs, or a
  source file that is not the bytes its attachment describes stops the load before the first bundle; the
  alert lists every such file and says nothing was written.
- **Write in reference order.** Bundles come from
  `Snapshot.WriteOrder.bundlesOf`,
  never a type list, so a server that checks a reference's target on write
  finds it stored. A rejected entry is an outcome, and later bundles still go.
- **The snapshot's host gets no credentials.** Files are fetched with
  `credentials: 'omit'`, and never through the SMART client: the bearer
  token is for the FHIR server alone.
- **Lock the form while a load runs.** The address, the members and the load
  button are disabled from the first read to the last bundle.
- **The FHIR server comes from route context.** The screen reads its authed
  runner with `useRunAuthed`, so the host mounts it under a router carrying a
  SMART-built context, as `apps/importer-web` does for `importer-react`.

## Testing

- `synthetic-data-screen.test.tsx` builds a snapshot with
  `synthetic-data-core-js/test-helpers` (generated Rexall records and image,
  and a Shoppers family account, through the real importers, then
  `Snapshot.assemble` and `Snapshot.filesOf`), serves its files through a stubbed `fetch`, and records every
  bundle the real `persistBatchBundle` posts to a stub FHIR server. It
  asserts what reached the server: every resource once, each after what it
  references, source files with their data inline, only the chosen members,
  nothing on a tampered source file, and the server's rejections shown.
- `demo-seed.test.ts` seeds the real in-process server from the same kind of
  snapshot and reads every record back through `fhir-r4-react`'s
  `inProcessSmartRuntime`. It runs in Node, clear of the trap below.
- `snapshot-files.test.ts` — the addresses `snapshotRootOf` reads and refuses.

## Traps

- **jsdom's `TextEncoder` is from another realm.** The HAR codec's
  `Uint8ArrayFromSelf` rejects its output, so a generated HAR imports to
  nothing. The screen test replaces the encoder in `vi.hoisted`, before the
  codec's module builds its own.

## References

- [synthetic-data-core-js AGENTS.md](../synthetic-data-core-js/AGENTS.md) — the
  snapshot, its header, its reader and the write order.
- [apps/synthetic-data/AGENTS.md](../AGENTS.md) — the slice.
- [apps/synthetic-data/synthetic-data-web](../../../apps/synthetic-data/synthetic-data-web/AGENTS.md) — the
  SMART app that mounts the screen.
